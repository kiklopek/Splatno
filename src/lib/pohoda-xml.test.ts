import { describe, expect, it } from "vitest";
import type { IssuedInvoiceDocument } from "./invoice-creation";
import { pohodaInvoicesXml } from "./pohoda-xml";

// Syntetické faktury, žádná reálná data.
const ICO = "27082440";
function doc(overrides: Partial<IssuedInvoiceDocument> = {}): IssuedInvoiceDocument {
  return {
    version: 1,
    request_id: "00000000-0000-4000-8000-000000000001",
    request_hash: "x",
    supplier: { name: "Dodavatel s.r.o.", ico: ICO, dic: "CZ27082440", address: "Brno", email: "a@example.invalid", vat_payer: true },
    customer: { name: "Odběratel & syn s.r.o.", ico: "25596641", dic: "CZ25596641", address: "Praha", email: "b@example.invalid" },
    customer_id: "00000000-0000-4000-8000-000000000002",
    invoice_number: "2026001",
    variable_symbol: "2026001",
    issue_date: "2026-12-01",
    tax_date: "2026-12-01",
    due_date: "2026-12-15",
    currency: "CZK",
    payment_method: "bank",
    payment_account: "2100000007/2010",
    totals: {
      lines: [],
      net: 1100,
      tax: 225,
      gross: 1325,
      discounts: 0,
      breakdown: [
        { rate: 21, net: 1000, tax: 210, gross: 1210 },
        { rate: 12, net: 100, tax: 12, gross: 112 },
        { rate: null, net: 3, tax: 0, gross: 3 },
      ],
    },
    public_note: "Děkujeme za objednávku 😊",
    internal_note: "neexportovat",
    attachment: null,
    ...overrides,
  };
}
const text = (bytes: Uint8Array) => new TextDecoder("windows-1250").decode(bytes);

describe("export vydaných faktur do POHODY", () => {
  it("writes the VAT summary into the high, low and zero rate fields", () => {
    const result = pohodaInvoicesXml(ICO, [doc({ totals: { ...doc().totals, gross: 1325 } })], "fa-2026-12");
    expect(result.skipped).toEqual([]);
    expect(result.exported).toEqual(["2026001"]);
    const xml = text(result.xml);
    expect(xml).toContain("<typ:priceHigh>1000.00</typ:priceHigh><typ:priceHighVAT>210.00</typ:priceHighVAT><typ:priceHighSum>1210.00</typ:priceHighSum>");
    expect(xml).toContain("<typ:priceLow>100.00</typ:priceLow><typ:priceLowVAT>12.00</typ:priceLowVAT><typ:priceLowSum>112.00</typ:priceLowSum>");
    expect(xml).toContain("<typ:priceNone>3.00</typ:priceNone>");
    expect(xml).toContain('ico="27082440"');
    expect(xml).toContain("<typ:numberRequested>2026001</typ:numberRequested>");
    expect(xml).toContain("<typ:accountNo>2100000007</typ:accountNo><typ:bankCode>2010</typ:bankCode>");
  });

  it("is Windows-1250 with escaped markup, keeps characters outside it as entities and never exports the internal note", () => {
    const result = pohodaInvoicesXml(ICO, [doc()], "fa-2026-12");
    expect(result.xml.includes(0xec)).toBe(true); // "ě" v cp1250
    const xml = text(result.xml);
    expect(xml.startsWith('<?xml version="1.0" encoding="Windows-1250"?>')).toBe(true);
    expect(xml).toContain("Odběratel &amp; syn s.r.o.");
    expect(xml).toContain("&#128522;");
    expect(xml).not.toContain("neexportovat");
  });

  it("skips what it cannot convert unambiguously, with a reason, instead of guessing", () => {
    const result = pohodaInvoicesXml(ICO, [
      doc({ invoice_number: "EUR1", currency: "EUR" }),
      doc({ invoice_number: "R15", totals: { ...doc().totals, breakdown: [{ rate: 15, net: 1000, tax: 150, gross: 1150 }], gross: 1150 } }),
      doc({ invoice_number: "SUM", totals: { ...doc().totals, gross: 9999 } }),
      doc({ invoice_number: "ICO", supplier: { ...doc().supplier, ico: "25596641" } }),
      doc({ invoice_number: "NP", supplier: { ...doc().supplier, vat_payer: false } }),
      doc(),
      doc(),
    ], "fa-2026-12");
    expect(result.exported).toEqual(["2026001"]);
    expect(result.skipped.map((s) => s.invoice_number)).toEqual(["EUR1", "R15", "SUM", "ICO", "NP", "2026001"]);
    expect(result.skipped.every((s) => s.reason.length > 10)).toBe(true);
  });

  it("exports a non-VAT payer's invoice as not included in VAT", () => {
    const result = pohodaInvoicesXml(ICO, [doc({
      supplier: { ...doc().supplier, vat_payer: false, dic: "" },
      totals: { lines: [], net: 500, tax: 0, gross: 500, discounts: 0, breakdown: [{ rate: null, net: 500, tax: 0, gross: 500 }] },
    })], "fa-2026-12");
    const xml = text(result.xml);
    expect(xml).toContain("<typ:classificationVATType>nonSubsume</typ:classificationVATType>");
    expect(xml).toContain("<typ:priceNone>500.00</typ:priceNone>");
  });

  it("refuses to build a pack without the company's IČO", () => {
    expect(() => pohodaInvoicesXml("", [doc()], "x")).toThrow(/IČO/);
  });
});
