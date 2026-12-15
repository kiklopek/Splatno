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
