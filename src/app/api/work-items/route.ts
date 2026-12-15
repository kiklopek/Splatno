import { getRequestIdentity, canManageInvoices } from "@/lib/auth";
import { pilotOrg } from "@/lib/pilot/policy";
import { today } from "@/lib/pilot/today";
export async function GET() {
  const identity = await getRequestIdentity();
  if (!identity) return new Response(null, { status: 401 });
  if (
    !pilotOrg(identity.membership.organization_id) ||
    !canManageInvoices(identity.membership.role)
  )
    return new Response(null, { status: 403 });
  return Response.json(await today(identity), {
    headers: { "Cache-Control": "private, no-store" },
  });
}

import { isSameOriginMutation } from "@/lib/request-security";
import { isRealPaymentDate } from "@/lib/payment-import";
import { todayInTimeZone } from "@/lib/reminders";
export async function POST(request: Request) {
  if (!isSameOriginMutation(request))
    return new Response(null, { status: 403 });
  const identity = await getRequestIdentity();
  if (!identity) return new Response(null, { status: 401 });
  const { membership, service } = identity;
  const org = membership.organization_id;
  if (identity.support || !pilotOrg(org) || !canManageInvoices(membership.role))
    return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null);
  if (
    !body ||
    body.organization !== org ||
    typeof body.id !== "string" ||
    !/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(body.id) ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    typeof body.updated !== "string" ||
    !Number.isFinite(Date.parse(body.updated)) ||
    !["promise", "dispute", "resolved"].includes(body.kind) ||
    typeof body.note !== "string" ||
    body.note.length > 500 ||
    (body.kind === "dispute" && !body.note.trim()) ||
    (body.kind === "resolved"
      ? body.date !== null
      : typeof body.date !== "string" ||
        !isRealPaymentDate(body.date) ||
        body.date < todayInTimeZone())
  )
    return new Response(null, { status: 400 });
  const { data, error } = await service.rpc("save_pilot_followup", {
    target_org: org,
    target_invoice: body.id,
    actor_user: identity.user.id,
    expected_revision: body.revision,
    expected_update: body.updated,
    new_kind: body.kind,
    new_date: body.date,
    new_note: body.note.trim(),
  });
  if (error)
    return new Response(null, {
      status:
        error.code === "42501"
          ? 403
          : ["40001", "55000", "55P03"].includes(error.code)
            ? 409
            : 500,
    });
  return Response.json({ revision: data });
}
