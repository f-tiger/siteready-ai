import { buildSiteReadyLlmsTxt } from "@/lib/site-llms-txt";

export async function GET() {
  const body = buildSiteReadyLlmsTxt();
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
