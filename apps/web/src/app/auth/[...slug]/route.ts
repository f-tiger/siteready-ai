import { handleFleetAccountRequest } from "@/lib/fleet-account";

type RouteContext = { params: Promise<{ slug: string[] }> };

export async function GET(request: Request, context: RouteContext) {
  const { slug } = await context.params;
  return handleFleetAccountRequest(request, slug);
}

export async function HEAD(request: Request, context: RouteContext) {
  const { slug } = await context.params;
  return handleFleetAccountRequest(request, slug);
}

export async function POST(request: Request, context: RouteContext) {
  const { slug } = await context.params;
  return handleFleetAccountRequest(request, slug);
}
