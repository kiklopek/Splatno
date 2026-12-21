import "server-only";
import type { ArchiveFilters } from "./archive-filters";
import { validPaymentHighlight } from "./workspace-search";

import type { RequestIdentity } from "@/lib/auth";
import { canAccessOperations, canManageInvoices } from "@/lib/role-access";
import { canUseGpcImport } from "@/lib/gpc-feature";
import { PageDataError } from "@/lib/dashboard-page-data";
import {
  assistanceFlags,
  type AssistanceFlags,
} from "@/lib/payment-assistance-flags";

export type PaymentsPagePayment = {
  id: string;
  external_id: string;
  booked_on: string;
  amount: number;
  currency: string;
  variable_symbol: string | null;
  counterparty_name: string | null;
  match_status: "matched" | "split" | "unmatched" | "ambiguous";
  source: "bank_import" | "manual";
  invoice_id: string | null;
  match_reason?: string | null;
  invoices?: { invoice_number: string; counterparty_name: string } | null;
  allocations: Array<{
    invoice_id: string;
    amount: number;
    invoice_number: string;
    counterparty_name: string;
  }>;
};
export type PaymentsPageOpenInvoice = {
  id: string;
  invoice_number: string;
  counterparty_name: string;
  amount: number;
  paid_amount: number;
  currency: string;
  variable_symbol: string | null;
};
export type PaymentsPageData = {
  archive?: ArchiveFilters & { total: number };
  incomplete_candidates?: boolean;
  payments: PaymentsPagePayment[];
  open_invoices: PaymentsPageOpenInvoice[];
  can_manage: boolean;
  gpc_enabled: boolean;
  runtime_mode: "production-database";
  assistance_flags?: AssistanceFlags;
};

