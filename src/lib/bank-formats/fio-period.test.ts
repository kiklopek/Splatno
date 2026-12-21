import { describe, expect, it } from "vitest";
import { czechAccountToIban } from "@/lib/czech-payment";
import { validateFioPeriod } from "./fio-period";

// Syntetický Fio CSV podle oficiální specifikace (docs/bank-formats/fio-csv.md).
// Čísla účtů jsou vymyšlená, ale projdou váženou mod-11 kontrolou.
const OWN = "2100000007/2010";
const OWN_IBAN = czechAccountToIban(OWN)!;
const PERIOD = { account: OWN_IBAN, currency: "CZK", from: "2026-12-01", to: "2026-12-31" };
const HEADER =
  "ID pohybu;Datum;Objem;Měna;Protiúčet;Název protiúčtu;Kód banky;Název banky;KS;VS;SS;Uživatelská identifikace;Zpráva pro příjemce;Typ;Provedl;Upřesnění;Komentář;BIC;ID pokynu;";

function movement(id: string, date: string, amount = "123,45", currency = "CZK") {
  return `${id};${date};${amount};${currency};117840513;"Zakaznik s.r.o.";0300;"ČSOB, a.s.";0308;2026001234;;;"Faktura 2026001234";Bezhotovostní příjem;;;;;;`;
}

function fioCsv(options: { preamble?: string[]; rows?: string[] } = {}) {
  return new TextEncoder().encode(
    [
      "accountId;2100000007",
      "bankId;2010",
      "currency;CZK",
      `iban;${OWN_IBAN}`,
      "bic;FIOBCZPPXXX",
      "openingBalance;1000,00",
      "closingBalance;1123,45",
      "dateStart;01.12.2026",
      "dateEnd;31.12.2026",
      ...(options.preamble ?? []),
      "",
      HEADER,
      ...(options.rows ?? [movement("10000000001", "01.12.2026")]),
    ].join("\r\n"),
  );
}

describe("validateFioPeriod", () => {
  it("accepts a statement for exactly the requested account, currency and period", () => {
    expect(() => validateFioPeriod(fioCsv(), PERIOD)).not.toThrow();
  });

  it("accepts movements on both boundary days of the period", () => {
    const rows = [movement("1", "01.12.2026"), movement("2", "31.12.2026")];
    expect(() => validateFioPeriod(fioCsv({ rows }), PERIOD)).not.toThrow();
  });

  it("rejects a period the header only partly covers", () => {
    const shorter = { ...PERIOD, to: "2026-12-30" };
    expect(() => validateFioPeriod(fioCsv(), shorter)).toThrow(/neodpovídá/i);
  });

  it("rejects a header date that is not a real day", () => {
    const bytes = fioCsv();
    const broken = new TextEncoder().encode(
      new TextDecoder().decode(bytes).replace("dateStart;01.12.2026", "dateStart;32.12.2026"),
    );
    expect(() => validateFioPeriod(broken, PERIOD)).toThrow(/neodpovídá/i);
  });

  it("rejects another account or another currency", () => {
    expect(() =>
      validateFioPeriod(fioCsv(), { ...PERIOD, account: czechAccountToIban("2100000015/2010")! }),
    ).toThrow(/neodpovídá/i);
    expect(() => validateFioPeriod(fioCsv(), { ...PERIOD, currency: "EUR" })).toThrow(/neodpovídá/i);
  });

  it("rejects a duplicated identity, currency or period key instead of picking one", () => {
    for (const duplicate of ["bankId;2010", "accountId;2100000015", "currency;EUR", "dateStart;02.12.2026", "dateEnd;30.12.2026", `iban;${czechAccountToIban("2100000015/2010")}`])
      expect(() => validateFioPeriod(fioCsv({ preamble: [duplicate] }), PERIOD)).toThrow(/neodpovídá/i);
  });

  it("rejects an incoming payment booked outside the period", () => {
    const rows = [movement("1", "01.12.2026"), movement("2", "01.01.2027")];
    expect(() => validateFioPeriod(fioCsv({ rows }), PERIOD)).toThrow(/neodpovídá/i);
  });

  it("rejects a file with an unreadable movement", () => {
    const rows = [movement("1", "01.12.2026"), movement("2", "01.12.2026", "123,45", "")];
    expect(() => validateFioPeriod(fioCsv({ rows }), PERIOD)).toThrow(/neodpovídá/i);
  });

  it("rejects anything that is not a Fio CSV statement", () => {
    const plain = new TextEncoder().encode("ID transakce;Datum;Částka;Měna\n1;2026-12-01;10;CZK");
    expect(() => validateFioPeriod(plain, PERIOD)).toThrow(/neodpovídá/i);
    expect(() => validateFioPeriod(new Uint8Array(), PERIOD)).toThrow(/neodpovídá/i);
  });

  it("rejects a nonsensical requested period or account", () => {
    expect(() => validateFioPeriod(fioCsv(), { ...PERIOD, from: "2026-12-31", to: "2026-12-01" })).toThrow(/neodpovídá/i);
    expect(() => validateFioPeriod(fioCsv(), { ...PERIOD, from: "1.12.2026" })).toThrow(/neodpovídá/i);
    expect(() => validateFioPeriod(fioCsv(), { ...PERIOD, account: "2100000008/2010" })).toThrow(/neodpovídá/i);
  });

  it("never leaks the file's own account, dates or amounts in the error", () => {
    let message = "";
    try {
      validateFioPeriod(fioCsv(), { ...PERIOD, to: "2026-12-30" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/neodpovídá/i);
    expect(message).not.toMatch(/2100000007|2026-12|01\.12\.2026|123,45|117840513/);
  });
});

it("rejects a row in another currency even when the header matches",()=>{
 const bytes=fioCsv({rows:[movement("10000000001","01.12.2026","12,00","EUR")]});
 expect(()=>validateFioPeriod(bytes,PERIOD)).toThrow();
});
