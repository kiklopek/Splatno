import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { logError } from "@/lib/structured-log";
import { getRequestIdentity } from "@/lib/auth";
import { canViewFinancialInsights } from "@/lib/role-access";
import { generateInvoicePdf, invoicePdfFilename, invoicePdfResponse } from "@/lib/invoice-pdf";
import { generateIssuedInvoicePdf } from "@/lib/issued-invoice-pdf";
import { issuedDocument } from "@/lib/invoice-creation";
import type { Invoice } from "@/types/invoice";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const identity = await getRequestIdentity();
  if (!identity) return NextResponse.json({ error: "Nejste přihlášený uživatel." }, { status: 401 });
  if (!canViewFinancialInsights(identity.membership.role)) {
    return NextResponse.json({ error: "Nemáte oprávnění fakturu zobrazit." }, { status: 403 });
  }

  const organizationId = identity.membership.organization_id;
  const { data: invoice, error: invoiceError } = await identity.service.from("invoices").select("*")
    .eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (invoiceError) {
    logError("Fakturu pro PDF se nepodařilo načíst", invoiceError, { invoice_id: id });
    return apiError(request, "Fakturu se nepodařilo načíst.", 500, "invoice_read_failed");
  }
  if (!invoice) return NextResponse.json({ error: "Faktura nebyla nalezena." }, { status: 404 });

  const { data: company, error: companyError } = await identity.service.from("organizations")
    .select("name, ico, dic, registered_address, operating_address, phone, email, bank_account_czk, bank_account_eur, vat_payer, bank_accounts:organization_bank_accounts(account, currency)")
    .eq("id", organizationId).maybeSingle();
  if (companyError || !company) {
    logError("Firemní údaje pro PDF se nepodařilo načíst", companyError, { invoice_id: id });
    return apiError(request, "Firemní údaje se nepodařilo načíst.", 500, "company_read_failed");
  }

  if (new URL(request.url).searchParams.get("document") === "tax") {
    const snapshot = issuedDocument(invoice);
    const { data: receipt, error } = await identity.service.from("invoice_deposit_taxes")
      .select("document_number, tax_date, issue_date").eq("organization_id", organizationId).eq("deposit_id", id).maybeSingle();
    if (error) {
      logError("Daňový doklad k záloze se nepodařilo načíst", error, { invoice_id: id });
      return apiError(request, "Daňový doklad se nepodařilo načíst.", 500, "deposit_tax_read_failed");
    }
    if (!receipt || !snapshot) return NextResponse.json({ error: "Daňový doklad k této záloze neexistuje." }, { status: 404 });
    return invoicePdfResponse(await generateIssuedInvoicePdf(snapshot, receipt), `Danovy-doklad-${receipt.document_number.replace(/[^A-Za-z0-9._-]/g, "")}.pdf`);
  }

  const bytes = await generateInvoicePdf(invoice as Invoice, company);
  return invoicePdfResponse(bytes, invoicePdfFilename(invoice as Invoice));
}