// Shared by the initial server-rendered page load (avoids the client-side
// "loading…" flash before the import panel appears) and GET /api/payments
// (used for refetching after a mutation).
// `includePayments: false` je pro nahrávací podstránku /invoices/payments,
// která zobrazuje jen import výpisu -- historii plateb ani jejich alokace
// nepotřebuje, takže se ty dotazy vůbec neposílají. Seznam plateb a archiv
// žije na /invoices/payments/archive.
export async function loadPaymentsPageData(
  identity: RequestIdentity | null,
  options: {
    archive?: ArchiveFilters;
    includePayments?: boolean;
    highlightPaymentId?: string;
  } = {},
): Promise<PaymentsPageData> {
  if (!identity) throw new PageDataError("Nejste přihlášený uživatel.", 401);
  if (!canAccessOperations(identity.membership.role))
    throw new PageDataError(
      "Čtenář nemá přístup ke správě bankovních plateb.",
      403,
    );

  const includePayments = options.includePayments !== false;
  const organizationId = identity.membership.organization_id;
  const assistance = assistanceFlags(organizationId);
  // Dotaz se jen sestaví; odešle se až jeho awaitem níž, takže při
  // includePayments === false neproběhne vůbec.
  const paymentQuery = () =>
    identity.service
      .from("bank_payments")
      .select(
        assistance.mode !== "off"
          ? "id, external_id, booked_on, amount, currency, variable_symbol, counterparty_name, match_status, source, invoice_id, match_reason, invoices!bank_payments_invoice_id_fkey(invoice_number, counterparty_name)"
          : "id, external_id, booked_on, amount, currency, variable_symbol, counterparty_name, match_status, source, invoice_id, invoices!bank_payments_invoice_id_fkey(invoice_number, counterparty_name)",
      )
      .eq("organization_id", organizationId);
  const filters = options.archive;
  async function loadArchive() {
    if (!includePayments) return null;
    let query = paymentQuery();
    let archive;
    let ids: string[] | undefined;
    if (filters) {
      const result = await identity!.service.rpc("payment_archive", {
        target_org: organizationId,
        query_text: filters.q,
        scope: filters.scope,
        ordering: filters.sort,
        page_number: filters.page,
      });
      if (result.error || !result.data)
        throw new PageDataError("Archiv se nepodařilo načíst.", 503);
      ids = result.data.ids;
      archive = { ...filters, total: result.data.total };
      if (!ids.length) return { data: [], error: null, archive };
      query = query.in("id", ids);
      if (filters.scope === "review")
        query = query.in("match_status", ["ambiguous", "unmatched"]);
    }
    const result = await query
      .order("booked_on", { ascending: false })
      .order("id")
      .limit(100)
      .overrideTypes<
        Array<Omit<PaymentsPagePayment, "allocations">>,
        { merge: false }
      >();
    if (ids && result.data) {
      if (result.data.length !== ids.length)
        throw new PageDataError("Platby se změnily. Obnovte seznam.", 409);
      const positions = new Map(ids.map((id, index) => [id, index]));
      result.data.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!);
    }
    return { ...result, archive };
  }
  const [
    paymentsResult,
    { data: openInvoices, error: invoiceError, count: invoiceCount },
  ] = await Promise.all([
    loadArchive(),
    identity.service
      .from("invoices")
      .select(
        "id, invoice_number, counterparty_name, amount, paid_amount, currency, variable_symbol",
        { count: "exact" },
      )
      .eq("organization_id", organizationId)
      .in("status", ["pending", "overdue"])
      .order("due_date", { ascending: true })
      .order("id")
      .limit(500),
  ]);
  let data = paymentsResult?.data ?? [];
  const error = paymentsResult?.error ?? null;
  if (error || invoiceError)
    throw new PageDataError(
      "Bankovní platby se nepodařilo načíst. Zkuste to prosím znovu za chvíli.",
      500,
    );

  const highlightPaymentId = validPaymentHighlight(options.highlightPaymentId);
  if (
    includePayments &&
    !filters?.q &&
    filters?.scope !== "review" &&
    highlightPaymentId &&
    !data.some((payment) => payment.id === highlightPaymentId)
  ) {
    const extra = await paymentQuery()
      .eq("id", highlightPaymentId)
      .limit(1)
      .overrideTypes<
        Array<Omit<PaymentsPagePayment, "allocations">>,
        { merge: false }
      >();
    if (extra.error)
      throw new PageDataError("Vybranou platbu se nepodařilo načíst.", 500);
    data = [...(extra.data ?? []), ...data];
  }

  const paymentIds = (data ?? []).map((payment) => payment.id);
  // Faktura se přibalí k alokaci rovnou (dřív samostatný dotaz čekající na
  // výsledek tohohle -- o kolo k databázi víc na každé otevření Plateb).
  const {
    data: allocations,
    error: allocationError,
    count: allocationCount,
  } = paymentIds.length
    ? await identity.service
        .from("bank_payment_allocations")
        .select(
          "bank_payment_id, invoice_id, amount, invoice:invoices!bank_payment_allocations_invoice_same_org(invoice_number, counterparty_name)",
          { count: "exact" },
        )
        .eq("organization_id", organizationId)
        .eq("is_committed", true)
        .in("bank_payment_id", paymentIds)
        .overrideTypes<
          Array<{
            bank_payment_id: string | null;
            invoice_id: string;
            amount: number;
            invoice: {
              invoice_number: string;
              counterparty_name: string;
            } | null;
          }>,
          { merge: false }
        >()
    : { data: [], error: null, count: 0 };
  if (
    allocationError ||
    (allocationCount != null && allocations?.length !== allocationCount)
  )
    throw new PageDataError("Rozdělení plateb nelze ověřit.", 503);
  const invoiceById = new Map(
    (allocations ?? []).flatMap((allocation) =>
      allocation.invoice
        ? [[allocation.invoice_id, allocation.invoice] as const]
        : [],
    ),
  );
  const allocationsByPayment = new Map<
    string,
    PaymentsPagePayment["allocations"]
  >();
  for (const allocation of allocations ?? [])
    allocationsByPayment.set(allocation.bank_payment_id!, [
      ...(allocationsByPayment.get(allocation.bank_payment_id!) ?? []),
      {
        invoice_id: allocation.invoice_id,
        amount: Number(allocation.amount),
        invoice_number:
          invoiceById.get(allocation.invoice_id)?.invoice_number ?? "Faktura",
        counterparty_name:
          invoiceById.get(allocation.invoice_id)?.counterparty_name ?? "",
      },
    ]);

  return {
    payments: (data ?? []).map((payment) => ({
      ...payment,
      allocations: allocationsByPayment.get(payment.id) ?? [],
    })) as PaymentsPagePayment[],
    archive: paymentsResult?.archive,
    incomplete_candidates:
      invoiceCount == null || invoiceCount !== openInvoices?.length,
    open_invoices: openInvoices ?? [],
    can_manage: canManageInvoices(identity.membership.role),
    gpc_enabled: canUseGpcImport(identity.membership.role),
    runtime_mode: "production-database",
    ...(assistance.mode !== "off" || assistance.camt
      ? { assistance_flags: assistance }
      : {}),
  };
}
