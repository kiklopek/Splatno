import { readBudget } from "@/lib/pilot/read-budget";
import { TodayView } from "./today-view";
import { estimate } from "@/lib/pilot/model";
import { todayInTimeZone } from "@/lib/reminders";
import { notFound } from "next/navigation";
import { AppFrame } from "@/components/layout/app-shell";
import { getCachedRequestIdentity, canManageInvoices } from "@/lib/auth";
import { pilotOrg } from "@/lib/pilot/policy";
import { today } from "@/lib/pilot/today";
export default async function Today({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const page = Math.min(
    10000,
    Math.max(1, parseInt((await searchParams).page ?? "1", 10) || 1),
  );
  const identity = await getCachedRequestIdentity();
  if (
    !identity ||
    !pilotOrg(identity.membership.organization_id) ||
    !canManageInvoices(identity.membership.role)
  )
    notFound();
  const day = todayInTimeZone();
  const month = day.slice(0, 7);
  const [data, setting, { data: usage }] = await Promise.all([
    today(identity, page),
    readBudget(identity, month),
    identity.service
      .rpc("pilot_usage", {
        target_org: identity.membership.organization_id,
        month_start: month + "-01",
      })
      .single(),
  ]);
  const offer = usage && estimate(usage.closed, usage.issued);
  return (
    <AppFrame className="content section-page">
      <TodayView
        data={data}
        page={page}
        day={day}
        month={month}
        usage={usage}
        offer={offer}
        setting={setting}
        readOnly={!!identity.support}
      />
    </AppFrame>
  );
}
