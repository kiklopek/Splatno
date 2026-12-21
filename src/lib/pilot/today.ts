import { accountHealth } from "../bank-formats/coverage";
import { organizationAccounts } from "../bank-accounts";
import { reminderReadiness } from "./reminder-readiness";
import type { RequestIdentity } from "@/lib/auth";
import { todayInTimeZone } from "../reminders";
import { provisioned } from "./policy";
import type { Followup } from "./followup";

type HistoryRow = Followup & { invoice_id: string };

/**
 * Historie jednání rozhodne, jestli faktura blokuje upomínku (slib, spor).
 * Nečitelná historie se proto nesmí tvářit jako „žádné jednání“ -- to je přesně
 * ten stav, ve kterém by se upomínka odeslala přes otevřený spor.
 *
 * Pořadí řádků z RPC není součástí kontraktu, nejnovější záznam je ten
 * s nejvyšší revizí. Chybějící nebo neceločíselná revize i shodné maximum
 * (dva různé záznamy se stejnou revizí) znamenají, že nejnovější záznam
 * nelze určit -- v obou případech se selhává, ne hádá.
 */
function orderedHistory(events: HistoryRow[]): Followup[] {
  if (!events.every((e) => Number.isInteger(e.revision)))
    throw Error("Historii jednání nelze ověřit.");
  const sorted = [...events].sort((a, b) => b.revision - a.revision);
  if (sorted.length > 1 && sorted[0].revision === sorted[1].revision)
    throw Error("Historii jednání nelze ověřit.");
  return sorted;
}

export async function today(identity: RequestIdentity, page = 1) {
  const { service, membership } = identity;
  const org = membership.organization_id;
  const now = new Date();
  const day = todayInTimeZone(now);
  const [company, extra, statements, payments, review, bills] =
    await Promise.all([
      service
        .from("organizations")
        .select(
          "auto_booking,name,pilot_approved_at,bank_account_czk,bank_account_eur",
        )
        .eq("id", org)
        .single(),
      service
        .from("organization_bank_accounts")
        .select("account,currency", { count: "exact" })
        .eq("organization_id", org),
      service
        .from("bank_statement_imports")
        .select(
          "statement_account,statement_currency,period_from,period_to,opening_minor,closing_minor,status,committed_at,account_mismatch,error_count,coverage_verified",
          { count: "exact" },
        )
        .eq("organization_id", org)
        .not("statement_account", "is", null)
        .neq("status", "discarded")
        .order("created_at", { ascending: false })
        .limit(1000),
      service
        .from("bank_payments")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org)
        .in("match_status", ["ambiguous", "unmatched"]),
      service
        .from("bank_statement_imports")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org)
        .eq("status", "review"),
      service
        .from("invoices")
        .select(
          "id,invoice_number,due_date,counterparty_email,reminders_paused,updated_at,counterparty_name,amount,paid_amount,currency",
          { count: "exact" },
        )
        .eq("organization_id", org)
        .in("status", ["pending", "overdue"])
        .lt("due_date", day)
        .order("due_date")
        .order("id")
        .range((page - 1) * 50, page * 50 - 1),
    ]);
  if (
    !company.data ||
    [company, extra, statements, payments, review, bills].some((x) => x.error)
  )
    throw Error("Pilot nelze načíst.");
  const history = await service.rpc("pilot_followup_history", {
    target_org: org,
    targets: (bills.data ?? []).map((b) => b.id),
  });
  if (history.error) throw Error("Historii nelze ověřit.");
  // Prázdné pole = ověřeně žádné jednání. null/undefined = odpověď chybí;
  // `?? []` by z ní udělalo totéž a odblokovalo upomínku.
  if (!Array.isArray(history.data)) throw Error("Historii nelze ověřit.");
  const rows = history.data as HistoryRow[];
  const limited =
    statements.count !== statements.data?.length ||
    extra.count !== extra.data?.length;
  const accounts = accountHealth(
    organizationAccounts(company.data, extra.data ?? []),
    statements.data ?? [],
    now,
    limited,
  );
  const stale =
    !accounts.length ||
    accounts.some((account) => !account.current) ||
    review.count !== 0 ||
    payments.count !== 0;
  return {
    accounts,
    organization: org,
    name: company.data.name,
    mode:
      company.data.auto_booking === "vs" && !company.data.pilot_approved_at
        ? "off"
        : company.data.auto_booking,
    admin: membership.role === "admin" && !identity.support,
    ready:
      provisioned(org) &&
      process.env.PAYMENT_RECONCILIATION_MODE === "automatic",
    stale,
    payments: payments.count,
    review: review.count,
    total: bills.count,
    items: (bills.data ?? []).map((b) => {
      const events = orderedHistory(rows.filter((h) => h.invoice_id === b.id));
      return {
        events,
        updated: b.updated_at,
        customer: b.counterparty_name,
        currency: b.currency,
        id: b.id,
        number: b.invoice_number,
        due: b.due_date,
        ...reminderReadiness(b, events[0], {
          day,
          accounts,
          review: review.count,
          payments: payments.count,
        }),
      };
    }),
  };
}
