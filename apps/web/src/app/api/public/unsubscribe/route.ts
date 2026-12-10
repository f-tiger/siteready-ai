import { handleUnsubscribeGet, handleUnsubscribePost } from "./handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handleUnsubscribeGet(req);
}

export async function POST(req: Request): Promise<Response> {
  return handleUnsubscribePost(req);
}
