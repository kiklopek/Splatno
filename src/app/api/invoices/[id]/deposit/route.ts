import { NextResponse } from "next/server";
import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { canViewFinancialInsights } from "@/lib/role-access";
import { isSameOriginMutation } from "@/lib/request-security";
import { pilotOrg } from "@/lib/pilot/policy";
import { depositError } from "@/lib/invoice-deposits";
import { apiError } from "@/lib/api-response";
import { logError } from "@/lib/structured-log";

type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Where the deposit was deducted and whether its payment has a tax document. */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const identity = await getRequestIdentity();
  if (!identity) return NextResponse.json({ error: "Nejste přihlášeni." }, { status: 401 });
  if (!canViewFinancialInsights(identity.membership.role))
    return NextResponse.json({ error: "Nemáte oprávnění zálohu zobrazit." }, { status: 403 });
  if (!uuid.test(id)) return NextResponse.json({ error: "Neplatná faktura." }, { status: 400 });
  const org = identity.membership.organization_id;
  const [tax, use] = await Promise.all([
    identity.service.from("invoice_deposit_taxes").select("document_number, tax_date").eq("organization_id", org).eq("deposit_id", id).maybeSingle(),
    identity.service.from("invoice_deposit_uses").select("settlement_id").eq("organization_id", org).eq("deposit_id", id).maybeSingle(),
  ]);
  const settlement = use.data
    ? await identity.service.from("invoices").select("id, invoice_number").eq("organization_id", org).eq("id", use.data.settlement_id).single()
    : null;
  const error = tax.error ?? use.error ?? settlement?.error;
  if (error) {
    logError("Stav zálohy se nepodařilo načíst", error, { invoice_id: id });
    return apiError(request, "Stav zálohy se nepodařilo načíst.", 503, "deposit_read_failed");
  }
  return NextResponse.json(
    { tax: tax.data, settlement: settlement?.data ?? null },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function POST(request: Request, { params }: Context) {
  if (!isSameOriginMutation(request))
    return NextResponse.json({ error: "Požadavek pochází z nepovoleného webu." }, { status: 403 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (!uuid.test(id) || (body?.action !== "issue_tax" && body?.action !== "withdraw_tax"))
    return NextResponse.json({ error: "Neplatný požadavek." }, { status: 400 });
  const identity = await getRequestIdentity();
  if (!identity) return NextResponse.json({ error: "Nejste přihlášeni." }, { status: 401 });
  if (!canManageInvoices(identity.membership.role) || !pilotOrg(identity.membership.organization_id) || identity.support)
    return NextResponse.json({ error: "Nemáte oprávnění zálohu upravit." }, { status: 403 });
  const { error } = await identity.service.rpc(
    body.action === "issue_tax" ? "issue_deposit_tax" : "withdraw_deposit_tax",
    { target_org: identity.membership.organization_id, actor_user: identity.user.id, target_deposit: id },
  );
  if (!error) return NextResponse.json({ ok: true });
  const known = depositError(error);
  if (known) return NextResponse.json(known, { status: 409 });
  if (error.message.includes("forbidden"))
    return NextResponse.json({ error: "Nemáte oprávnění zálohu upravit." }, { status: 403 });
  logError("Daňový doklad k záloze se nepodařilo změnit", error, { invoice_id: id });
  return apiError(request, "Daňový doklad se nepodařilo změnit. Zkuste to znovu.", 503, "deposit_tax_failed");
}
