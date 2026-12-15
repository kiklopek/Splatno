import { isRealPaymentDate } from "../payment-import";

export type Followup = {
  kind: string;
  revision: number;
  follow_on: string | null;
  note: string;
  created_at: string;
};

/**
 * Stav termínu otevřeného jednání vůči dnešku.
 *
 * `unknown` = termín chybí, není to platné RRRR-MM-DD, nebo nejde ověřit ani
 * dnešní datum. Záměrně se neslučuje s `overdue`: „slib po termínu“ je tvrzení
 * o datu, které tu žádné platné není, a tiché porovnání textů by z „2026-02-31“
 * udělalo uplynulý termín. U sporu je termín nepovinný, `unknown` tam tedy
 * není chyba.
 */
export type FollowupSchedule = "unknown" | "overdue" | "today" | "future";

export function followupSchedule(
  entry: Followup | undefined,
  day: string,
): FollowupSchedule {
  const on = entry?.follow_on;
  if (!on || !isRealPaymentDate(on) || !isRealPaymentDate(day)) return "unknown";
  if (on < day) return "overdue";
  return on === day ? "today" : "future";
}

export function isActiveFollowup(entry: Followup | undefined): entry is Followup {
  return entry !== undefined && entry.kind !== "resolved";
}

export function followupLabel(entry: Followup | undefined, day: string) {
  if (!isActiveFollowup(entry)) return null;
  const schedule = followupSchedule(entry, day);
  if (entry.kind === "promise")
    return schedule === "overdue"
      ? "Slib po termínu"
      : schedule === "today"
        ? "Slíbeno na dnes"
        : schedule === "future"
          ? "Slíbená úhrada"
          : "Slib bez termínu";
  return schedule === "overdue" || schedule === "today"
    ? "Prověřit spor"
    : "Otevřený spor";
}
