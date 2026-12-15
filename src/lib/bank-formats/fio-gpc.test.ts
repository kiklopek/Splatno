import { describe, expect, it } from "vitest";
import { detectStatementFormat, resolveGpcStatement } from "./detect";
import { gpcProfileFor, verifiedStatementBanks } from "./registry";

// Syntetický GPC Fio banky podle oficiální specifikace (docs/bank-formats/fio-gpc.md,
// zdroj: Fio API Bankovnictví, kap. 5.3.1.3). Čísla účtů jsou vymyšlená, ale
// projdou váženou mod-11 kontrolou. Fio zapisuje účty v prostém pořadí
// (předčíslí + číslo), ne permutovaně jako KB, a na pozicích 119–122 má kód
// měny "0203" (Kč).
const FIO_ACCOUNT = "2100000007";
const COUNTERPARTY = "0000000117840513"; // 117840513/0300

function fioHeader() {
  const line = [
    "074",
    FIO_ACCOUNT.padStart(16, "0"),
    "Synteticka s.r.o.".padEnd(20, " "),
    "011226",
    "00000000010000", "+",
    "00000000022345", "+",
    "00000000000000", "0",
    "00000000012345", "0",
    "001",
    "011226",
    " ".repeat(14),
  ].join("");
  expect(line).toHaveLength(128);
  return line;
}

function fioLine(currencyCode = "0203", transactionCode = "2") {
  const line = [
    "075",
    FIO_ACCOUNT.padStart(16, "0"),
    COUNTERPARTY,
    "0000000000042",
    "000000012345",
    transactionCode,
    "2026001234",
    // 10 znaků s vodícími nulami "00BBBBKSYM": BBBB = kód banky protiúčtu
    // (pozice 74–77), KSYM = konstantní symbol.
    "00", "0300", "0308",
    "0000000000",
    "000000",
    "Zakaznik s.r.o.".padEnd(20, " "),
    "0",
    currencyCode,
    "011226",
  ].join("");
  expect(line).toHaveLength(128);
  return line;
}

const gpc = (...lines: string[]) => new TextEncoder().encode(lines.join("\r\n"));
const fioCompany = [{ account: `${FIO_ACCOUNT}/2010`, currency: "CZK", primary: true }];

describe("Fio GPC: profil v registru", () => {
  it("is known as plain (edition) format but stays unverified until a real export confirms it", () => {
    expect(gpcProfileFor("2010")).toEqual({
      dialect: "edition",
      verified: false,
      spec: "docs/bank-formats/fio-gpc.md",
    });
    expect(verifiedStatementBanks().map((bank) => bank.code)).not.toContain("2010");
  });
});

describe("Fio GPC: čtení výpisu", () => {
  it("is detected as GPC by content", () => {
    expect(detectStatementFormat(gpc(fioHeader(), fioLine()), "vypis.gpc")).toBe("gpc");
  });

  it("reads accounts in plain order with the counterparty bank code from the constant-symbol field", () => {
    const result = resolveGpcStatement(gpc(fioHeader(), fioLine()), fioCompany);
    expect(result).toMatchObject({ bankCode: "2010", dialect: "edition", verified: false });
    expect(result.parsed.accountNumber).toBe(`${FIO_ACCOUNT}/2010`);
    expect(result.parsed.payments).toHaveLength(1);
    expect(result.parsed.payments[0]).toMatchObject({
      amount: 123.45,
      currency: "CZK",
      booked_on: "2026-12-01",
      variable_symbol: "2026001234",
      counterparty_account: "117840513/0300",
      // Neověřená banka: číslo protiúčtu se nepoužije k automatickému párování.
      counterparty_account_verified: false,
    });
  });

  it("never reads a non-CZK Fio movement as koruny: it becomes a visible error, not a payment", () => {
    const result = resolveGpcStatement(gpc(fioHeader(), fioLine("0978")), fioCompany);
    expect(result.parsed.payments).toHaveLength(0);
    expect(result.parsed.entries[0]).toMatchObject({ disposition: "error" });
    expect(result.parsed.entries[0].reason).toMatch(/měn/i);
  });

  it("keeps ignoring outgoing Fio payments", () => {
    const result = resolveGpcStatement(gpc(fioHeader(), fioLine("0203", "1")), fioCompany);
    expect(result.parsed.payments).toHaveLength(0);
    expect(result.parsed.entries[0]).toMatchObject({ disposition: "ignored" });
  });
});
