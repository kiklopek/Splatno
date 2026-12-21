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
  it.each([
    { follow_on: null },
    { follow_on: "" },
    { follow_on: "2026-02-31" },
    { follow_on: "15.12.2026" },
    { follow_on: "2026-12-1" },
  ])("blocks a promise whose date cannot be read %j", (change) => {
    const result = reminderReadiness(bill, { ...event, ...change }, context);
    expect(result.reminder.preview).toBeNull();
    expect(result.reason).toBe("Slib bez termínu");
    expect(result.reminder.blockers[0]).toContain("chybí platný termín");
  });
  it("does not call an unreadable promise date overdue", () => {
    const unreadable = reminderReadiness(
      bill,
      { ...event, follow_on: "2026-02-31" },
      context,
    );
    const overdue = reminderReadiness(bill, event, context);
    expect(overdue.reason).toBe("Slib po termínu");
    expect(overdue.reminder.blockers[0]).toContain("Termín příslibu uplynul");
    expect(unreadable.reminder.blockers[0]).not.toBe(
      overdue.reminder.blockers[0],
    );
  });
  it("cannot judge a promise date against an unverifiable today", () => {
    const result = reminderReadiness(bill, event, {
      ...context,
      day: "2026-13-01",
    });
    expect(result.reason).toBe("Slib bez termínu");
    expect(result.reminder.preview).toBeNull();
  });
  it.each([
    { follow_on: null },
    { follow_on: "2026-02-31" },
    { follow_on: "2026-12-17" },
  ])("keeps a dispute blocking with or without a date %j", (change) => {
    const result = reminderReadiness(
      bill,
      { ...event, kind: "dispute", ...change },
      context,
    );
    expect(result.reminder.preview).toBeNull();
    expect(result.reminder.blockers).toContain(
      "Nejdřív prověřte a uzavřete spor v historii jednání.",
    );
  });
  it.each([
    { amount: Number.NaN },
    { amount: Number.POSITIVE_INFINITY },
    { amount: "abc" as unknown as number },
    { paid_amount: Number.NaN },
    { paid_amount: undefined as unknown as number },
    { amount: 1e30 },
  ])("fails closed on an unreadable amount %j", (change) => {
    const broken = { ...bill, ...change };
    expect(() => reminderReadiness(broken, undefined, context)).not.toThrow();
    const result = reminderReadiness(broken, undefined, context);
    expect(result.reminder.preview).toBeNull();
    expect(result.reminder.blockers).toContain(
      "Ověřte zůstatek faktury a přiřazené platby.",
    );
  });
  it("never enables sending from a snapshot, even with nothing to fix", () => {
    const result = reminderReadiness(
      bill,
      { ...event, kind: "resolved" },
      context,
    );
    expect(result.reminder.blockers).toHaveLength(0);
    expect(result.reminder).not.toHaveProperty("send");
    expect(Object.keys(result.reminder).sort()).toEqual([
      "blockers",
      "checkPayments",
      "preview",
    ]);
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
