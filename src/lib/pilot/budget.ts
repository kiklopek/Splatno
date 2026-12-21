import { estimate } from "./model";

export function validBudget(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 10_000_000
  );
}
// Use the same tariff in both directions. Never round up to a partially funded closure.
export function budgetProjection(
  closed: number,
  issued: number,
  budget: number | null,
) {
  const full = estimate(closed, issued);
  if (budget === null) return null;
  if (!validBudget(budget)) throw Error("Neplatný rozpočet.");
  const base = estimate(0, issued).price;
  if (budget < base)
    return {
      budget,
      covered: 0,
      manual: closed,
      price: null,
      remaining: budget,
      shortfall: full.price - budget,
      state: "below_base" as const,
    };
  let low = 0,
    high = closed;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimate(mid, issued).price <= budget) low = mid;
    else high = mid - 1;
  }
  const price = estimate(low, issued).price;
  return {
    budget,
    covered: low,
    manual: closed - low,
    price,
    remaining: budget - price,
    shortfall: Math.max(0, full.price - budget),
    state: low < closed ? "over" : price * 5 >= budget * 4 ? "near" : "ok",
  } as const;
}
