import { readBudget } from "./read-budget";
import { budgetProjection } from "./budget";
import { type RequestIdentity, canManageInvoices } from "@/lib/auth";
import { todayInTimeZone } from "../reminders";
import { pilotOrg } from "./policy";
import { estimate } from "./model";
export async function snapshot(
  request: Request,
  identity: RequestIdentity | null,
  impact = false,
) {
  if (!identity) return new Response(null, { status: 401 });
  const { membership, service } = identity;
  const org = membership.organization_id;
  if (!pilotOrg(org) || !canManageInvoices(membership.role))
    return new Response(null, { status: 403 });
  const month =
    new URL(request.url).searchParams.get("month") ??
    todayInTimeZone().slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month))
    return new Response(null, { status: 400 });
  const { data, error } = await service
    .rpc("pilot_usage", { target_org: org, month_start: month + "-01" })
    .single();
  if (error || !data) return new Response(null, { status: 503 });
  const setting = impact ? null : await readBudget(identity, month);
  if (!impact && !setting) return new Response(null, { status: 503 });
  const result = impact
    ? { closed: data.closed, paidLate: data.late }
    : {
        ...data,
        ...estimate(data.closed, data.issued),
        budgetRevision: setting?.revision,
        projection: budgetProjection(
          data.closed,
          data.issued,
          setting?.budget ?? null,
        ),
      };
  return Response.json(
    { simulation: true, month, ...result },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
