import { pilotOrg } from "@/lib/pilot/policy";
import { canManageInvoices, getCachedRequestIdentity } from "@/lib/auth";
import { loadReportPageData } from "@/lib/report-page-data";
import { todayInTimeZone } from "@/lib/reminders";
import { ReportsClient } from "./reports-client";

export default async function ReportsPage() {
  const today = todayInTimeZone();
  const from = `${today.slice(0, 4)}-01-01`;
  const identity = await getCachedRequestIdentity();
  const initialData = await loadReportPageData(identity, { from, to: today, dateBasis: "issue_date", currency: "CZK", status: null, customer: null });
  return <ReportsClient pilot={!!identity && canManageInvoices(identity.membership.role) && pilotOrg(identity.membership.organization_id)} initialData={initialData} initialFrom={from} initialTo={today} initialGeneratedAt={new Date().toISOString()} />;
}
