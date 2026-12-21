import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Invoice } from "@/types/invoice";
import { CustomerPreview } from "./customer-preview";
const base = {
  invoice_number: "FV-17",
  currency: "CZK",
  due_date: "2026-12-17",
  payment_account: "6786420257/0100",
  variable_symbol: "00123",
};
const issued = {
  ...base,
  version: 1,
  request_id: "private-id",
  payment_method: "bank",
  supplier: { name: "Dodavatel s.r.o.", email: "private-mail" },
  totals: { gross: 100.2 },
  internal_note: "private-note",
};
function render(changes: Partial<Invoice> = {}, doc: unknown = issued) {
  const invoice = {
    ...base,
    counterparty_name: "Příjemce",
    status: "pending",
    amount: 100.2,
    paid_amount: 75.11,
    notes: "private-remark",
    money_evidence: { issued_document: doc },
    ...changes,
  } as Invoice;
  return renderToStaticMarkup(<CustomerPreview invoice={invoice} />);
}
describe("customer invoice preview", () => {
  it("shows original issuer, due date, VS and exact remaining amount without confidential fields", () => {
    const html = render();
    for (const text of [
      "Dodavatel s.r.o.",
      "17. 12. 2026",
      "25,09",
      "00123",
      base.payment_account,
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("private");
  });
  it.each(["paid", "cancelled"] as const)(
    "shows no instructions for %s",
    (status) => {
      const html = render({
        status,
        paid_amount: status === "paid" ? 100.2 : 0,
      });
      expect(html).toContain("0,00");
      expect(html).not.toContain(base.payment_account);
      expect(html).not.toContain("Zbývá uhradit");
    },
  );
  it("does not substitute imported accounts or mismatched instructions", () => {
    for (const doc of [
      null,
      { ...issued, currency: "EUR" },
      { ...issued, variable_symbol: "456" },
      { ...issued, payment_method: "cash" },
      { ...issued, payment_account: "6844160247/0100" },
    ]) {
      const html = render({}, doc);
      expect(html).not.toContain(base.payment_account);
      expect(html).not.toContain("6844160247");
    }
    expect(
      render(
        { payment_account: "neplatny" },
        { ...issued, payment_account: "neplatny" },
      ),
    ).not.toContain("neplatny");
  });
});
