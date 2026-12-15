import { describe, it, expect } from "vitest";
import { csvSource, mappedCsv } from "./mapped-csv";
import { parseCsvStatement } from "../csv-statement-parser";

// Regresní testy proti chybnému importu českých CSV: měna, debet,
// nejednoznačné částky a identita pohybu. Žádný řádek nesmí tiše změnit
// peněžní význam — buď se přečte jednoznačně, nebo skončí chybou.

const utf8 = (s: string) => new TextEncoder().encode(s);
const cp1250Map: Record<string, number> = {
  Č: 0xc8, č: 0xe8, á: 0xe1, ě: 0xec, í: 0xed, ř: 0xf8, ž: 0x9e, Ž: 0x8e,
};
const cp1250 = (s: string) =>
  Uint8Array.from([...s].map((ch) => cp1250Map[ch] ?? ch.charCodeAt(0)));

const header = "ID pohybu;Datum;Částka;Měna;VS";
const parse = (bytes: Uint8Array) =>
  parseCsvStatement(bytes, { headerLine: 1, map: csvSource(bytes).map });
const one = (amount: string, currency = "CZK", id = "T1") =>
  parse(utf8(`${header}\n${id};1.12.2026;"${amount}";${currency};123`));

describe("CSV – měna", () => {
  it("„Kč“ není tiše přepsáno na CZK, řádek je chyba", () => {
    const r = one("100,00", "Kč");
    expect(r.payments).toHaveLength(0);
    expect(r.totals.errors).toBe(1);
  });
  it("malá písmena se normalizují, ne zahodí", () => {
    expect(one("100,00", "eur").payments[0].currency).toBe("EUR");
  });
  it("prázdná měna je chyba, ne výchozí CZK", () => {
    expect(one("100,00", "").totals).toEqual({ accepted: 0, ignored: 0, errors: 1 });
  });
  it("stejný soubor v UTF-8 (s BOM) a CP1250 dá shodné pohyby i otisky", () => {
    const text = `${header}\nT1;1.12.2026;"1 500,00";CZK;123`;
    const a = parse(utf8("﻿" + text));
    const b = parse(cp1250(text));
    expect(a.payments).toEqual(b.payments);
    expect(a.entries.map((e) => e.fingerprint)).toEqual(
      b.entries.map((e) => e.fingerprint),
    );
    expect(a.payments[0]).toMatchObject({ amount: 1500, currency: "CZK" });
  });
});

describe("CSV – debet", () => {
  const dir = (amount: string, d: string) =>
    utf8(`ID pohybu;Datum;Částka;Měna;Směr\nT1;1.12.2026;${amount};CZK;${d}`);
  const withDir = (bytes: Uint8Array) =>
    parseCsvStatement(bytes, { headerLine: 1, map: csvSource(bytes).map });

  it.each(["DBIT", "D", "Debet", "odchozí", "výdej"])(
    "kladná částka se směrem %s se nepřijme jako příjem",
    (d) => {
      const r = withDir(dir("100", d));
      expect(r.payments).toHaveLength(0);
      expect(r.totals.ignored).toBe(1);
    },
  );
  it("záporná částka s debetem se nepřevrátí na příjem", () => {
    expect(withDir(dir("-100", "D")).payments).toHaveLength(0);
  });
  it("záporná částka s kreditem je rozpor, ne příjem", () => {
    expect(() => withDir(dir("-100", "CRDT"))).toThrow(/směr/);
  });
  it("bez sloupce směru je záporná částka debet", () => {
    expect(one("-1 500,00").totals).toEqual({ accepted: 0, ignored: 1, errors: 0 });
  });
});

describe("CSV – nejednoznačné částky", () => {
  it.each(["1.500", "1,500", "1.500,5.0"])("„%s“ je chyba, ne odhad", (a) => {
    const r = one(a);
    expect(r.payments).toHaveLength(0);
    expect(r.totals.errors).toBe(1);
  });
  it.each([
    ["1 500,00", 1500],
    ["1 500,00", 1500],
    ["1 500,00", 1500],
    ["1.500,50", 1500.5],
    ["1,500.50", 1500.5],
    ["1.500.000", 1500000],
    ["12,5", 12.5],
    ["+100", 100],
  ])("„%s“ = %d", (a, expected) => {
    expect(one(a).payments[0].amount).toBe(expected);
  });
  it("nulová částka se nepřijme", () => {
    expect(one("0,00").totals.ignored).toBe(1);
  });
  it.each(["100 Kč", "(100)", "100-", "1e3"])(
    "mapovaný import odmítne „%s“ celý soubor",
    (a) => {
      const bytes = utf8(`${header}\nT1;1.12.2026;${a};CZK;123`);
      expect(() => mappedCsv(bytes, 1, csvSource(bytes).map)).toThrow(/částka/);
    },
  );
});

describe("CSV – identita pohybu", () => {
  const rows = (...lines: string[]) => utf8([header, ...lines].join("\n"));

  it("stejné ID dvakrát zastaví import", () => {
    const b = rows("T1;1.12.2026;100;CZK;1", "T1;2.12.2026;200;CZK;2");
    expect(() => parse(b)).toThrow(/duplicitní/);
  });
  it("ID lišící se jen mezerami je duplicita", () => {
    const b = rows("T1;1.12.2026;100;CZK;1", " T1 ;1.12.2026;100;CZK;1");
    expect(() => parse(b)).toThrow(/duplicitní/);
  });
  it("chybějící ID zastaví import", () => {
    expect(() => parse(rows(";1.12.2026;100;CZK;1"))).toThrow(/ID/);
  });
  it("dvě platby se stejnou částkou a VS, ale různým ID jsou dvě", () => {
    const r = parse(rows("T1;1.12.2026;100;CZK;1", "T2;1.12.2026;100;CZK;1"));
    expect(r.payments).toHaveLength(2);
    expect(new Set(r.entries.map((e) => e.fingerprint)).size).toBe(2);
  });
  it("otisk závisí na ID, ne na pořadí řádků", () => {
    const a = parse(rows("T1;1.12.2026;100;CZK;1", "T2;1.12.2026;200;CZK;2"));
    const b = parse(rows("T2;1.12.2026;200;CZK;2", "T1;1.12.2026;100;CZK;1"));
    expect(new Set(a.entries.map((e) => e.fingerprint))).toEqual(
      new Set(b.entries.map((e) => e.fingerprint)),
    );
  });
});
