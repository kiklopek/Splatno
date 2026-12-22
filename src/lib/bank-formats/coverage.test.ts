import { describe, expect, it } from "vitest";
import { accountHealth, kbEvidence, statementCurrencies } from "./coverage";
import { canonicalAccount } from "../bank-accounts";

const own = "0000006786420257";
const minor = (amount: number) => String(amount).padStart(14, "0");
const head = (
  "074" +
  own +
  " ".repeat(20) +
  "141226" +
  minor(100) +
  "+" +
  minor(150) +
  "+" +
  minor(20) +
  "0" +
  minor(70) +
  "0001151226"
).padEnd(128);
const entry = (amount: number, code: number) =>
  (
    "075" +
    own +
    " ".repeat(29) +
    String(amount).padStart(12, "0") +
    code
  ).padEnd(128);
const file = (...rows: string[]) => new TextEncoder().encode(rows.join("\r\n"));
describe("KB balance evidence", () => {
  it("accounts for reversals in both directions", () => {
    expect(
      kbEvidence(
        file(head, entry(25, 1), entry(5, 4), entry(80, 2), entry(10, 5)),
      ),
    ).toEqual({
      previous: "2026-12-14",
      date: "2026-12-15",
      opening: 100,
      closing: 150,
    });
  });
  it("rejects mismatched header totals even for identical net movement", () => {
    expect(kbEvidence(file(head, entry(21, 1), entry(71, 2)))).toBeNull();
  });
  it("rejects foreign account, unknown code, impossible dates and wrong balance", () => {
    for (const bad of [
      head.replace(own, "1000006786420257"),
      head.replace("151226", "311126"),
      head.replace("150+", "160+"),
      head.replace("141226", "151226"),
      head.trim(),
    ]) {
      expect(kbEvidence(file(bad, entry(20, 1), entry(70, 2)))).toBeNull();
    }
    expect(
      kbEvidence(file(head, entry(20, 1), entry(70, 2), entry(0, 3))),
    ).toBeNull();
  });
});
const czk = { account: "6786420257/0100", currency: "CZK", primary: true };
const eur = { ...czk, currency: "EUR" };
const row = {
  statement_account: canonicalAccount(czk.account),
  statement_currency: "CZK",
  period_from: "2026-12-14",
  period_to: "2026-12-15",
  opening_minor: 100,
  closing_minor: 150,
  committed_at: "2026-12-14T23:01:00Z",
  status: "committed",
  account_mismatch: false,
  error_count: 0,
  coverage_verified: true,
};
const now = new Date("2026-12-14T23:02:00Z");
describe("per-account freshness", () => {
  it("separates currencies and banks and deduplicates equivalent account formats after Prague midnight", () => {
    const accounts = [
      czk,
      { ...czk, account: row.statement_account! },
      eur,
      { ...czk, account: "6844160247/0100" },
    ];
    expect(statementCurrencies(czk.account, accounts)).toEqual(["CZK", "EUR"]);
    expect(accountHealth(accounts, [row], now).map((a) => a.current)).toEqual([
      true,
      false,
      false,
    ]);
  });
  it("rejects incomplete or untrusted statements", () => {
    for (const change of [
      { error_count: 1 },
      { account_mismatch: true },
      { coverage_verified: false },
      { closing_minor: null },
      { statement_currency: null },
      { status: "review" },
      { committed_at: "2026-12-14T23:03:00Z" },
      { committed_at: "2026-12-13T23:01:00Z" },
    ]) {
      expect(
        accountHealth([czk], [{ ...row, ...change }], now)[0].current,
      ).toBe(false);
    }
    expect(accountHealth([czk], [row], now, true)[0].current).toBe(false);
  });
  it("keeps the last verified balance for display without calling it current", () => {
    const [next] = accountHealth([czk], [row], new Date("2026-12-16T08:00:00Z"));
    expect(next).toMatchObject({ current: false, closingMinor: null, lastMinor: 150, through: "2026-12-15" });
    expect(accountHealth([czk], [row], now, true)[0].lastMinor).toBeNull();
    expect(accountHealth([czk], [{ ...row, coverage_verified: false }], now)[0].lastMinor).toBeNull();
  });
  it("requires continuity between successive verified statements", () => {
    const older = {
      ...row,
      period_from: "2026-12-11",
      period_to: "2026-12-14",
      closing_minor: 100,
    };
    expect(accountHealth([czk], [older, row], now)[0].current).toBe(true);
    for (const bad of [
      row,
      { ...older, closing_minor: 99 },
      { ...older, period_to: "2026-12-13" },
      { ...older, status: "review" },
    ])
      expect(accountHealth([czk], [row, bad], now)[0].current).toBe(false);
  });
});
