import { describe, it, expect, vi } from "vitest";
import { csv, records, kb } from "./import";
import { simulate, estimate } from "./model";
import { pilotCandidate, provisioned } from "./policy";
const bills = records(
  csv(
    'Číslo faktury;VS;Částka;Měna;Vystaveno;Splatnost;Odběratel;Stav\nA;001;1 200,50;CZK;1.3.2026;15.3.2026;"Firma; Brno";open',
    "invoices",
  ),
);
const payments = records(
  csv("ID,VS,Amount,Currency,Datum\nP1,1,1200.50,CZK,2026-03-16", "payments"),
);
describe("pilot", () => {
  it.each([
    [0, 490],
    [50, 490],
    [51, 494],
    [250, 1290],
    [251, 1292],
    [1000, 2790],
    [1001, 2791],
  ])("prices %i", (n, price) =>
    expect(estimate(n, 500)).toEqual({ price, plan: "Profi", flat: 1590 }),
  );
  it("matches Czech dates, quoting and normalized VS", () => {
    expect(bills[0].customer).toBe("Firma; Brno");
    expect(simulate(bills, payments)).toMatchObject({
      count: 1,
      items: [{ late: true }],
    });
  });
  it("isolates calendar months including empty ones", () => {
    expect(
      simulate(bills, [{ ...payments[0], date: "2026-05-01" }]).months.map(
        (x) => x.count,
      ),
    ).toEqual([0, 0, 1]);
    expect(() =>
      simulate(bills, [{ ...payments[0], date: "2026-05-30" }]),
    ).toThrow("90");
  });
  it("holds duplicates, partial, prepayments, blocked and foreign currency", () => {
    const p = payments[0];
    for (const rows of [
      [p, { ...p, id: "2" }],
      [{ ...p, amount: 10 }],
      [{ ...p, currency: "EUR" }],
      [{ ...p, date: "2026-02-28" }],
      [{ ...p, blocked: true }],
    ])
      expect(simulate(bills, rows).count).toBe(0);
    expect(simulate([...bills, { ...bills[0], id: "B" }], payments).count).toBe(
      0,
    );
  });
  it("rejects invalid CSV without accepting partial data", () => {
    for (const line of [
      "X;1;2;CZK;31.2.2026",
      "X;1;1.000;CZK;1.3.2026",
      "X;1;1;CZK;1.3.2026\nX;1;1;CZK;1.3.2026",
    ])
      expect(() =>
        records(csv("ID;VS;Amount;Currency;Datum\n" + line, "payments")),
      ).toThrow();
  });
  it("reads a KB record without storage", () => {
    const line = [
      "075",
      "0000001234567890",
      "0000000987654321",
      "0000000000042",
      "000000012345",
      "2",
      "0000000042",
      "0000000000",
      "0000000000",
      "000000",
      " ".repeat(20),
      "0",
      "0100",
      "140926",
    ].join("");
    expect(
      records(
        kb(
          new TextEncoder().encode(
            "0740000001234567890" + " ".repeat(109) + "\r\n" + line,
          ),
        ),
      )[0],
    ).toMatchObject({ vs: "42", amount: 123.45 });
  });
  it("requires both gates and an exact invoice", () => {
    vi.stubEnv("SPLATNO_PILOT_ORGS", "o");
    vi.stubEnv("SPLATNO_PILOT_READY", "x");
    expect(provisioned("o")).toBe(false);
    vi.unstubAllEnvs();
    const match = {
      confidence: "safe",
      kind: "exact",
      invoiceIds: ["A"],
      reason: "ok",
    } as const;
    const invoice = {
      ...bills[0],
      variable_symbol: "1",
      paid_amount: 0,
      issue_date: bills[0].date,
      invoice_number: "A",
      counterparty_name: "a",
    };
    const p = {
      ...payments[0],
      external_id: "p",
      variable_symbol: "1",
      booked_on: payments[0].date,
    };
    for (const allowed of [false, true])
      expect(
        pilotCandidate({ ...match, invoiceIds: ["A"] }, p, [invoice], allowed)
          ?.confidence,
      ).toBe(allowed ? "safe" : "review");
    expect(
      pilotCandidate(
        { ...match, invoiceIds: ["A"] },
        p,
        [{ ...invoice, paid_amount: 1 }],
        true,
      )?.confidence,
    ).toBe("review");
  });
});

describe("porovnání výsledkové ceny a paušálu", () => {
  it.each([
    [0, 790, "Start"],
    [100, 790, "Start"],
    [101, 1590, "Profi"],
    [500, 1590, "Profi"],
    [501, 2990, "Business"],
  ] as const)(
    "odděluje %i vydaných faktur od počtu uzavření",
    (issued, flat, plan) => {
      for (const count of [0, 300, 2000])
        expect(estimate(count, issued)).toEqual({
          price: count === 0 ? 490 : count === 300 ? 1390 : 3790,
          flat,
          plan,
        });
    },
  );
  it.each([
    [125, 100],
    [400, 500],
    [1200, 501],
  ])("bod zvratu při %i uzavřeních", (count, issued) => {
    const { price, flat } = estimate(count, issued);
    expect(price).toBe(flat);
    expect(estimate(count - 1, issued).price).toBeLessThan(flat);
    expect(estimate(count + 1, issued).price).toBeGreaterThan(flat);
  });
  it("ponechá odchylku o haléř, nesoulad měny a kolize VS ke kontrole", () => {
    const invoice = {
      ...bills[0],
      variable_symbol: "1",
      paid_amount: 0,
      issue_date: bills[0].date,
      invoice_number: "A",
      counterparty_name: "a",
    };
    const payment = {
      ...payments[0],
      external_id: "p",
      variable_symbol: "1",
      booked_on: payments[0].date,
    };
    const match = {
      confidence: "safe" as const,
      kind: "exact" as const,
      invoiceIds: ["A"],
      reason: "ok",
    };
    for (const row of [
      { ...payment, amount: 1200.49 },
      { ...payment, currency: "EUR" },
      { ...payment, counterparty_account_verified: false },
    ])
      expect(pilotCandidate(match, row, [invoice], true)?.confidence).toBe(
        "review",
      );
    expect(
      pilotCandidate(match, payment, [invoice, { ...invoice, id: "B" }], true)
        ?.confidence,
    ).toBe("review");
    expect(pilotCandidate(match, payment, [], true)?.confidence).toBe("review");
  });
});
