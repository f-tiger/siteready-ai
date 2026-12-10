import { GET as handleSampleCmykGet } from "./handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handleSampleCmykGet(req);
}
