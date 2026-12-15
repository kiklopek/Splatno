import { describe, expect, it } from "vitest";
import {
  parsePohodaResponse,
  POHODA_RESPONSE_NAMESPACE,
} from "./pohoda-response";

// Syntetické odpovědi, žádná reálná data.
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

const pack = (attributes: string, body = "") =>
  `<?xml version="1.0" encoding="utf-8"?>\n<rsp:responsePack xmlns:rsp="${POHODA_RESPONSE_NAMESPACE}" ${attributes}>${body}</rsp:responsePack>`;

describe("parsePohodaResponse", () => {
  it("čte hlavičku a přímé položky", () => {
    const xml = pack(
      'version="2.0" id="davka-1" state="warning"',
      `
      <rsp:responsePackItem id="2026001" state="ok" note="Zaúčtováno"/>
      <rsp:responsePackItem id="2026002" state="warning"><rsp:note>Duplicitní doklad</rsp:note></rsp:responsePackItem>
      <rsp:responsePackItem id="2026003"><rsp:state>error</rsp:state><rsp:note>Chybí odběratel</rsp:note></rsp:responsePackItem>`,
    );
    expect(parsePohodaResponse(utf8(xml))).toEqual({
      id: "davka-1",
      state: "warning",
      items: [
        { id: "2026001", state: "ok", note: "Zaúčtováno" },
        { id: "2026002", state: "warning", note: "Duplicitní doklad" },
        { id: "2026003", state: "error", note: "Chybí odběratel" },
      ],
    });
  });

  it("čte stav hlavičky i z přímého elementu", () => {
    const xml = pack('version="2.0" id="d"', "<rsp:state>ok</rsp:state>");
    expect(parsePohodaResponse(utf8(xml))).toEqual({
      id: "d",
      state: "ok",
      items: [],
    });
  });

  it("čte Windows-1250", () => {
    const xml = `<?xml version="1.0" encoding="Windows-1250"?><rsp:responsePack xmlns:rsp="${POHODA_RESPONSE_NAMESPACE}" version="2.0" id="dávka" state="ok"><rsp:responsePackItem id="2026001" state="error" note="Doklad už v účetnictví je"/></rsp:responsePack>`;
    expect(parsePohodaResponse(cp1250(xml))).toEqual({
      id: "dávka",
      state: "ok",
      items: [
        { id: "2026001", state: "error", note: "Doklad už v účetnictví je" },
      ],
    });
  });

  it("nebere vnořené položky ani vnořené stavy za vlastní výsledek", () => {
    const xml = pack(
      'version="2.0" id="d" state="ok"',
      `
      <rsp:responsePackItem id="2026001" state="error">
        <lst:listInvoice xmlns:lst="http://www.stormware.cz/schema/version_2/list_invoice.xsd">
          <rsp:responsePackItem id="2026001" state="ok"/>
          <rsp:state>ok</rsp:state>
        </lst:listInvoice>
      </rsp:responsePackItem>`,
    );
    expect(parsePohodaResponse(utf8(xml)).items).toEqual([
      { id: "2026001", state: "error", note: "" },
    ]);
  });

  it("odmítne chybějící stav položky i hlavičky", () => {
    expect(() =>
      parsePohodaResponse(
        utf8(
          pack(
            'version="2.0" id="d" state="ok"',
            '<rsp:responsePackItem id="2026001"/>',
          ),
        ),
      ),
    ).toThrow(/neobsahuje stav/);
    expect(() =>
      parsePohodaResponse(utf8(pack('version="2.0" id="d"'))),
    ).toThrow(/Hlavička odpovědi.*neobsahuje stav/);
  });

  it("odmítne prázdný stav v elementu", () => {
    expect(() =>
      parsePohodaResponse(
        utf8(
          pack(
            'version="2.0" id="d" state="ok"',
            '<rsp:responsePackItem id="2026001"><rsp:state></rsp:state></rsp:responsePackItem>',
          ),
        ),
      ),
    ).toThrow(/neznámý stav/);
  });

  it("odmítne neznámý stav", () => {
    expect(() =>
      parsePohodaResponse(utf8(pack('version="2.0" id="d" state="hotovo"'))),
    ).toThrow(/neznámý stav "hotovo"/);
  });

  it("odmítne rozpor atributu a elementu", () => {
    expect(() =>
      parsePohodaResponse(
        utf8(
          pack(
            'version="2.0" id="d" state="ok"',
            '<rsp:responsePackItem id="2026001" state="ok"><rsp:state>error</rsp:state></rsp:responsePackItem>',
          ),
        ),
      ),
    ).toThrow(/si odporují/);
    expect(() =>
      parsePohodaResponse(
        utf8(
          pack(
            'version="2.0" id="d" state="ok"',
            '<rsp:responsePackItem id="2026001" state="ok" note="A"><rsp:note>B</rsp:note></rsp:responsePackItem>',
          ),
        ),
      ),
    ).toThrow(/note.*si odporují/);
  });

  it("odmítne duplicitní a chybějící id položky", () => {
    expect(() =>
      parsePohodaResponse(
        utf8(
          pack(
            'version="2.0" id="d" state="ok"',
            '<rsp:responsePackItem id="2026001" state="ok"/><rsp:responsePackItem id="2026001" state="error"/>',
          ),
        ),
      ),
    ).toThrow(/2026001 vícekrát/);
    expect(() =>
      parsePohodaResponse(
        utf8(
          pack(
            'version="2.0" id="d" state="ok"',
            '<rsp:responsePackItem state="ok"/>',
          ),
        ),
      ),
    ).toThrow(/nemá id/);
  });

  it("odmítne cizí jmenný prostor i jinou verzi", () => {
    const other = `<rsp:responsePack xmlns:rsp="http://www.stormware.cz/schema/version_1/response.xsd" version="2.0" state="ok"/>`;
    expect(() => parsePohodaResponse(utf8(other))).toThrow(
      /není odpověď POHODA/,
    );
    expect(() =>
      parsePohodaResponse(utf8(pack('version="1.0" id="d" state="ok"'))),
    ).toThrow(/Nepodporovaná verze/);
    expect(() => parsePohodaResponse(utf8(pack('id="d" state="ok"')))).toThrow(
      /Nepodporovaná verze.*chybí/,
    );
  });

  it("odmítne DTD, prázdný i přerostlý soubor", () => {
    const dtd = `<!DOCTYPE responsePack [<!ENTITY x "y">]>${pack('version="2.0" id="d" state="ok"')}`;
    expect(() => parsePohodaResponse(utf8(dtd))).toThrow(/DTD/);
    expect(() => parsePohodaResponse(new Uint8Array())).toThrow(/1 B až 5 MB/);
    expect(() =>
      parsePohodaResponse(new Uint8Array(5 * 1024 * 1024 + 1)),
    ).toThrow(/1 B až 5 MB/);
  });

  it("odmítne příliš zanořenou odpověď", () => {
    const deep = "<rsp:x>".repeat(70) + "</rsp:x>".repeat(70);
    expect(() =>
      parsePohodaResponse(utf8(pack('version="2.0" id="d" state="ok"', deep))),
    ).toThrow(/zanořená/);
  });

  it("odmítne nevalidní XML a špatné kódování", () => {
    expect(() =>
      parsePohodaResponse(
        utf8(pack('version="2.0" id="d" state="ok"') + "<rsp:other/>"),
      ),
    ).toThrow();
    expect(() =>
      parsePohodaResponse(
        new Uint8Array([
          0x3c, 0x3f, 0x78, 0x6d, 0x6c, 0x20, 0x65, 0x6e, 0x63, 0x6f, 0x64,
          0x69, 0x6e, 0x67, 0x3d, 0x22, 0x75, 0x74, 0x66, 0x2d, 0x38, 0x22,
          0x3f, 0x3e, 0xff, 0xfe,
        ]),
      ),
    ).toThrow(/kódování/);
    expect(() =>
      parsePohodaResponse(
        utf8('<?xml version="1.0" encoding="iso-8859-2"?><rsp:responsePack/>'),
      ),
    ).toThrow(/Nepodporované kódování/);
  });
});

it("keeps the batch error note even when POHODA returns no item results", () => {
  const xml = pack(
    'version="2.0" id="d" state="error" note="Účetnictví je uzamčeno."',
  );
  expect(parsePohodaResponse(utf8(xml))).toMatchObject({
    note: "Účetnictví je uzamčeno.",
    state: "error",
    items: [],
  });
});

it("rejects repeated item state elements instead of taking the last one", () => {
  const xml = pack(
    'version="2.0" id="d" state="ok"',
    '<rsp:responsePackItem id="fa1"><rsp:state>error</rsp:state><rsp:state>ok</rsp:state></rsp:responsePackItem>',
  );
  expect(() => parsePohodaResponse(utf8(xml))).toThrow(/Více stavů/);
});
