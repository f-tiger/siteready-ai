import { handleGtmTelemetryGet, handleGtmTelemetryPost } from "./handler";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handleGtmTelemetryPost(req);
}

export async function GET(req: Request): Promise<Response> {
  return handleGtmTelemetryGet(req);
}
