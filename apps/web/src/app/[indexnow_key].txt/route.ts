import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  constantTimeEqualKey,
  isValidIndexNowKey,
  resolveIndexNowKey,
} from "@/lib/seo/indexnow-pusher";

const PATH_KEY_RE = /^\/([a-zA-Z0-9-]{8,128})\.txt$/;

export async function GET(req: Request): Promise<Response> {
  const env = await resolveDppEnv().catch(() => null);
  const activeKey = resolveIndexNowKey(env);

  const url = new URL(req.url);
  const queryKey = url.searchParams.get("key")?.trim() || null;
  const pathMatch = PATH_KEY_RE.exec(url.pathname);
  const pathKey = pathMatch?.[1]?.trim() || null;

  const candidateKey = queryKey || pathKey;

  if (
    !candidateKey ||
    !isValidIndexNowKey(candidateKey) ||
    !constantTimeEqualKey(candidateKey, activeKey)
  ) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return new Response(activeKey, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
