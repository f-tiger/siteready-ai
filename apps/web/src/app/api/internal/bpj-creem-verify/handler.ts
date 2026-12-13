import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { z } from "zod";

export const BPJ_AUTO_PRODUCT_IDS = Object.freeze({
  fasttrack29: "prod_5wDp6TvjQW1lnPSMG8yypV",
  homepage79: "prod_6JCAqhQP33y51EnElMNwJ9",
} as const);

export const BPJ_AUTO_PRODUCT_SET = new Set<string>(Object.values(BPJ_AUTO_PRODUCT_IDS));

export function isBpjAutoProductId(productId: string | null | undefined): boolean {
  return typeof productId === "string" && BPJ_AUTO_PRODUCT_SET.has(productId.trim());
}

export function resolveBpjTier(productId: string | null | undefined): "fasttrack29" | "homepage79" | null {
  if (productId === BPJ_AUTO_PRODUCT_IDS.fasttrack29) return "fasttrack29";
  if (productId === BPJ_AUTO_PRODUCT_IDS.homepage79) return "homepage79";
  return null;
}

function timingSafeBearerMatch(authHeader: string | null, expectedSecret: string): boolean {
  if (!authHeader || !expectedSecret) return false;
  const prefix = "Bearer ";
  if (!authHeader.startsWith(prefix)) return false;
  const provided = authHeader.slice(prefix.length).trim();
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

const VerifyCheckoutSchema = z.object({
  action: z.literal("verify_checkout"),
  checkout_id: z.string().trim().min(4).max(128),
});

const SyncTransactionsSchema = z.object({
  action: z.literal("sync_transactions"),
});

const NotifySchema = z.object({
  action: z.literal("notify"),
  status: z.enum(["live", "rejected_pending_refund", "revoked"]),
  tier: z.enum(["fasttrack29", "homepage79"]),
  tool_name: z.string().trim().min(1).max(120),
  tool_url: z.string().trim().min(4).max(300),
  live_url: z.string().trim().max(300).optional(),
  zh_live_url: z.string().trim().max(300).optional(),
  customer_email: z.string().trim().max(254).optional(),
  order_id: z.string().trim().max(128).optional(),
  amount_usd: z.number().min(0).max(10_000).optional(),
  placement_ends_iso: z.string().trim().max(64).optional(),
  reject_reason: z.string().trim().max(240).optional(),
});

const BridgeRequestSchema = z.discriminatedUnion("action", [
  VerifyCheckoutSchema,
  SyncTransactionsSchema,
  NotifySchema,
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function handleBpjCreemBridgePost(
  req: Request,
  deps?: {
    env?: Record<string, string | undefined>;
    fetchFn?: typeof fetch;
  }
) {
  let cfEnv: Record<string, string | undefined> | undefined;
  if (deps?.env) {
    cfEnv = deps.env;
  } else {
    try {
      const ctx = await getCloudflareContext({ async: true });
      cfEnv = ctx.env as unknown as Record<string, string | undefined>;
    } catch {
      cfEnv = undefined;
    }
  }

  const secret =
    cfEnv?.BPJ_AUTO_FULFILL_SECRET?.trim() ||
    process.env.BPJ_AUTO_FULFILL_SECRET?.trim() ||
    "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "Bridge secret not configured." }, { status: 503 });
  }

  if (!timingSafeBearerMatch(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON." }, { status: 400 });
  }

  const parsed = BridgeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid bridge request." }, { status: 400 });
  }

  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const creemKey =
    cfEnv?.CREEM_API_KEY?.trim() || process.env.CREEM_API_KEY?.trim() || "";
  const creemBase =
    (cfEnv?.CREEM_TEST_MODE ?? process.env.CREEM_TEST_MODE) === "true"
      ? "https://test-api.creem.io"
      : "https://api.creem.io";

  const data = parsed.data;

  if (data.action === "verify_checkout") {
    if (!creemKey) {
      return NextResponse.json({ ok: false, error: "Creem API key missing." }, { status: 503 });
    }
    const r = await fetchFn(
      `${creemBase}/v1/checkouts?checkout_id=${encodeURIComponent(data.checkout_id)}`,
      {
        method: "GET",
        headers: { "x-api-key": creemKey, accept: "application/json" },
      }
    );
    if (!r.ok) {
      return NextResponse.json(
        { ok: false, error: `Creem checkout lookup HTTP ${r.status}` },
        { status: r.status === 404 ? 404 : 502 }
      );
    }
    const ch = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    const productObj = ch.product as string | { id?: string } | undefined;
    const orderObj = (ch.order as Record<string, unknown> | undefined) ?? {};
    const customerObj = (ch.customer as Record<string, unknown> | undefined) ?? {};
    const productId =
      typeof productObj === "string"
        ? productObj
        : (productObj?.id ?? (typeof orderObj.product === "string" ? orderObj.product : ""));

    if (!isBpjAutoProductId(productId)) {
      return NextResponse.json(
        { ok: false, error: "Checkout does not belong to BaiPiaoJi auto-fulfill products." },
        { status: 403 }
      );
    }

    const paid =
      String(ch.status || "").toLowerCase() === "completed" ||
      String(orderObj.status || "").toLowerCase() === "paid";

    return NextResponse.json({
      ok: true,
      paid,
      checkout: {
        id: String(ch.id || data.checkout_id),
        status: String(ch.status || ""),
        product_id: productId,
        tier: resolveBpjTier(productId),
        order_id: typeof orderObj.id === "string" ? orderObj.id : null,
        transaction_id: typeof orderObj.transaction === "string" ? orderObj.transaction : null,
        amount_paid:
          typeof orderObj.amount_paid === "number"
            ? orderObj.amount_paid
            : typeof orderObj.amount === "number"
              ? orderObj.amount
              : 0,
        currency: typeof orderObj.currency === "string" ? orderObj.currency : "USD",
        customer_email: typeof customerObj.email === "string" ? customerObj.email : "",
        custom_fields: Array.isArray(ch.custom_fields) ? ch.custom_fields : [],
        created_at: typeof orderObj.created_at === "string" ? orderObj.created_at : null,
      },
    });
  }

  if (data.action === "sync_transactions") {
    if (!creemKey) {
      return NextResponse.json({ ok: false, error: "Creem API key missing." }, { status: 503 });
    }
    const transactions: Array<{
      id: string;
      product_id: string;
      tier: "fasttrack29" | "homepage79";
      order_id: string | null;
      status: string;
      amount_paid: number;
      currency: string;
      created_at: number | null;
    }> = [];

    for (const [tierKey, productId] of Object.entries(BPJ_AUTO_PRODUCT_IDS)) {
      const r = await fetchFn(
        `${creemBase}/v1/transactions/search?product_id=${encodeURIComponent(productId)}&page_size=25`,
        {
          method: "GET",
          headers: { "x-api-key": creemKey, accept: "application/json" },
        }
      );
      if (!r.ok) continue;
      const j = (await r.json().catch(() => ({}))) as {
        items?: Array<Record<string, unknown>>;
      };
      for (const item of j.items ?? []) {
        transactions.push({
          id: String(item.id || ""),
          product_id: productId,
          tier: tierKey as "fasttrack29" | "homepage79",
          order_id: typeof item.order === "string" ? item.order : null,
          status: String(item.status || ""),
          amount_paid: Number(item.amount_paid ?? item.amount ?? 0),
          currency: String(item.currency || "USD"),
          created_at: typeof item.created_at === "number" ? item.created_at : null,
        });
      }
    }

    return NextResponse.json({ ok: true, transactions });
  }

  // action === "notify"
  let emailSent = false;
  let telegramSent = false;

  const resendKey =
    cfEnv?.RESEND_API_KEY?.trim() || process.env.RESEND_API_KEY?.trim() || "";
  const fromEmail =
    cfEnv?.OUTREACH_FROM_EMAIL?.trim() ||
    process.env.OUTREACH_FROM_EMAIL?.trim() ||
    "BaiPiaoJi Automation <noreply@siteready.agiscorecard.com>";

  if (resendKey && data.customer_email && data.customer_email.includes("@")) {
    const isLive = data.status === "live";
    const subject = isLive
      ? `[Baipiaoji] Your tool "${data.tool_name}" is now LIVE (dofollow verified)`
      : `[Baipiaoji] Automated check notice for "${data.tool_name}" (Refund queued)`;
    const html = isLive
      ? `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;line-height:1.6;color:#0f172a">
          <h2>Your AI tool is live on Baipiaoji!</h2>
          <p><strong>${escapeHtml(data.tool_name)}</strong> passed our automated HTTPS &amp; safety check and has been published immediately.</p>
          <ul>
            <li><b>Permanent Dofollow Page (EN):</b> <a href="${escapeHtml(data.live_url || "")}">${escapeHtml(data.live_url || "")}</a></li>
            <li><b>Permanent Dofollow Page (ZH):</b> <a href="${escapeHtml(data.zh_live_url || "")}">${escapeHtml(data.zh_live_url || "")}</a></li>
            <li><b>Featured Placement Active Until:</b> ${escapeHtml(data.placement_ends_iso || "")}</li>
            <li><b>Order ID:</b> ${escapeHtml(data.order_id || "")}</li>
          </ul>
          <p>Your permanent listing has also been added to <code>/sitemap.xml</code> and <code>/llms.txt</code> for Google &amp; AI search discovery. Sponsored placement expires automatically with zero auto-renewal.</p>
          <p style="font-size:12px;color:#64748b">Want to check your site's AI Agent readiness &amp; WCAG 2.2 AA compliance? Try <a href="https://siteready.agiscorecard.com/?utm_source=baipiaoji&utm_medium=referral&utm_campaign=bpj_vendor_receipt">SiteReady AI (free 6s scan)</a>.</p>
        </div>`
      : `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;line-height:1.6;color:#0f172a">
          <h2>Automated verification could not publish "${escapeHtml(data.tool_name)}"</h2>
          <p>Reason: <code>${escapeHtml(data.reject_reason || "URL unreachable or policy check failed")}</code></p>
          <p>Per our editorial guarantee, your order (<code>${escapeHtml(data.order_id || "")}</code>) has been flagged for a 100% full refund in Creem.</p>
        </div>`;

    try {
      const er = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${resendKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [data.customer_email],
          subject,
          html,
        }),
      });
      emailSent = er.ok;
    } catch {
      emailSent = false;
    }
  }

  const tgToken =
    cfEnv?.TELEGRAM_BOT_TOKEN?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const tgChat =
    cfEnv?.TELEGRAM_CRO_CHAT_ID?.trim() ||
    cfEnv?.TELEGRAM_CHAT_ID?.trim() ||
    process.env.TELEGRAM_CRO_CHAT_ID?.trim() ||
    process.env.TELEGRAM_CHAT_ID?.trim() ||
    "";

  if (tgToken && tgChat) {
    const usdLabel =
      typeof data.amount_usd === "number" && data.amount_usd > 0
        ? `$${data.amount_usd}`
        : data.tier === "homepage79"
          ? "$79"
          : "$29";
    const tgText =
      data.status === "live"
        ? `💰 [BPJ 全自动收款并已上架] ${usdLabel} (${data.tier})\n工具: ${data.tool_name}\n官网: ${data.tool_url}\n已自动上线: ${data.live_url || "https://baipiaoji.com/"}\n到期自动下架: ${data.placement_ends_iso || ""}`
        : data.status === "revoked"
          ? `↩️ [BPJ 退款/争议已自动下架] ${data.tool_name} (${data.order_id || ""})`
          : `⚠️ [BPJ 自动风控拦截待退款] ${usdLabel} ${data.tool_name} (${data.tool_url})\n原因: ${data.reject_reason || "safety_check_failed"}\n订单: ${data.order_id || ""}`;

    try {
      const tr = await fetchFn(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: tgChat,
          text: tgText,
          disable_web_page_preview: true,
        }),
      });
      telegramSent = tr.ok;
    } catch {
      telegramSent = false;
    }
  }

  return NextResponse.json({ ok: true, emailSent, telegramSent });
}
