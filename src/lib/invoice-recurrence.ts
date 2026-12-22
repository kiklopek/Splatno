import type { CreationDraft } from "./invoice-creation";

export const RECURRENCE_INTERVALS = [
  [1, "Každý měsíc"],
  [2, "Každé 2 měsíce"],
  [3, "Každé čtvrtletí"],
  [6, "Každého půl roku"],
  [12, "Každý rok"],
] as const;
export const intervalName = (months: number) =>
  RECURRENCE_INTERVALS.find(([value]) => value === months)?.[1] ?? `Každých ${months} měsíců`;

/** What stays the same in every period. Numbers and dates are always new. */
export type RecurrenceTemplate = Pick<
  CreationDraft,
  "customer_id" | "customer" | "currency" | "payment_method" | "payment_account" | "items" | "public_note" | "internal_note"
>;
export type Recurrence = {
  id: string;
  source: { id: string; number: string };
  customer: string;
  currency: string;
  /** Null when the template no longer produces a valid amount. */
  total: number | null;
  interval_months: number;
  next_on: string;
  due_days: number;
  active: boolean;
  due: boolean;
  last_invoice_id: string | null;
};
export type RecurrenceSource = {
  id: string;
  number: string;
  customer: string;
  total: number;
  currency: string;
  due_days: number;
  next_on: string;
  interval_months: number;
  exists: boolean;
};

/** The anchor day survives short months: 31 Jan, 28 Feb, 31 Mar. */
export function nextPeriod(day: string, months: number, anchor: number) {
  const [year, month] = day.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(anchor, last));
  return target.toISOString().slice(0, 10);
}
export function addDays(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
