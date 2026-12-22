import { apiError } from "@/lib/api-response";
import { logError, requestId } from "@/lib/structured-log";
import { NextResponse } from "next/server";
import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import {
  CREATION_COMPANY_FIELDS,
  CREATION_CUSTOMER_FIELDS,
  creationSupplier,
} from "@/lib/invoice-creation-server";
import { issuedDocument } from "@/lib/invoice-creation";
import { pilotOrg } from "@/lib/pilot/policy";
import { todayInTimeZone } from "@/lib/reminders";

export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity)
    return NextResponse.json({ error: "Nejste přihlášeni." }, { status: 401 });
  if (!canManageInvoices(identity.membership.role))
    return NextResponse.json(
      { error: "Nemáte oprávnění vystavovat faktury." },
      { status: 403 },
    );
  const org = identity.membership.organization_id;
  const customer = new URL(request.url).searchParams.get("customer_id");
  if (customer) {
    if (!/^[0-9a-f-]{36}$/i.test(customer))
      return NextResponse.json(
        { error: "Neplatný zákazník." },
        { status: 400 },
      );
    const { data, error } = await identity.service
      .from("customers")
      .select(CREATION_CUSTOMER_FIELDS)
      .eq("organization_id", org)
      .eq("id", customer)
      .maybeSingle();
    if (error) {
      logError("Zákazníka pro vystavení se nepodařilo načíst", error, { request_id: requestId(request) });
      return apiError(request, "Zákazníka se nepodařilo načíst.", 503, "customer_read_failed");
    }
    return data ? NextResponse.json({ customer: data }) : NextResponse.json({ error: "Zákazník nebyl nalezen." }, { status: 404 });
  }
  const pilot = pilotOrg(org);
  const depositId = new URL(request.url).searchParams.get("deposit");
  if (depositId) {
    const { data, error } = /^[0-9a-f-]{36}$/i.test(depositId) && pilot
      ? await identity.service.from("invoices").select("id, customer_id, status, money_evidence").eq("organization_id", org).eq("id", depositId).maybeSingle()
      : { data: null, error: null };
    if (error) {
      logError("Zálohu k vyúčtování se nepodařilo načíst", error, { request_id: requestId(request) });
      return apiError(request, "Zálohu se nepodařilo načíst.", 503, "deposit_read_failed");
    }
    const document = data && issuedDocument(data);
    if (!data?.customer_id || document?.kind !== "deposit" || data.status !== "paid")
      return NextResponse.json({ error: "Tuto zálohu nelze vyúčtovat. Zkontrolujte, že je celá uhrazená." }, { status: 409 });
    return NextResponse.json({ deposit: { id: data.id, customer_id: data.customer_id, document } }, { headers: { "cache-control": "private, no-store" } });
  }
  const today = todayInTimeZone(),
    prefix = `FV-${today.slice(0, 4)}-`,
    depositPrefix = `ZF-${today.slice(0, 4)}-`;
  const lastNumber = (series: string) =>
    identity.service
      .from("invoices")
      .select("invoice_number")
      .eq("organization_id", org)
      .like("invoice_number", `${series}%`)
      .order("invoice_number", { ascending: false })
      .limit(1);
  const [company, customers, last, lastDeposit] = await Promise.all([
    identity.service
      .from("organizations")
      .select(CREATION_COMPANY_FIELDS)
      .eq("id", org)
      .single(),
    identity.service
      .from("customers")
      .select(CREATION_CUSTOMER_FIELDS)
      .eq("organization_id", org)
      .order("name")
      .limit(50),
    lastNumber(prefix),
    pilot ? lastNumber(depositPrefix) : null,
  ]);
  if (company.error || !company.data || customers.error || last.error || lastDeposit?.error) {
    logError("Údaje pro novou fakturu se nepodařilo načíst", company.error ?? customers.error ?? last.error ?? lastDeposit?.error, { request_id: requestId(request) });
    return apiError(request, "Údaje pro novou fakturu se nepodařilo načíst. Zkuste to znovu.", 503, "invoice_creation_read_failed");
  }
  const suggestion = (series: string, rows: { invoice_number: string }[] | null | undefined) => {
    const previous = rows?.[0]?.invoice_number.slice(series.length) ?? "0";
    const next = /^\d{1,8}$/.test(previous) ? Number(previous) + 1 : 1;
    return `${series}${String(next).padStart(6, "0")}`;
  };
  return NextResponse.json(
    {
      supplier: creationSupplier(company.data),
      customers: customers.data ?? [],
      today,
      suggested_number: suggestion(prefix, last.data),
      ...(pilot ? { suggested_deposit_number: suggestion(depositPrefix, lastDeposit?.data) } : {}),
      draft_scope: `${org}:${identity.user.id}`,
      can_send: Boolean(
        process.env.RESEND_API_KEY && process.env.REMINDER_EMAIL_FROM,
      ),
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
