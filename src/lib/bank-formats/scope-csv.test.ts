import { it, expect } from "vitest";
import { parseCsvStatement } from "../csv-statement-parser";
import { csvSource } from "./mapped-csv";
import { scopeCsv } from "./scope-csv";
import { canonicalAccount } from "../bank-accounts";
const accounts = ["6786420257/0100", "6844160247/0100"].map((account) => ({
  account,
  currency: "CZK",
  primary: false,
}));
const bytes = new TextEncoder().encode(
  "ID pohybu;Datum;Částka;Měna;VS\n1;1.12.2026;100;CZK;123",
);
const parse = () =>
  parseCsvStatement(bytes, { headerLine: 1, map: csvSource(bytes).map });
it("distinguishes overlapping transaction numbers and keeps the bank ID", () => {
  const a = parse(),
    b = parse();
  const ids = scopeCsv(a, accounts[0].account, accounts);
  scopeCsv(b, accounts[1].account, accounts);
  expect(ids.get(a.payments[0].external_id)).toBe("1");
  expect(a.entries[0].payment?.external_id).toBe(a.payments[0].external_id);
  expect(a.entries[0].fingerprint).not.toBe(b.entries[0].fingerprint);
  expect(a.accountNumber).toBe(canonicalAccount(accounts[0].account));
});
it("never guesses an account or overwrites statement currency", () => {
  const p = parse();
  scopeCsv(p, undefined, accounts);
  expect(p.payments[0].external_id).toBe("1");
  expect(() => scopeCsv(p, accounts[0].account, [accounts[1]])).toThrow(/účet/);
  expect(() =>
    scopeCsv(p, accounts[0].account, [{ ...accounts[0], currency: "EUR" }]),
  ).toThrow(/Měna/);
});
