import { resolveDppEnv } from "@/lib/dpp/runtime";
import { compileDynamicLlmsFullTxt } from "@/lib/seo/llms-compiler";
import { getSiteOrigin } from "@/lib/site-config";

export async function GET(): Promise<Response> {
  const env = await resolveDppEnv().catch(() => null);
  const origin = (env?.APP_URL?.trim() || getSiteOrigin()).replace(/\/+$/, "");
  const body = await compileDynamicLlmsFullTxt({
    origin,
    db: env?.DB_EU ?? null,
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
