import "server-only";
import type { RequestIdentity } from "./auth";
import { canManageInvoices } from "./role-access";
import { validBalance, type CustomerBalance } from "./customers-page-data";

export type HistoryEvent = {
  kind: "invoice" | "cancelled" | "payment" | "reminder" | "email" | "followup";
  key: string;
  day: string;
  invoice_id: string;
  number: string;
  currency: string;
  amount: number | null;
  detail: string | null;
  state: string | null;
  follow_on: string | null;
};
export type CustomerHistory = {
  name: string;
  ico: string | null;
  email: string | null;
  balances: CustomerBalance[];
  currencies: string[];
  currency: string;
  page: number;
  total: number;
  rows: HistoryEvent[];
};

/** Null means the customer does not exist in this organization. */
export async function loadCustomerHistory(
  identity: RequestIdentity,
  id: string,
  query: { currency?: string; page?: string },
): Promise<CustomerHistory | null> {
  const org = identity.membership.organization_id;
  const currency = /^[A-Z]{3}$/.test(query.currency ?? "") ? query.currency! : "";
  const page = Math.min(10_000, Math.max(1, parseInt(query.page ?? "1", 10) || 1));
  const [customer, timeline] = await Promise.all([
    identity.service.rpc("customer_balances", { target_org: org }).eq("id", id).maybeSingle(),
    identity.service.rpc("customer_timeline", {
      target_org: org,
      target_customer: id,
      currency_filter: currency,
      page_number: page,
    }),
  ]);
  if (customer.error || timeline.error) throw Error("Historii zákazníka nelze ověřit.");
  if (!customer.data) return null;
  const data = timeline.data as { total?: unknown; currencies?: unknown; rows?: unknown } | null;
  const balances: unknown = customer.data.balances;
  if (
    !data ||
    !Number.isInteger(data.total) ||
    !Array.isArray(data.currencies) ||
    !Array.isArray(data.rows) ||
    !Array.isArray(balances) ||
    !balances.every(validBalance)
  )
    throw Error("Historii zákazníka nelze ověřit.");
  const notes = canManageInvoices(identity.membership.role);
  return {
    name: customer.data.name,
    ico: customer.data.ico,
    email: customer.data.email,
    balances,
    currencies: data.currencies as string[],
    currency,
    page,
    total: data.total as number,
    // Internal notes from negotiations stay with people who manage invoices.
    rows: (data.rows as HistoryEvent[]).map((row) =>
      row.kind === "followup" && !notes ? { ...row, detail: null } : row,
    ),
  };
}
