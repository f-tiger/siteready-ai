import { buildPricingMarkdown } from "@/lib/pricing-md";
import { getSiteOrigin } from "@/lib/site-config";

export async function GET() {
  const body = buildPricingMarkdown(getSiteOrigin());
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
