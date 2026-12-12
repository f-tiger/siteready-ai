import {
  handlePublicImporterCheckGet,
  handlePublicImporterCheckPost,
} from "./handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handlePublicImporterCheckGet(req);
}

export async function POST(req: Request): Promise<Response> {
  return handlePublicImporterCheckPost(req);
}
