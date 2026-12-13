import { handleTelemetryBeaconPost } from "./handler";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handleTelemetryBeaconPost(req);
}
