import { describe, expect, it } from "vitest";
import { parseCamtStatement } from "./camt-statement-parser";

// Fio ČBA XML (camt.053.001.02). Fio od 6. 4. 2020 odděluje symboly dvojtečkou
// "VS:1234567890SS:1234567890KS:1234" místo "/VS/…/SS/…/KS/…"
// (Fio API Bankovnictví, kap. 5.3.1.9, docs/bank-formats/fio-camt.md).
// Syntetická data, účty projdou mod-11 kontrolou.
const ACCOUNT = "CZ3420100000002100000007"; // 2100000007/2010
const tx = (endToEnd: string, ref = "") =>
  `<TxDtls><Refs><AcctSvcrRef>fio-1</AcctSvcrRef><EndToEndId>${endToEnd}</EndToEndId></Refs><AmtDtls><TxAmt><Amt Ccy="CZK">123.45</Amt></TxAmt></AmtDtls><RltdPties><Dbtr><Nm>Zakaznik s.r.o.</Nm></Dbtr></RltdPties>${ref ? `<RmtInf><Strd><CdtrRefInf><Ref>${ref}</Ref></CdtrRefInf></Strd></RmtInf>` : ""}</TxDtls>`;
const xml = (details: string) =>
  `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Id>fio-test</Id><Acct><Id><IBAN>${ACCOUNT}</IBAN></Id><Ccy>CZK</Ccy></Acct><Ntry><Amt Ccy="CZK">123.45</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-12-01</Dt></BookgDt><NtryDtls>${details}</NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
const vs = (details: string) =>
  parseCamtStatement(new TextEncoder().encode(xml(details))).payments[0].variable_symbol;

describe("Fio ČBA XML: variabilní symbol", () => {
  it("reads the colon-separated symbols Fio uses since April 2020", () => {
    expect(vs(tx("VS:2026001234SS:0000000001KS:0308"))).toBe("2026001234");
    expect(vs(tx("VS:0002026001"))).toBe("2026001");
  });

  it("still reads the older slash form and the plain VS form", () => {
    expect(vs(tx("/VS/2026001234/SS/1/KS/0308"))).toBe("2026001234");
    expect(vs(tx("VS1001"))).toBe("1001");
  });

  it("reads the symbols from the structured creditor reference too", () => {
    expect(vs(tx("NOTPROVIDED", "VS:2026001234KS:0308"))).toBe("2026001234");
  });

  it("does not choose between two different symbols: the payment gets no VS and goes to review", () => {
    expect(vs(tx("VS:2026001234", "VS:2026009999"))).toBe("");
  });

  it("does not take digits from free text that only looks like a symbol", () => {
    expect(vs(tx("VS:12345678901"))).toBe("");
    expect(vs(tx("VS:12a4"))).toBe("");
  });
});
