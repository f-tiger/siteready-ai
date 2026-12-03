import { NextResponse } from "next/server";
import { AuditUrlInputSchema, UrlGuardError, runSiteAudit } from "@siteready/core-audit";
import { createTruncatedPreview } from "@/lib/preview";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = AuditUrlInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join(", ") },
      { status: 400 }
    );
  }

  try {
    const report = await runSiteAudit(parsed.data.url);
    const preview = createTruncatedPreview(report);
    return NextResponse.json({ preview }, { status: 200 });
  } catch (err) {
    if (err instanceof UrlGuardError) {
      const status =
        err.code === "INVALID_URL" ||
        err.code === "BLOCKED_SCHEME" ||
        err.code === "BLOCKED_HOST" ||
        err.code === "BLOCKED_IP"
          ? 400
          : err.code === "TIMEOUT"
            ? 504
            : 422;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    return NextResponse.json({ error: "Failed to complete site audit." }, { status: 500 });
  }
}
