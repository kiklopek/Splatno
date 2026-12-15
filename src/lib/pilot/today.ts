import { accountHealth } from "../bank-formats/coverage";
import { organizationAccounts } from "../bank-accounts";
import { followupLabel } from "./followup";
import type { RequestIdentity } from "@/lib/auth";
import { todayInTimeZone } from "../reminders";
import { provisioned } from "./policy";

export async function today(identity: RequestIdentity, page = 1) {
  const { service, membership } = identity;
  const org = membership.organization_id;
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
        .lt("due_date", todayInTimeZone())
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
  const day = todayInTimeZone();
  const limited =
    statements.count !== statements.data?.length ||
    extra.count !== extra.data?.length;
  const accounts = accountHealth(
    organizationAccounts(company.data, extra.data ?? []),
    statements.data ?? [],
    new Date(),
    limited,
  );
  const stale =
    !accounts.length ||
    accounts.some((account) => !account.current) ||
    !!review.count ||
    !!payments.count;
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
      const events = (history.data ?? []).filter((h) => h.invoice_id === b.id);
      return {
        events,
        updated: b.updated_at,
        customer: b.counterparty_name,
        balance: Math.round((b.amount - b.paid_amount) * 100) / 100,
        currency: b.currency,
        id: b.id,
        number: b.invoice_number,
        due: b.due_date,
        reason:
          followupLabel(events[0], day) ??
          (b.reminders_paused
            ? "Pozastaveno"
            : !b.counterparty_email?.trim()
              ? "Doplnit kontakt"
              : stale || payments.count || review.count
                ? "Ověřit úhradu"
                : "Zkontrolovat splatnost"),
      };
    }),
  };
}
