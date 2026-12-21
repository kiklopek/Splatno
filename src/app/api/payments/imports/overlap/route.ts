import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { isSameOriginMutation } from "@/lib/request-security";
import { logError } from "@/lib/structured-log";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request))
    return NextResponse.json(
      { error: "Nepovolený původ požadavku." },
      { status: 403 },
    );
  const identity = await getRequestIdentity();
  if (!identity)
    return NextResponse.json(
      { error: "Nejste přihlášený uživatel." },
      { status: 401 },
    );
  if (!canManageInvoices(identity.membership.role))
    return NextResponse.json(
      { error: "Nemáte oprávnění potvrdit kontrolu duplicity." },
      { status: 403 },
    );
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body.entry_id !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(body.entry_id) ||
    !Number.isInteger(body.revision) ||
    body.revision < 1
  )
    return NextResponse.json(
      { error: "Neplatná položka nebo revize." },
      { status: 400 },
    );
  try {
    const { error } = await identity.service.rpc(
      "acknowledge_statement_overlap",
      {
        target_org: identity.membership.organization_id,
        actor_user: identity.user.id,
        target_entry: body.entry_id,
        expected_revision: body.revision,
      },
    );
    if (error)
      return NextResponse.json(
        { error: "Import se změnil. Obnovte jej před potvrzením kontroly." },
        { status: 409 },
      );
    return NextResponse.json({
      acknowledged: true,
      revision: body.revision + 1,
    });
  } catch (cause) {
    logError("Potvrzení kontroly duplicity selhalo", cause);
    return apiError(
      request,
      "Potvrzení kontroly duplicity není dostupné.",
      503,
      "overlap_acknowledgement_failed",
    );
  }
}

export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  const fail = (status: number, error: string) =>
    NextResponse.json(
      { error },
      { status, headers: { "Cache-Control": "private, no-store" } },
    );
  if (!identity) return fail(401, "Přihlaste se znovu.");
  if (!canManageInvoices(identity.membership.role) || identity.support)
    return fail(403, "Porovnání je dostupné účetní a správci firmy.");
  const entry = new URL(request.url).searchParams.get("entry_id");
  if (!entry || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(entry))
    return fail(400, "Neplatné ID položky.");
  try {
    const { data, error } = await identity.service.rpc(
      "statement_overlap_details",
      {
        target_org: identity.membership.organization_id,
        actor_user: identity.user.id,
        target_entry: entry,
      },
    );
    if (
      error?.message === "invalid_overlap_entry" ||
      error?.message === "insufficient_permission"
    )
      return fail(404, "Položka už není dostupná ke kontrole. Obnovte výpis.");
    if (error || !data) return apiError(request,"Porovnání teď není dostupné.",503,"overlap_comparison_unavailable");
    return NextResponse.json(
      { items: data.slice(0, 5), more: data.length > 5 },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return apiError(request,"Porovnání teď není dostupné.",503,"overlap_comparison_unavailable");
  }
}
