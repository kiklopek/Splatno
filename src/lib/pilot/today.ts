import { followupLabel } from "./followup";
import type { RequestIdentity } from "@/lib/auth";
import { todayInTimeZone } from "../reminders";
import { provisioned } from "./policy";

export async function today(identity: RequestIdentity, page = 1) {
  const { service, membership } = identity;
  const org = membership.organization_id;
  const [company, last, payments, review, bills] = await Promise.all([
    service
      .from("organizations")
      .select("auto_booking,name,pilot_approved_at")
      .eq("id", org)
      .single(),
    service
      .from("bank_statement_imports")
      .select("committed_at,period_to")
      .eq("organization_id", org)
      .eq("account_mismatch", false)
      .eq("error_count", 0)
      .not("committed_at", "is", null)
      .order("committed_at", { ascending: false })
      .limit(1),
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
    [company, last, payments, review, bills].some((x) => x.error)
  )
    throw Error("Pilot nelze načíst.");
  const history = await service.rpc("pilot_followup_history", {
    target_org: org,
    targets: (bills.data ?? []).map((b) => b.id),
  });
  if (history.error) throw Error("Historii nelze ověřit.");
  const day = todayInTimeZone();
  const statement = last.data?.[0];
  const age = statement?.committed_at
    ? Date.now() - Date.parse(statement.committed_at)
    : Infinity;
  const stale = !(
    age >= 0 &&
    age <= 86400000 &&
    statement?.period_to === todayInTimeZone()
  );
  return {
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
