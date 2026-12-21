import { describe, expect, it } from "vitest";
import { parsePohodaExport, reconcilePohoda } from "./pohoda-reconciliation";
import type { PohodaResponse } from "./pohoda-response";

// Syntetické dávky, žádná reálná data.
const utf8 = (xml: string) => new TextEncoder().encode(xml);

function cp1250(xml: string) {
  const encoder = new Map<string, number>();
  const decoder = new TextDecoder("windows-1250");
  for (let byte = 0; byte < 256; byte += 1) {
    const char = decoder.decode(new Uint8Array([byte]));
    if (char !== "�" && !encoder.has(char)) encoder.set(char, byte);
  }
  return new Uint8Array(
    [...xml].map((char) => {
      const byte = encoder.get(char);
      if (byte === undefined) throw Error(`Znak ${char} není ve Windows-1250.`);
      return byte;
    }),
  );
}

const NS =
  'xmlns:dat="http://www.stormware.cz/schema/version_2/data.xsd"' +
  ' xmlns:inv="http://www.stormware.cz/schema/version_2/invoice.xsd"' +
  ' xmlns:typ="http://www.stormware.cz/schema/version_2/type.xsd"';

const pack = (body: string, id = "davka-1", encoding = "utf-8") =>
  `<?xml version="1.0" encoding="${encoding}"?>\n` +
  `<dat:dataPack id="${id}" version="2.0" ${NS}>${body}</dat:dataPack>`;

const item = (id: string, number: string) =>
  `<dat:dataPackItem id="${id}" version="2.0"><inv:invoice version="2.0"><inv:invoiceHeader>` +
  `<inv:number><typ:numberRequested>${number}</typ:numberRequested></inv:number>` +
  `</inv:invoiceHeader></inv:invoice></dat:dataPackItem>`;

const response = (items: PohodaResponse["items"], id = "davka-1") =>
  ({ id, state: "warning", items }) satisfies PohodaResponse;

describe("parsePohodaExport", () => {
  it("čte id dávky a čísla faktur z přímé cesty", () => {
    const bytes = utf8(pack(item("fa1", "2026001") + item("fa2", "2026002")));
    expect(parsePohodaExport(bytes)).toEqual({
      id: "davka-1",
      items: [
        { id: "fa1", number: "2026001" },
        { id: "fa2", number: "2026002" },
      ],
    });
  });

  it("čte Windows-1250 i diakritiku", () => {
    const parsed = parsePohodaExport(
      cp1250(pack(item("fa1", "FČ-2026"), "dávka", "Windows-1250")),
    );
    expect(parsed).toEqual({ id: "dávka", items: [{ id: "fa1", number: "FČ-2026" }] });
  });

  it("odmítne bajty, které neodpovídají deklarovanému kódování", () => {
    const xml = pack(item("fa1", "2026001"), "davka-1", "utf-8");
    expect(() => parsePohodaExport(cp1250(xml.replace("2026001", "Fáze")))).toThrow(
      /deklarovaném kódování/,
    );
  });

  it("odmítne DTD, cizí kořen a prázdný vstup", () => {
    expect(() =>
      parsePohodaExport(utf8('<?xml version="1.0"?><!DOCTYPE dat:dataPack><dat:dataPack/>')),
    ).toThrow(/DTD/);
    expect(() => parsePohodaExport(utf8('<?xml version="1.0"?><dataPack id="x"/>'))).toThrow(
      /není export POHODA/,
    );
    expect(() => parsePohodaExport(new Uint8Array())).toThrow(/1 B až 5 MB/);
  });

  it("odmítne dávku bez id a položku bez id", () => {
    expect(() => parsePohodaExport(utf8(pack("", "")))).toThrow(/identifikátor dávky/);
    expect(() =>
      parsePohodaExport(utf8(pack('<dat:dataPackItem version="2.0"/>'))),
    ).toThrow(/nemá id/);
  });

  it("odmítne duplicitní id i duplicitní číslo faktury", () => {
    expect(() =>
      parsePohodaExport(utf8(pack(item("fa1", "2026001") + item("fa1", "2026002")))),
    ).toThrow(/id fa1 vícekrát/);
    expect(() =>
      parsePohodaExport(utf8(pack(item("fa1", "2026001") + item("fa2", "2026001")))),
    ).toThrow(/2026001 vícekrát/);
  });

  it("odmítne doklad bez čísla faktury i s více čísly", () => {
    const empty =
      '<dat:dataPackItem id="fa1"><inv:invoice><inv:invoiceHeader>' +
      "<inv:number><typ:numberRequested>  </typ:numberRequested></inv:number>" +
      "</inv:invoiceHeader></inv:invoice></dat:dataPackItem>";
    expect(() => parsePohodaExport(utf8(pack(empty)))).toThrow(/nemá v exportu POHODA číslo/);
    const twice =
      '<dat:dataPackItem id="fa1"><inv:invoice><inv:invoiceHeader>' +
      "<inv:number><typ:numberRequested>A</typ:numberRequested>" +
      "<typ:numberRequested>B</typ:numberRequested></inv:number>" +
      "</inv:invoiceHeader></inv:invoice></dat:dataPackItem>";
    expect(() => parsePohodaExport(utf8(pack(twice)))).toThrow(/více čísel faktury/);
  });

  it("nečte číslo mimo přímou cestu hlavičky", () => {
    const nested =
      '<dat:dataPackItem id="fa1"><inv:invoice><inv:invoiceHeader>' +
      "<inv:number><typ:numberRequested>2026001</typ:numberRequested></inv:number>" +
      "</inv:invoiceHeader><inv:invoiceDetail><inv:invoiceItem>" +
      "<inv:number><typ:numberRequested>JINE</typ:numberRequested></inv:number>" +
      "</inv:invoiceItem></inv:invoiceDetail></inv:invoice></dat:dataPackItem>";
    expect(parsePohodaExport(utf8(pack(nested))).items).toEqual([
      { id: "fa1", number: "2026001" },
    ]);
  });
});

