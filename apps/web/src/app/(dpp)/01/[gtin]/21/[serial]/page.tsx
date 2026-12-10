import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  DppPassportView,
  resolveGs1PassportViewModel,
} from "@/app/(dpp)/_lib/dpp-view";

export const dynamic = "force-dynamic";

interface ItemDppSerialPageProps {
  params: Promise<{
    gtin: string;
    serial: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(val: string | string[] | undefined): string | null {
  if (typeof val === "string") return val;
  if (Array.isArray(val) && typeof val[0] === "string") return val[0];
  return null;
}

export default async function Gs1ItemSerialPassportPage({
  params,
  searchParams,
}: ItemDppSerialPageProps) {
  const { gtin, serial } = await params;
  const sp = await searchParams;
  const reqHeaders = await headers();

  const outcome = await resolveGs1PassportViewModel({
    gtin,
    identifierType: "SERIAL",
    identifierValue: serial,
    hostHeader: reqHeaders.get("host") ?? reqHeaders.get("x-forwarded-host"),
    langParam: firstParam(sp.lang),
    acceptLanguageHeader: reqHeaders.get("accept-language"),
    grantToken: firstParam(sp.grant_token),
    authorityToken: firstParam(sp.authority_token),
  });

  if (outcome.kind === "NOT_FOUND") {
    notFound();
  }

  return <DppPassportView viewModel={outcome.viewModel} />;
}
