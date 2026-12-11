import type {
  D1DatabaseLike,
  DppCloudflareEnv,
  KVNamespaceLike,
} from "@/lib/dpp/runtime";
import {
  type CooCadence,
  type GtmOpsConfigKey,
  type GtmOpsConfigSnapshot,
  undoCooConfigMutation,
} from "@/lib/gtm/ops-mutation-bounds";

/**
 * Autonomous COO 48-Hour Cooldown Gate & Micro-Conversion Regression Auto-Rollback Watchdog
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime (`.open-next/worker.js`):
 * - Zero Node-only (`node:*`) or native C++ imports
 * - Prevents daily oscillation: holds new mutations for 48h unless `>= 20` new human views accrue
 * - Auto-reverts `gtm_ops_config` to `previous_value_json` when `>= 20` post-commit human views
 *   reveal a `>= 45%` drop in micro-conversion rate (when baseline had `>= 2` conversions)
 */

export const DEFAULT_COO_COOLDOWN_HOURS = 48;
export const DEFAULT_COO_MIN_EVAL_VIEWS = 20;
export const DEFAULT_COO_REGRESSION_DROP_RATIO = 0.45;
export const MIN_BASELINE_CONVERSIONS_FOR_REVERT = 2;

export type CooWatchdogGateStatus =
  | "READY_FOR_MUTATION"
  | "HOLD_SAMPLE_OR_COOLDOWN"
  | "AUTO_REVERTED_REGRESSION";

export interface EvaluateCooRegressionWatchdogParams {
  db: D1DatabaseLike;
  currentHumanViews: number;
  currentMicroConversions?: number;
  currentMicroConvRate?: number;
  cadence?: CooCadence;
  nowIso?: string;
  env?: Partial<DppCloudflareEnv>;
  cooldownHours?: number;
  minEvalViews?: number;
  regressionDropRatio?: number;
  recordHoldDecision?: boolean;
  dryRun?: boolean;
  fetchFn?: typeof fetch;
  kv?: KVNamespaceLike | null;
  notifyTelegramFn?: (message: string) => Promise<boolean | void>;
}

export interface CooWatchdogEvaluationResult {
  gateStatus: CooWatchdogGateStatus;
  canMutate: boolean;
  hoursElapsed: number | null;
  newViewsSinceCommit: number;
  decisionId?: string;
  revertedDecisionId?: string;
  baselineRate?: number;
  observedRate?: number;
  dropRatio?: number;
  restoredKeys?: GtmOpsConfigKey[];
  config?: GtmOpsConfigSnapshot;
  alertMessage?: string;
  reason?: string;
}

interface DecisionHistoryRow {
  decision_id: string;
  cadence: CooCadence;
  action_status: string;
  applied_diff_json: string;
  views_at_commit: number | null;
  micro_conv_rate_at_commit: number | null;
  created_at: string;
}

interface BaselineMetricsRecord {
  decisionId?: string;
  baselineConversions?: number;
  baselineMicroConversions?: number;
  viewsAtCommit?: number;
  microConvRateAtCommit?: number;
}

function parseJsonObjectSafe(raw: string | null | undefined): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveBaselineMetricsForCommit(
  db: D1DatabaseLike,
  commitDecisionId: string
): Promise<BaselineMetricsRecord | null> {
  const res = await db
    .prepare(
      `SELECT baseline_metrics_json
       FROM gtm_ops_config
       WHERE baseline_metrics_json IS NOT NULL
       ORDER BY updated_at DESC`
    )
    .all<{ baseline_metrics_json: string | null }>();

  let firstValid: BaselineMetricsRecord | null = null;
  for (const row of res.results ?? []) {
    const parsed = parseJsonObjectSafe(row.baseline_metrics_json) as BaselineMetricsRecord | null;
    if (!parsed) continue;
    if (!firstValid) firstValid = parsed;
    if (parsed.decisionId === commitDecisionId) {
      return parsed;
    }
  }
  return firstValid;
}

function formatPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function buildAutoRevertTelegramAlert(params: {
  revertDecisionId: string;
  revertedDecisionId: string;
  newViewsSinceCommit: number;
  baselineRate: number;
  observedRate: number;
  dropRatio: number;
  restoredKeys: GtmOpsConfigKey[];
}): string {
  const keysText =
    params.restoredKeys.length > 0 ? params.restoredKeys.join(", ") : "gtm_ops_config";
  const msg = [
    `[劣化已自动回滚] SiteReady Autonomous COO Watchdog`,
    `• 回滚记录: ${params.revertDecisionId} (撤销 ${params.revertedDecisionId})`,
    `• 观测样本: 提交后新增 ${params.newViewsSinceCommit} 个人类访问`,
    `• 微转化率: 基线 ${formatPct(params.baselineRate)} -> 当前 ${formatPct(params.observedRate)} (下滑 ${formatPct(params.dropRatio)})`,
    `• 已恢复参数: ${keysText}`,
  ].join("\n");

  return msg.length >= 740 ? `${msg.slice(0, 735)}...` : msg;
}

