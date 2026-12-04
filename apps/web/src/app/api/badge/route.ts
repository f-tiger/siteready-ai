import { UrlGuardError, runSiteAudit } from "@siteready/core-audit";
import { renderAuditBadgeSvg } from "@/lib/badge";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const targetUrl = searchParams.get("url")?.trim();

  if (!targetUrl) {
    return new Response(renderAuditBadgeSvg({ statusText: "missing url" }), {
      status: 400,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  try {
    const report = await runSiteAudit(targetUrl);
    const svg = renderAuditBadgeSvg({
      passedChecks: report.wcag.passedChecks,
      totalChecks: report.wcag.totalChecks,
      errors: report.wcag.issueCounts.errors,
    });

    return new Response(svg, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
      },
    });
  } catch (err) {
    const isClientErr =
      err instanceof UrlGuardError &&
      (err.code === "INVALID_URL" ||
        err.code === "BLOCKED_SCHEME" ||
        err.code === "BLOCKED_HOST" ||
        err.code === "BLOCKED_IP");

    return new Response(
      renderAuditBadgeSvg({ statusText: isClientErr ? "invalid url" : "scan unavailable" }),
      {
        status: isClientErr ? 400 : 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        },
      }
    );
  }
}
