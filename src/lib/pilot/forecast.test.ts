import { expect, it } from "vitest";
import { forecast, type CashItem, parseBill } from "./forecast";
const row: CashItem = {
  id: "1",
  direction: "in",
  due: "2026-12-31",
  currency: "CZK",
  amount_minor: 110,
  name: "Buyer",
  number: "1",
  kind: null,
  follow_on: null,
  revision: 0,
};
it("separates currency and includes today through day 30 across a year boundary", () => {
  const data = forecast(
    "2026-12-31",
    [
      row,
      {
        ...row,
        id: "2",
        direction: "out",
        due: "2027-01-29",
        amount_minor: 200,
      },
      { ...row, id: "3", due: "2027-01-30" },
      { ...row, id: "4", currency: "EUR" },
    ],
    { CZK: 500 },
    "expected",
  );
  expect(data.CZK).toMatchObject({
    opening: 500,
    incoming: 110,
    outgoing: 200,
    closing: 410,
    receivable: 220,
  });
  expect(data.EUR.closing).toBeNull();
  expect(data.CZK.days).toHaveLength(30);
});
it("defers promises, omits disputes and overdue receipts, keeps past due expenses", () => {
  const data = forecast(
    "2026-12-31",
    [
      { ...row, kind: "promise", follow_on: "2027-01-08" },
      { ...row, kind: "dispute" },
      { ...row, due: "2026-10-10" },
      { ...row, due: "2026-11-10", direction: "out" },
    ],
    { CZK: 0 },
    "expected",
  ).CZK;
  expect(data.days[8].items).toHaveLength(1);
  expect(data.days[0].balance).toBe(-110);
  expect(data.closing).toBe(0);
  expect(data.excluded).toHaveLength(2);
});
it("retains expenses in a zero-receipts scenario", () => {
  expect(
    forecast(
      "2026-12-31",
      [row, { ...row, direction: "out" }],
      { CZK: 0 },
      "conservative",
    ).CZK.closing,
  ).toBe(-110);
});
it("rejects malformed or unsafe amounts, dates and currencies", () => {
  for (const item of [
    { ...row, amount_minor: 0.1 },
    { ...row, due: "2026-02-31" },
    { ...row, currency: "XXX!" },
  ])
    expect(() => forecast("2026-12-31", [item], {}, "expected")).toThrow();
  const bill = {
    name: "Supplier",
    number: "1",
    due: "2027-01-05",
    currency: "CZK",
    amount: "12,50",
  };
  expect(parseBill(bill).minor).toBe(1250);
  for (const amount of ["-1", "1.222", "1e4", "0", ""])
    expect(() => parseBill({ ...bill, amount })).toThrow();
});
