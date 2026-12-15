import type { RequestIdentity } from "@/lib/auth";
import { todayInTimeZone } from "../reminders";
import { provisioned } from "./policy";

export async function today(identity: RequestIdentity) {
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
        "id,invoice_number,due_date,counterparty_email,reminders_paused",
        { count: "exact" },
      )
      .eq("organization_id", org)
      .in("status", ["pending", "overdue"])
      .lt("due_date", todayInTimeZone())
      .order("due_date")
      .order("id")
      .limit(50),
  ]);
  if (
    !company.data ||
    [company, last, payments, review, bills].some((x) => x.error)
  )
    throw Error("Pilot nelze načíst.");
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
    items: (bills.data ?? []).map((b) => ({
      id: b.id,
      number: b.invoice_number,
      due: b.due_date,
      reason: b.reminders_paused
        ? "Pozastaveno"
        : !b.counterparty_email?.trim()
          ? "Doplnit kontakt"
          : stale || payments.count || review.count
            ? "Ověřit úhradu"
            : "Zkontrolovat splatnost",
    })),
  };
}
