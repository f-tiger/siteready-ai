import { handleResendWebhookPost } from "./handler";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handleResendWebhookPost(req);
}
