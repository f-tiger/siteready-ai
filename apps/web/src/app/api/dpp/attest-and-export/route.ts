import {
  handleDppAttestAndExportGet,
  handleDppAttestAndExportPost,
} from "@/lib/dpp/registry-export-pack";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handleDppAttestAndExportGet(req);
}

export async function POST(req: Request): Promise<Response> {
  return handleDppAttestAndExportPost(req);
}
