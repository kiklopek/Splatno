import { notFound } from "next/navigation";
import { AppFrame } from "@/components/layout/app-shell";
import { canManageInvoices, getCachedRequestIdentity } from "@/lib/auth";
import { pilotOrg } from "@/lib/pilot/policy";
import { RecurringInvoices } from "./recurring-invoices";

export default async function RecurringPage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string | string[] }>;
}) {
  const { source } = await searchParams;
  const identity = await getCachedRequestIdentity();
  if (!identity || !pilotOrg(identity.membership.organization_id) || !canManageInvoices(identity.membership.role))
    notFound();
  return (
    <AppFrame className="content section-page">
      <RecurringInvoices
        key={identity.membership.organization_id}
        source={typeof source === "string" ? source : undefined}
      />
    </AppFrame>
  );
}
