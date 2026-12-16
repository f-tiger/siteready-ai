import {
  handleTelegramDigestGet,
  handleTelegramDigestPost,
} from "./handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handleTelegramDigestGet(req);
}

export async function POST(req: Request): Promise<Response> {
  return handleTelegramDigestPost(req);
}
