import { NextResponse } from "next/server";
import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { availableDeposits } from "@/lib/invoice-creation-server";
import { INVOICE_CURRENCIES } from "@/lib/invoice-currency";
import { pilotOrg } from "@/lib/pilot/policy";
import { apiError } from "@/lib/api-response";
import { logError, requestId } from "@/lib/structured-log";

/** Paid deposits of one customer that can still be deducted. */
export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity) return NextResponse.json({ error: "Nejste přihlášeni." }, { status: 401 });
  if (!canManageInvoices(identity.membership.role) || !pilotOrg(identity.membership.organization_id))
    return NextResponse.json({ error: "Zálohy nejsou dostupné." }, { status: 403 });
  const query = new URL(request.url).searchParams;
  const customer = query.get("customer_id") ?? "";
  const currency = query.get("currency") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(customer) || !INVOICE_CURRENCIES.some((code) => code === currency))
    return NextResponse.json({ error: "Neplatný zákazník nebo měna." }, { status: 400 });
  try {
    return NextResponse.json(
      { deposits: await availableDeposits(identity, customer, currency) },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (cause) {
    logError("Zálohy zákazníka se nepodařilo načíst", cause, { request_id: requestId(request) });
    return apiError(request, "Zálohy se nepodařilo načíst. Zkuste to znovu.", 503, "deposits_read_failed");
  }
}
