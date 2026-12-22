import { isIsoCurrency, minorUnits } from "../money";
import { isRealPaymentDate } from "../payment-import";

export type CashItem = {
  id: string;
  direction: "in" | "out";
  name: string;
  number: string;
  due: string;
  currency: string;
  amount_minor: number;
  kind: string | null;
  follow_on: string | null;
  revision: number;
};
export type Scenario = "due" | "expected" | "conservative";
type Day = { date: string; balance: number | null; items: CashItem[] };
type CurrencyPlan = {
  opening: number | null;
  closing: number | null;
  incoming: number;
  outgoing: number;
  receivable: number;
  payable: number;
  days: Day[];
  excluded: CashItem[];
};

export function parseBill(data: Record<string, unknown>) {
  const { name, number, due, currency, amount } = data;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim().length > 150 ||
    typeof number !== "string" ||
    !number.trim() ||
    number.trim().length > 80 ||
    typeof due !== "string" ||
    !isRealPaymentDate(due) ||
    typeof currency !== "string" ||
    !isIsoCurrency(currency) ||
    typeof amount !== "string" ||
    !/^\d{1,12}([,.]\d{1,2})?$/.test(amount)
  )
    throw Error("Neplatný závazek.");
  const minor = minorUnits(amount.replace(",", "."));
  if (minor <= 0) throw Error("Neplatná částka.");
  return {
    vendor: name.trim(),
    document: number.trim(),
    due,
    code: currency,
    minor,
  };
}

function safe(n: number) {
  if (!Number.isSafeInteger(n) || Math.abs(n) >= 2 ** 52)
    throw Error("Částku nelze ověřit.");
  return n;
}
export function forecast(
  today: string,
  items: CashItem[],
  openings: Record<string, number>,
  scenario: Scenario,
) {
  if (!isRealPaymentDate(today)) throw Error("Neplatné datum přehledu.");
  const dates = Array.from({ length: 30 }, (_, i) =>
    new Date(Date.parse(today) + i * 86400000).toISOString().slice(0, 10),
  );
  const result: Record<string, CurrencyPlan> = {};
  for (const currency of new Set([
    ...Object.keys(openings),
    ...items.map((item) => item.currency),
  ])) {
    if (!isIsoCurrency(currency)) throw Error("Neznámá měna.");
    const opening =
      openings[currency] === undefined ? null : safe(openings[currency]);
    result[currency] = {
      opening,
      closing: opening,
      receivable: 0,
      payable: 0,
      incoming: 0,
      outgoing: 0,
      excluded: [],
      days: dates.map((date) => ({ date, balance: null, items: [] })),
    };
  }
  for (const item of items) {
    const amount = safe(item.amount_minor);
    if (
      amount <= 0 ||
      !isRealPaymentDate(item.due) ||
      !["in", "out"].includes(item.direction)
    )
      throw Error("Doklad nelze ověřit.");
    const plan = result[item.currency];
    const incoming = item.direction === "in";
    const key = incoming ? "receivable" : "payable";
    plan[key] = safe(plan[key] + amount);
    let date = item.due;
    if (incoming && scenario === "expected" && item.kind === "promise")
      date = item.follow_on || "";
    if (
      incoming &&
      (scenario === "conservative" ||
        (scenario === "expected" &&
          (item.kind === "dispute" ||
            date < today ||
            !isRealPaymentDate(date))))
    ) {
      plan.excluded.push(item);
      continue;
    }
    if (date > dates[29]) continue;
    const day = plan.days[dates.indexOf(date < today ? today : date)];
    day.items.push(item);
    if (incoming) plan.incoming = safe(plan.incoming + amount);
    else plan.outgoing = safe(plan.outgoing + amount);
  }
  for (const plan of Object.values(result)) {
    for (const day of plan.days) {
      if (plan.closing !== null) {
        plan.closing = safe(
          plan.closing +
            day.items.reduce(
              (sum, row) =>
                safe(
                  sum + (row.direction === "in" ? 1 : -1) * row.amount_minor,
                ),
              0,
            ),
        );
      }
      day.balance = plan.closing;
    }
  }
  return result;
}

export type FinanceSnapshot = {
  org: string;
  day: string;
  checkedAt: string;
  items: CashItem[];
  openings: Record<string, number>;
  payments: number;
  review: number;
  /** Repeated invoices waiting to be issued; null when it could not be read. */
  recurring: number | null;
  accounts: {
    currency: string;
    reason: string;
    through: string | null;
    closingMinor: number | null;
    /** Closing balance of the last verified statement, valid on `through` even when it is no longer current. */
    lastMinor?: number | null;
    current: boolean;
    account: string;
  }[];
  editable: boolean;
};
