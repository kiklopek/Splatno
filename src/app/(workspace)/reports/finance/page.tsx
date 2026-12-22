import { notFound } from "next/navigation";
import { AppFrame } from "@/components/layout/app-shell";
import { canManageInvoices, getCachedRequestIdentity } from "@/lib/auth";
import { pilotOrg } from "@/lib/pilot/policy";
import { FinanceDetail } from "./finance-detail";

export default async function FinancePage() {
  const identity = await getCachedRequestIdentity();
  if (
    !identity ||
    !pilotOrg(identity.membership.organization_id) ||
    !canManageInvoices(identity.membership.role)
  )
    notFound();
  return (
    <AppFrame className="content section-page">
      <FinanceDetail org={identity.membership.organization_id} />
    </AppFrame>
  );
}
