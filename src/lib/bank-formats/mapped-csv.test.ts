import { describe, it, expect } from "vitest";
import { csvSource, decodeStatement, mappedCsv } from "./mapped-csv";
import { parseCsvStatement } from "../csv-statement-parser";
const encode = (s: string) => new TextEncoder().encode(s);
const header = "ID pohybu|Datum|Objem|Měna|VS|Směr|Název protiúčtu";
const line = 'TX1|1.12.2026|123,45|CZK|0012|CRDT|"A | B"';
describe("výpisy více bank", () => {
  it("čte vlastní hlavičku, oddělovač, symbol, popis a vyřadí kladný debet", () => {
    const bytes = encode(
      "Export banky\n" +
        header +
        "\n" +
        line +
        "\n" +
        line.replace("TX1", "TX2").replace("CRDT", "DBIT"),
    );
    const { map } = csvSource(bytes, 2);
    const result = parseCsvStatement(bytes, { headerLine: 2, map });
    expect(result.totals).toEqual({ accepted: 1, ignored: 1, errors: 0 });
    expect(result.payments[0]).toMatchObject({
      amount: 123.45,
      currency: "CZK",
      variable_symbol: "12",
      counterparty_name: "A | B",
    });
    expect(parseCsvStatement(bytes, { headerLine: 2, map }).fileHash).toBe(
      result.fileHash,
    );
  });
  it("rozlišuje UTF-8, Windows 1250 a UTF-16 s BOM", () => {
    expect(decodeStatement(Uint8Array.from([0x8e, 0x6c, 0x75])).text).toBe(
      "Žlu",
    );
    for (const bytes of [encode("Žlu"), Buffer.from("\uFEFFŽlu", "utf16le")])
      expect(decodeStatement(bytes).text).toBe("Žlu");
    expect(() => decodeStatement(encode("PK\u0003\u0004"))).toThrow();
  });
  it("zamítne duplicitní řádky, nejasný směr a kolize sloupců", () => {
    const bytes = encode(header + "\n" + line);
    const { map } = csvSource(bytes);
    for (const bad of [
      { ...map, direction: undefined },
      { ...map, id: map.date },
      { ...map, id: 99 },
    ])
      expect(() => mappedCsv(bytes, 1, bad)).toThrow();
    expect(() =>
      mappedCsv(encode(header + "\n" + line + "\n" + line), 1, map),
    ).toThrow(/duplicitní/);
    expect(() =>
      mappedCsv(encode(header + "\n" + line.replace("CRDT", "???")), 1, map),
    ).toThrow(/směr/);
  });
  it("načte tisíc příjmů bez ztracených řádků", () => {
    const bytes = encode(
      [
        header,
        ...Array.from({ length: 1000 }, (_, i) =>
          line.replace("TX1", "ID" + i),
        ),
      ].join("\n"),
    );
    expect(
      parseCsvStatement(bytes, { headerLine: 1, map: csvSource(bytes).map })
        .payments,
    ).toHaveLength(1000);
  });
});

import { overlapWarnings } from "./overlap";
it("porovná pohyby mezi formáty bez automatického mazání", () => {
  const first = {
    external_id: "x",
    booked_on: "2026-03-01",
    amount: 123.45,
    currency: "CZK",
    variable_symbol: "0012",
  };
  const other = { ...first, external_id: "y", variable_symbol: "12" };
  expect(overlapWarnings([first], [first]).get("x")).toContain("ID");
  expect(overlapWarnings([other], [first]).get("y")).toContain("historii");
  expect(overlapWarnings([other, first], []).size).toBe(2);
  expect(overlapWarnings([{ ...other, currency: "EUR" }], [first]).size).toBe(
    0,
  );
});
it("běžný import nesmí přehlédnout samostatný směr platby", () => {
  expect(() =>
    parseCsvStatement(
      encode("ID transakce;Datum;Částka;Měna;Směr\nT;1.3.2026;100;CZK;DBIT"),
    ),
  ).toThrow(/směr/);
});

describe("oddělené příjmy a výdaje", () => {
  const splitHeader = "ID;Datum;Kredit;Debet;Měna";
  it("rozliší oddělené částky bez ohledu na znaménko výdaje", () => {
    const bytes = encode(
      [
        splitHeader,
        "01;1.1.2026;1 250,45;;CZK",
        "02;2.1.2026;0;100;CZK",
        "03;3.1.2026;;-20;CZK",
        "04;4.1.2026;1,250.45;0,00;EUR",
      ].join("\n"),
    );
    const { map, split } = csvSource(bytes);
    expect(split).toBe(true);
    const parsed = parseCsvStatement(bytes, { headerLine: 1, map });
    expect(parsed.totals).toEqual({ accepted: 2, ignored: 2, errors: 0 });
    expect(
      parsed.payments.map((p) => [p.external_id, p.amount, p.currency]),
    ).toEqual([
      ["01", 1250.45, "CZK"],
      ["04", 1250.45, "EUR"],
    ]);
    expect(() => mappedCsv(bytes, 1, { ...map, credit: 3, debit: 2 })).toThrow(
      /směru/,
    );
    expect(() =>
      mappedCsv(bytes, 1, { id: 0, date: 1, amount: 3, currency: 4 }),
    ).toThrow(/směru/);
  });
  it.each([
    "20;10",
    ";",
    "-100;",
    "1,234;",
    ";2.500",
    "12 34;",
    "1.234,567;",
    "1..2;",
  ])("odmítne dvojznačné částky %s", (pair) => {
    const bytes = encode(splitHeader + "\nT;1.1.2026;" + pair + ";CZK");
    expect(() => mappedCsv(bytes, 1, csvSource(bytes).map)).toThrow(/Pohyb 1/);
  });
  it.each(["20;;DBIT", ";20;CRDT", "20;;-C"])(
    "hlídá nesoulad směru %s",
    (pair) => {
      const bytes = encode(
        "ID;Datum;Credit amount;Debit amount;Direction;Currency\nT;1.1.2026;" +
          pair +
          ";CZK",
      );
      expect(() => mappedCsv(bytes, 1, csvSource(bytes).map)).toThrow(/směr/);
    },
  );
});