describe("reconcilePohoda", () => {
  const exported = parsePohodaExport(
    utf8(pack(item("fa1", "2026001") + item("fa2", "2026002") + item("fa3", "2026003"))),
  );

  it("vyhodí chybu, když odpověď patří k jiné dávce", () => {
    expect(() => reconcilePohoda(exported, response([], "davka-2"))).toThrow(/jiné dávce/);
  });

  it("drží doklady bez výsledku jako missing", () => {
    const result = reconcilePohoda(
      exported,
      response([
        { id: "fa1", state: "ok", note: "Zaúčtováno" },
        { id: "fa3", state: "error", note: "Chybí odběratel" },
      ]),
    );
    expect(result).toEqual({
      items: [
        { id: "fa1", number: "2026001", state: "ok", note: "Zaúčtováno" },
        { id: "fa2", number: "2026002", state: "missing", note: "" },
        { id: "fa3", number: "2026003", state: "error", note: "Chybí odběratel" },
      ],
      unexpectedIds: [],
    });
  });

  it("páruje starší exporty podle čísla faktury", () => {
    const result = reconcilePohoda(
      exported,
      response([{ id: "2026002", state: "warning", note: "Duplicita" }]),
    );
    expect(result.items.map((i) => i.state)).toEqual(["missing", "warning", "missing"]);
    expect(result.unexpectedIds).toEqual([]);
  });

  it("vrátí id, která v exportu nejsou", () => {
    const result = reconcilePohoda(
      exported,
      response([
        { id: "fa1", state: "ok", note: "" },
        { id: "fa9", state: "ok", note: "Cizí doklad" },
      ]),
    );
    expect(result.unexpectedIds).toEqual(["fa9"]);
  });

  it("nepáruje číslo, které koliduje s id jiného dokladu", () => {
    const collision = parsePohodaExport(
      utf8(pack(item("fa1", "fa2") + item("fa2", "2026002"))),
    );
    const result = reconcilePohoda(
      collision,
      response([{ id: "fa2", state: "ok", note: "" }]),
    );
    expect(result.items).toEqual([
      { id: "fa1", number: "fa2", state: "missing", note: "" },
      { id: "fa2", number: "2026002", state: "ok", note: "" },
    ]);
    expect(result.unexpectedIds).toEqual([]);
  });

  it("zvládne prázdnou odpověď i prázdný export", () => {
    expect(reconcilePohoda(exported, response([])).items.every((i) => i.state === "missing"))
      .toBe(true);
    const empty = parsePohodaExport(utf8(pack("")));
    expect(reconcilePohoda(empty, response([{ id: "fa1", state: "ok", note: "" }]))).toEqual({
      items: [],
      unexpectedIds: ["fa1"],
    });
  });
});
