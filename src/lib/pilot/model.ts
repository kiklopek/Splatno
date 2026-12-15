import { proposePaymentMatch } from "../payment-matching";
import { PLANS } from "../plans";
import type { Row } from "./import";

export function estimate(count: number, issued: number) {
  if (
    ![count, issued].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 10000000,
    )
  )
    throw Error("Neplatný počet faktur.");
  const price =
    490 +
    4 * Math.min(200, Math.max(0, count - 50)) +
    2 * Math.min(750, Math.max(0, count - 250)) +
    Math.max(0, count - 1000);
  const plan = PLANS.find(
    (p) => p.monthlyInvoiceLimit === null || p.monthlyInvoiceLimit >= issued,
  )!;
  return { price, flat: plan.monthlyCzk, plan: plan.name };
}
export function simulate(invoices: Row[], payments: Row[]) {
  const dates = [...invoices, ...payments].map((r) => r.date).sort();
  if (
    !dates.length ||
    Date.parse(dates.at(-1)!) - Date.parse(dates[0]) >= 90 * 86400000
  )
    throw Error("Vyberte nejvýše 90 po sobě jdoucích dní.");
  const groups = new Map<string, Row[]>();
  for (const r of [...invoices, ...payments]) {
    if (!groups.has(r.vs)) groups.set(r.vs, []);
    groups.get(r.vs)!.push(r);
  }
  const bills = new Set(invoices);
  const byVs = new Map(
    Array.from(groups, ([key, rows]) => [
      key,
      rows.filter((r) => bills.has(r)),
    ]),
  );
  const closed = new Set<string>();
  const items = payments.map((p) => {
    const group = groups.get(p.vs)!;
    const candidates = byVs.get(p.vs)!;
    const bill = candidates[0];
    let reason = "";
    if (!p.vs || p.vs === "0") reason = "Chybí použitelný VS.";
    else if (!bill) reason = "Faktura s tímto VS chybí.";
    else if (candidates.length > 1) reason = "Více faktur se stejným VS.";
    else if (group.length > 2)
      reason = "Více plateb na jeden VS. Zkontrolujte součet a duplicity.";
    else if (bill.blocked || p.blocked)
      reason = "Stav dokladu nebo účet vyžaduje kontrolu.";
    else if (p.date < bill.date) reason = "Platba před vystavením.";
    else if (p.currency !== bill.currency) reason = "Jiná měna.";
    else if (p.amount !== bill.amount)
      reason =
        p.amount < bill.amount
          ? "Možná částečná úhrada."
          : "Přeplatek nebo souhrnná platba.";
    else {
      const match = proposePaymentMatch({ ...p, variable_symbol: p.vs }, [
        {
          ...bill,
          invoice_number: bill.id,
          counterparty_name: bill.customer,
          variable_symbol: bill.vs,
          paid_amount: 0,
        },
      ]);
      if (match.confidence === "safe" && match.kind === "exact")
        closed.add(bill.id);
      reason = match.reason;
    }
    const safe = !!bill && closed.has(bill.id);
    return {
      payment: p,
      bill: candidates.length === 1 ? bill : undefined,
      reason,
      safe,
      late: safe && p.date > bill.due,
    };
  });
  const months = [];
  const cursor = new Date(dates[0].slice(0, 7) + "-01");
  while (cursor.toISOString().slice(0, 7) <= dates.at(-1)!.slice(0, 7)) {
    const month = cursor.toISOString().slice(0, 7);
    const issued = invoices.filter((r) => r.date.startsWith(month)).length;
    const count = items.filter(
      (x) => x.safe && x.payment.date.startsWith(month),
    ).length;
    months.push({ month, issued, count, ...estimate(count, issued) });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return {
    items: items.sort((a, b) => Number(a.safe) - Number(b.safe)),
    months,
    count: closed.size,
    open: invoices.filter((r) => !closed.has(r.id) && !r.blocked),
  };
}
