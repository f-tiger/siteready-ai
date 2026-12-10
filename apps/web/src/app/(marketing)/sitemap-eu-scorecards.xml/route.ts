import { handleEuScorecardsSitemapGet } from "./handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handleEuScorecardsSitemapGet(req);
}
