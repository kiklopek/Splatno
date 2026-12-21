import { getRequestIdentity } from "@/lib/auth";
import { isSameOriginMutation } from "@/lib/request-security";
import { pilotOrg } from "@/lib/pilot/policy";
import { validBudget } from "@/lib/pilot/budget";
import { todayInTimeZone } from "@/lib/reminders";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request))
    return new Response(null, { status: 403 });
  const identity = await getRequestIdentity();
  if (!identity) return new Response(null, { status: 401 });
  const { membership, service } = identity;
  const org = membership.organization_id;
  if (identity.support || membership.role !== "admin" || !pilotOrg(org))
    return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null);
  if (
    body?.organization !== org ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    body.revision >= 2147483647 ||
    (body.budget !== null && !validBudget(body.budget))
  )
    return new Response(null, { status: 400 });
  const month = todayInTimeZone().slice(0, 7);
  if (body.month !== month) return new Response(null, { status: 409 });
  const { data, error } = await service.rpc("save_pilot_budget", {
    target_org: org,
    actor_user: identity.user.id,
    target_month: month + "-01",
    expected_revision: body.revision,
    new_budget: body.budget,
  });
  if (error)
    return new Response(null, {
      status:
        error.code === "42501"
          ? 403
          : error.code === "23505" ||
              ["budget_changed", "month_changed"].includes(error.message)
            ? 409
            : 503,
    });
  return Response.json(
    { simulation: true, revision: data, budget: body.budget, month },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
