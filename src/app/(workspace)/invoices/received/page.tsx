import { notFound } from "next/navigation";
import { getCachedRequestIdentity, canManageInvoices } from "@/lib/auth";
import { AppFrame } from "@/components/layout/app-shell";
import { pilotOrg } from "@/lib/pilot/policy";
import { Received } from "./received";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; bill?: string }>;
}) {
  const identity = await getCachedRequestIdentity();
  if (
    !identity ||
    !canManageInvoices(identity.membership.role) ||
    !pilotOrg(identity.membership.organization_id)
  )
    notFound();
  const org = identity.membership.organization_id;
  const { q, bill } = await searchParams;
  const id =
    typeof bill === "string" &&
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(bill)
      ? bill
      : undefined;
  const [{ data }, history] = await Promise.all([
    identity.service.from("organizations").select("ico").eq("id", org).single(),
    id
      ? identity.service.rpc("pilot_bill_history", {
          target_org: org,
          bill: id,
          page_number: 1,
        })
      : null,
  ]);
  const latest = history?.data?.[0]?.snapshot;
  const query = typeof q === "string" ? q.slice(0, 100) : "";
  return (
    <AppFrame>
      <Received
        key={JSON.stringify([org, query, id])}
        initialBill={id && latest ? { ...latest, id } : undefined}
        initialMessage={
          bill !== undefined && !latest
            ? "Fakturu se nepodařilo otevřít. Zkontrolujte odkaz a vybranou firmu."
            : ""
        }
        org={org}
        ico={data?.ico ?? ""}
        editable={!identity.support}
        query={query}
      />
    </AppFrame>
  );
}
