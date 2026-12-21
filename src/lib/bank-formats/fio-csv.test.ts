import { describe, expect, it } from "vitest";
import { czechAccountToIban } from "@/lib/czech-payment";
import { parseCsvStatement } from "@/lib/csv-statement-parser";
import { readFioCsvPreamble } from "./fio-csv";
import { csvSource } from "./mapped-csv";
import { scopeCsv } from "./scope-csv";

// Syntetický CSV export Fio podle oficiální specifikace (Fio API Bankovnictví,
// kap. 5.3.1.4, docs/bank-formats/fio-csv.md). Čísla účtů jsou vymyšlená,
// ale projdou váženou mod-11 kontrolou.
const OWN = "2100000007/2010";
const OWN_IBAN = czechAccountToIban(OWN)!;

function fioCsv(options: { accountId?: string; iban?: string; currency?: string } = {}) {
  return new TextEncoder().encode(
    [
      `accountId;${options.accountId ?? "2100000007"}`,
      "bankId;2010",
      `currency;${options.currency ?? "CZK"}`,
      `iban;${options.iban ?? OWN_IBAN}`,
      "bic;FIOBCZPPXXX",
      "openingBalance;1000,00",
      "closingBalance;1123,45",
      "dateStart;01.12.2026",
      "dateEnd;01.12.2026",
      "idFrom;10000000001",
      "idTo;10000000002",
      "",
      "ID pohybu;Datum;Objem;Měna;Protiúčet;Název protiúčtu;Kód banky;Název banky;KS;VS;SS;Uživatelská identifikace;Zpráva pro příjemce;Typ;Provedl;Upřesnění;Komentář;BIC;ID pokynu;",
      '10000000001;01.12.2026;123,45;CZK;117840513;"Zakaznik s.r.o.";0300;"ČSOB, a.s.";0308;2026001234;;;"Faktura 2026001234";Bezhotovostní příjem;;;;;;',
      '10000000002;01.12.2026;-49,00;CZK;117840513;;0300;;;;;;;Platba převodem;;;;;20000000002;',
    ].join("\r\n"),
  );
}

describe("Fio CSV: hlavička souboru", () => {
  it("reads the declared account, currency and the line with column names", () => {
    expect(readFioCsvPreamble(new TextDecoder().decode(fioCsv()))).toEqual({
      account: OWN_IBAN,
      currency: "CZK",
      headerLine: 13,
    });
  });

  it("ignores ordinary CSV files", () => {
    expect(readFioCsvPreamble("ID transakce;Datum;Částka;Měna\n1;2026-12-01;10;CZK")).toBeNull();
  });

  it("refuses an account that fails the mod-11 check instead of guessing", () => {
    expect(() => readFioCsvPreamble(new TextDecoder().decode(fioCsv({ accountId: "2100000008", iban: "" })))).toThrow(/kontrol/i);
  });

  it("refuses a header whose IBAN and account number disagree", () => {
    const other = czechAccountToIban("2100000015/2010")!;
    expect(() => readFioCsvPreamble(new TextDecoder().decode(fioCsv({ iban: other })))).toThrow(/nesouhlas/i);
  });
});

describe("Fio CSV: import", () => {
  it("finds the column header itself and joins the counterparty account with its bank code", () => {
    const parsed = parseCsvStatement(fioCsv());
    expect(parsed.declaredAccount).toBe(OWN_IBAN);
    // Účet výpisu z hlavičky se sám nepoužije: o účtu rozhoduje volba uživatele.
    expect(parsed.accountNumber).toBeNull();
    expect(parsed.payments).toHaveLength(1);
    expect(parsed.payments[0]).toMatchObject({
      amount: 123.45,
      currency: "CZK",
      booked_on: "2026-12-01",
      variable_symbol: "2026001234",
      counterparty_account: "117840513/0300",
    });
  });

  it("maps the Fio columns automatically, including the bank code", () => {
    const source = csvSource(fioCsv(), 13);
    expect(source.map).toMatchObject({ id: 0, date: 1, amount: 2, currency: 3, account: 4, name: 5, bankCode: 6, vs: 9, note: 12 });
  });

  it("stops the import when the chosen account differs from the one the file declares", () => {
    const accounts = [
      { account: OWN, currency: "CZK", primary: true },
      { account: "2100000015/2010", currency: "CZK", primary: false },
    ];
    expect(() => scopeCsv(parseCsvStatement(fioCsv()), czechAccountToIban("2100000015/2010"), accounts)).toThrow(/jiný účet/i);
    expect(scopeCsv(parseCsvStatement(fioCsv()), OWN_IBAN, accounts).size).toBe(1);
  });
});
