import { getRequestIdentity } from "@/lib/auth";
import { isSameOriginMutation } from "@/lib/request-security";
import { pilotOrg, provisioned } from "@/lib/pilot/policy";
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
  if (typeof body?.enable !== "boolean" || body.organization !== org)
    return new Response(null, { status: 400 });
  if (
    body.enable &&
    (!provisioned(org) ||
      body.confirm !== "exact-kb" ||
      process.env.PAYMENT_RECONCILIATION_MODE !== "automatic")
  )
    return new Response(null, { status: 409 });
  const update = service
    .from("organizations")
    .update({
      auto_booking: body.enable ? "vs" : "off",
      pilot_approved_at: body.enable ? new Date().toISOString() : null,
      pilot_approved_by: body.enable ? identity.user.id : null,
    })
    .eq("id", org)
    .in("auto_booking", ["off", "vs"]);
  const { data, error } = await (
    body.enable
      ? update.is("pilot_approved_at", null)
      : update.not("pilot_approved_at", "is", null)
  )
    .select("id")
    .maybeSingle();
  if (error || !data) return new Response(null, { status: error ? 500 : 409 });
  return Response.json({ enabled: body.enable });
}
