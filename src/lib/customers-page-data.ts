import "server-only";

import type { RequestIdentity } from "@/lib/auth";
import { canManageInvoices, canViewFinancialInsights } from "@/lib/role-access";
import { PageDataError } from "@/lib/dashboard-page-data";

import { isIsoCurrency, minorUnits } from "./money";

export type CustomerBalance = {
  currency: string;
  total_invoiced: number;
  outstanding: number;
  overdue_amount: number;
};

export function validBalance(value: unknown): value is CustomerBalance {
  if (!value || typeof value !== "object") return false;
  const row = value as CustomerBalance;
  return (
    typeof row.currency === "string" &&
    isIsoCurrency(row.currency) &&
    [row.total_invoiced, row.outstanding, row.overdue_amount].every(
      (n) =>
        Number.isFinite(n) &&
        Math.abs(n) < 2 ** 46 &&
        minorUnits(n) / 100 === n,
    )
  );
}

export type CustomerSummary = {
  id: string;
  name: string;
  ico: string | null;
  dic: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  balances: CustomerBalance[];
  invoice_count: number;
  last_invoice_date: string | null;
  reminder_policy_name: string | null;
};

export type CustomersPageData = {
  customers: CustomerSummary[];
  can_manage: boolean;
};

// Shared by the initial server-rendered page load (avoids the client-side
// "loading…" flash before the customer table appears) and GET /api/customers
// (used for client-side SWR refetches).
export async function loadCustomersPageData(
  identity: RequestIdentity | null,
): Promise<CustomersPageData> {
  if (!identity) throw new PageDataError("Nejste přihlášený uživatel.", 401);
  if (!canViewFinancialInsights(identity.membership.role))
    throw new PageDataError("K seznamu zákazníků nemáte přístup.", 403);

  const customers: CustomerSummary[] = [];
  const pageSize = 500;
  let total: number | undefined;
  const seen = new Set<string>();
  do {
    const { data, error, count } = await identity.service
      .rpc(
        "customer_balances",
        { target_org: identity.membership.organization_id },
        { count: "exact" },
      )
      .order("id")
      .range(customers.length, customers.length + pageSize - 1);
    if (
      error ||
      !data ||
      count === null ||
      (total !== undefined && count !== total) ||
      customers.length + data.length > count ||
      (!data.length && customers.length < count)
    )
      throw new PageDataError(
        "Seznam zákazníků nelze ověřit. Obnovte stránku.",
        503,
      );
    if (count > 20_000)
      throw new PageDataError("Počet zákazníků překračuje limit 20 000.", 413);
    total = count;
    for (const row of data) {
      if (
        seen.has(row.id) ||
        !Array.isArray(row.balances) ||
        !row.balances.every(validBalance)
      )
        throw new PageDataError("Částky zákazníků nelze ověřit.", 503);
      seen.add(row.id);
      customers.push({ ...row, balances: row.balances as CustomerBalance[] });
    }
  } while (customers.length < total);
  return { customers, can_manage: canManageInvoices(identity.membership.role) };
}