async function dispatchTelegramRevertAlert(params: {
  message: string;
  notifyTelegramFn?: (message: string) => Promise<boolean | void>;
  env?: Partial<DppCloudflareEnv>;
  dryRun?: boolean;
  fetchFn?: typeof fetch;
}): Promise<void> {
  if (params.notifyTelegramFn) {
    await params.notifyTelegramFn(params.message);
    return;
  }

  if (params.dryRun) {
    return;
  }

  const botToken = params.env?.TELEGRAM_BOT_TOKEN;
  const chatId = params.env?.TELEGRAM_CRO_CHAT_ID || params.env?.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    return;
  }

  const httpFetch = params.fetchFn ?? fetch;
  try {
    await httpFetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: params.message,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // Non-fatal: DB rollback has already been persisted atomically.
  }
}

/**
 * Evaluates the most recent un-reverted `AUTO_COMMITTED` COO decision against:
 * 1. Micro-conversion regression auto-rollback (`>= 20` new human views & `>= 45%` drop)
 * 2. 48-hour anti-thrashing cooldown gate (`< 48h` & `< 20` new human views)
 */
export async function evaluateCooRegressionWatchdog(
  params: EvaluateCooRegressionWatchdogParams
): Promise<CooWatchdogEvaluationResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const currentViews = Math.max(0, Math.trunc(params.currentHumanViews));

  // Fetch the latest commit or revert row; if the newest of the two is AUTO_REVERTED_REGRESSION,
  // the prior commit was already rolled back and is treated as clean.
  const latestCommitOrRevert = await params.db
    .prepare(
      `SELECT decision_id, cadence, action_status, applied_diff_json,
              views_at_commit, micro_conv_rate_at_commit, created_at
       FROM gtm_coo_decisions
       WHERE action_status IN ('AUTO_COMMITTED', 'AUTO_REVERTED_REGRESSION')
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .first<DecisionHistoryRow>();

  if (
    !latestCommitOrRevert ||
    latestCommitOrRevert.action_status === "AUTO_REVERTED_REGRESSION"
  ) {
    return {
      gateStatus: "READY_FOR_MUTATION",
      canMutate: true,
      hoursElapsed: null,
      newViewsSinceCommit: currentViews,
    };
  }

  const nowMs = Date.parse(nowIso);
  const commitCreatedMs = Date.parse(latestCommitOrRevert.created_at);
  const hoursElapsed =
    !Number.isNaN(nowMs) && !Number.isNaN(commitCreatedMs)
      ? Math.max(0, (nowMs - commitCreatedMs) / 3_600_000)
      : 0;

  const viewsAtCommit = Math.max(0, Number(latestCommitOrRevert.views_at_commit ?? 0));
  const newViewsSinceCommit = Math.max(0, currentViews - viewsAtCommit);

  const envCooldown = Number(params.env?.COO_COOLDOWN_HOURS);
  const cooldownHours =
    params.cooldownHours ??
    (Number.isFinite(envCooldown) && envCooldown > 0
      ? envCooldown
      : DEFAULT_COO_COOLDOWN_HOURS);

  const envDropRatio = Number(params.env?.COO_REGRESSION_DROP_RATIO);
  const regressionDropRatio =
    params.regressionDropRatio ??
    (Number.isFinite(envDropRatio) && envDropRatio > 0
      ? envDropRatio
      : DEFAULT_COO_REGRESSION_DROP_RATIO);

  const minEvalViews = params.minEvalViews ?? DEFAULT_COO_MIN_EVAL_VIEWS;
  const cadence: CooCadence = params.cadence ?? latestCommitOrRevert.cadence ?? "DAILY_AUTO";

  // 1. Auto-Revert Regression Check once >= minEvalViews (default 20) post-commit human views arrive
  if (newViewsSinceCommit >= minEvalViews) {
    const baselineRate = Math.max(
      0,
      Number(latestCommitOrRevert.micro_conv_rate_at_commit ?? 0)
    );
    const baselineMetrics = await resolveBaselineMetricsForCommit(
      params.db,
      latestCommitOrRevert.decision_id
    );

    const baselineConversions =
      typeof baselineMetrics?.baselineConversions === "number"
        ? baselineMetrics.baselineConversions
        : typeof baselineMetrics?.baselineMicroConversions === "number"
          ? baselineMetrics.baselineMicroConversions
          : Math.round(viewsAtCommit * baselineRate);

    let observedRate: number;
    if (params.currentMicroConvRate !== undefined) {
      observedRate = Math.max(0, Number(params.currentMicroConvRate));
    } else if (
      params.currentMicroConversions !== undefined &&
      typeof baselineMetrics?.baselineMicroConversions === "number"
    ) {
      observedRate =
        Math.max(0, params.currentMicroConversions - baselineMetrics.baselineMicroConversions) /
        newViewsSinceCommit;
    } else {
      observedRate = (params.currentMicroConversions ?? 0) / Math.max(1, currentViews);
    }

    if (baselineConversions >= MIN_BASELINE_CONVERSIONS_FOR_REVERT && baselineRate > 0) {
      const dropRatio = (baselineRate - observedRate) / baselineRate;
      if (dropRatio >= regressionDropRatio) {
        let undoRes = await undoCooConfigMutation(params.db, {
          nowIso,
          actor: "coo_regression_watchdog",
          kv: params.kv,
        });
        if (!undoRes.restored) {
          undoRes = await undoCooConfigMutation(params.db, {
            decisionId: latestCommitOrRevert.decision_id,
            nowIso,
            actor: "coo_regression_watchdog",
            kv: params.kv,
          });
        }

        const revertDecisionId = `coo_rev_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
        const redTeamFinding = `Post-commit micro-conversion rate dropped ${formatPct(dropRatio)} (${formatPct(baselineRate)} -> ${formatPct(observedRate)}) across ${newViewsSinceCommit} new human views since ${latestCommitOrRevert.decision_id}.`;
        const cooRationale = `Auto-reverted gtm_ops_config (${undoRes.restoredKeys.join(", ") || "previous_value_json"}) after exceeding ${formatPct(regressionDropRatio)} regression threshold.`;

        const revertAppliedDiffJson = JSON.stringify({
          reverted_decision_id: latestCommitOrRevert.decision_id,
          baseline_rate: Number(baselineRate.toFixed(4)),
          observed_rate: Number(observedRate.toFixed(4)),
          drop_ratio: Number(dropRatio.toFixed(4)),
          new_views_since_commit: newViewsSinceCommit,
          restored: undoRes.restoredDiff,
        });

        await params.db
          .prepare(
            `INSERT INTO gtm_coo_decisions (
              decision_id, cadence, action_status, bottleneck_stage, red_team_finding,
              coo_rationale, applied_diff_json, next_optional_plan_cmd,
              views_at_commit, micro_conv_rate_at_commit, created_at
            ) VALUES (?, ?, 'AUTO_REVERTED_REGRESSION', 'POST_COMMIT_REGRESSION_WATCHDOG', ?, ?, ?, NULL, ?, ?, ?)`
          )
          .bind(
            revertDecisionId,
            cadence,
            redTeamFinding,
            cooRationale,
            revertAppliedDiffJson,
            currentViews,
            observedRate,
            nowIso
          )
          .run();

        const alertMessage = buildAutoRevertTelegramAlert({
          revertDecisionId,
          revertedDecisionId: latestCommitOrRevert.decision_id,
          newViewsSinceCommit,
          baselineRate,
          observedRate,
          dropRatio,
          restoredKeys: undoRes.restoredKeys,
        });

        await dispatchTelegramRevertAlert({
          message: alertMessage,
          notifyTelegramFn: params.notifyTelegramFn,
          env: params.env,
          dryRun: params.dryRun,
          fetchFn: params.fetchFn,
        });

        return {
          gateStatus: "AUTO_REVERTED_REGRESSION",
          canMutate: false,
          decisionId: revertDecisionId,
          revertedDecisionId: latestCommitOrRevert.decision_id,
          hoursElapsed,
          newViewsSinceCommit,
          baselineRate,
          observedRate,
          dropRatio,
          restoredKeys: undoRes.restoredKeys,
          config: undoRes.config,
          alertMessage,
        };
      }
    }
  }

  // 2. Cooldown Gate: block thrashing when < 48h elapsed AND < 20 new human views accrued
  if (hoursElapsed < cooldownHours && newViewsSinceCommit < minEvalViews) {
    const reason = `Cooldown gate active: ${hoursElapsed.toFixed(1)}h < ${cooldownHours}h and ${newViewsSinceCommit} < ${minEvalViews} new human views since ${latestCommitOrRevert.decision_id}.`;
    let holdDecisionId: string | undefined;

    if (params.recordHoldDecision === true) {
      holdDecisionId = `coo_hold_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      await params.db
        .prepare(
          `INSERT INTO gtm_coo_decisions (
            decision_id, cadence, action_status, bottleneck_stage, red_team_finding,
            coo_rationale, applied_diff_json, next_optional_plan_cmd,
            views_at_commit, micro_conv_rate_at_commit, created_at
          ) VALUES (?, ?, 'HOLD_SAMPLE_OR_COOLDOWN', 'COOLDOWN_ANTI_THRASHING_GATE', ?, ?, '{}', NULL, ?, ?, ?)`
        )
        .bind(
          holdDecisionId,
          cadence,
          reason,
          "Maintaining current bounded config until 48h cooldown expires or 20 new human views accrue.",
          currentViews,
          Number(params.currentMicroConvRate ?? 0),
          nowIso
        )
        .run();
    }

    return {
      gateStatus: "HOLD_SAMPLE_OR_COOLDOWN",
      canMutate: false,
      decisionId: holdDecisionId,
      hoursElapsed,
      newViewsSinceCommit,
      reason,
    };
  }

  return {
    gateStatus: "READY_FOR_MUTATION",
    canMutate: true,
    hoursElapsed,
    newViewsSinceCommit,
  };
}
