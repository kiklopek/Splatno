import { notFound } from "next/navigation";
import { AppFrame } from "@/components/layout/app-shell";
import { getCachedRequestIdentity } from "@/lib/auth";
import { loadCustomerHistory } from "@/lib/customer-history";
import { pilotOrg } from "@/lib/pilot/policy";
import { canViewFinancialInsights } from "@/lib/role-access";
import { CustomerHistoryView } from "./customer-history-view";

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ currency?: string; page?: string }>;
}) {
  const [{ id }, query, identity] = await Promise.all([params, searchParams, getCachedRequestIdentity()]);
  if (
    !identity ||
    !pilotOrg(identity.membership.organization_id) ||
    !canViewFinancialInsights(identity.membership.role) ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
  )
    notFound();
  const history = await loadCustomerHistory(identity, id, {
    currency: String(query.currency ?? ""),
    page: String(query.page ?? "1"),
  });
  if (!history) notFound();
  return (
    <AppFrame className="content section-page">
      <CustomerHistoryView id={id} history={history} />
    </AppFrame>
  );
}
