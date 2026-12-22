import { notFound } from "next/navigation";
import { getCachedRequestIdentity, canManageInvoices } from "@/lib/auth";
import { AppFrame } from "@/components/layout/app-shell";
import { pilotOrg } from "@/lib/pilot/policy";
import { Received } from "./received";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const identity = await getCachedRequestIdentity();
  if (
    !identity ||
    !canManageInvoices(identity.membership.role) ||
    !pilotOrg(identity.membership.organization_id)
  )
    notFound();
  const org = identity.membership.organization_id;
  const { data } = await identity.service
    .from("organizations")
    .select("ico")
    .eq("id", org)
    .single();
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.slice(0, 100) : "";
  return (
    <AppFrame>
      <Received
        key={org + query}
        org={org}
        ico={data?.ico ?? ""}
        editable={!identity.support}
        query={query}
      />
    </AppFrame>
  );
}
