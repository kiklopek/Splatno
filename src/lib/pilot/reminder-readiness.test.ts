import { describe, it, expect } from "vitest";
import { reminderReadiness } from "./reminder-readiness";

const bill = {
  invoice_number: "FV-1",
  amount: 110.3,
  paid_amount: 10.2,
  due_date: "2026-12-10",
  counterparty_email: "customer@example.test",
  currency: "CZK",
  reminders_paused: false,
};
const context = {
  day: "2026-12-15",
  payments: 0,
  review: 0,
  accounts: [{ currency: "CZK", current: true }],
};
const event = {
  kind: "promise",
  revision: 1,
  follow_on: "2026-12-14",
  note: "private",
  created_at: "2026-12-11",
};
describe("pilot reminder checklist", () => {
  it("shows only the outstanding balance without addresses or private notes", () => {
    const result = reminderReadiness(
      bill,
      { ...event, kind: "resolved" },
      context,
    );
    expect(result.balance).toBe(100.1);
    expect(result.reminder.preview).toContain("100,10 CZK");
    expect(result.reminder.preview).toContain("FV-1");
    expect(result.reminder.preview).not.toMatch(/customer|private/);
  });
  it.each([
    { ...event },
    { ...event, follow_on: context.day },
    { ...event, follow_on: "2026-12-17" },
    { ...event, kind: "dispute" },
    { ...event, kind: "dispute", follow_on: null },
  ])("blocks until resolved %j", (last) => {
    expect(reminderReadiness(bill, last, context).reminder.preview).toBeNull();
  });
  it.each([
    { paid_amount: bill.amount },
    { paid_amount: 120 },
    { paid_amount: -1 },
    { due_date: context.day },
    { due_date: "2026-02-31" },
    { invoice_number: " " },
    { counterparty_email: "bad" },
    { counterparty_email: null },
    { reminders_paused: true },
  ])("checks invoice after resolving %j", (change) => {
    expect(
      reminderReadiness(
        { ...bill, ...change },
        { ...event, kind: "resolved" },
        context,
      ).reminder.preview,
    ).toBeNull();
  });
  it.each([
    { payments: null },
    { review: null },
    { review: 1 },
    { payments: 4 },
    { accounts: [] },
    { accounts: [{ currency: "EUR", current: true }] },
    { accounts: [...context.accounts, { currency: "EUR", current: false }] },
  ])("fails closed for missing evidence %j", (change) => {
    expect(
      reminderReadiness(bill, undefined, { ...context, ...change }).reminder,
    ).toMatchObject({ preview: null, checkPayments: true });
  });
  it("shows simultaneous issues and keeps overdue promise first", () => {
    const result = reminderReadiness(
      { ...bill, counterparty_email: "", reminders_paused: true },
      event,
      { ...context, review: 1, payments: 1 },
    );
    expect(result.reason).toBe("Slib po termínu");
    expect(result.reminder.blockers).toHaveLength(5);
  });
});
