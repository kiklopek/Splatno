import { describe, expect, it, vi } from "vitest";
import { fixture, supplier } from "@/test/invoice-creation-fixtures";
import {
  creationDocument,
  creationInput,
  deductionRows,
  documentKicker,
  documentName,
  draftFromDocument,
  emptyCreation,
  parseCreationDraft,
  suggestedSymbol,
  type AppliedDeposit,
} from "./invoice-creation";
import { depositError } from "./invoice-deposits";
vi.mock("server-only", () => ({}));

const customer = "850e8400-e29b-41d4-a716-446655440000";
const id = "650e8400-e29b-41d4-a716-446655440000";
const deposit = (net: number, rate: number | null = 21, extra: Partial<AppliedDeposit> = {}): AppliedDeposit => {
  const tax = (net * (rate ?? 0)) / 100;
  return {
    id, number: "ZF-2026-000001", net, tax, gross: net + tax,
    breakdown: [{ rate, net, tax, gross: net + tax }], tax_number: "DP-ZF-2026-000001", tax_date: "2026-10-01", ...extra,
  };
};
const settlement = () => ({ ...fixture(), customer_id: customer, deposit_ids: [id] });

describe("deposits", () => {
  it("leaves requests without deposits byte-identical, so existing retries still match", () => {
    expect(Object.keys(parseCreationDraft(fixture()))).not.toEqual(expect.arrayContaining(["kind"]));
    expect(JSON.stringify(parseCreationDraft({ ...fixture(), kind: undefined, deposit_ids: [] }))).toBe(JSON.stringify(parseCreationDraft(fixture())));
    expect(creationDocument(fixture(), supplier)).not.toHaveProperty("deposits");
  });
  it("never suggests the same variable symbol for both number series", () => {
    expect(suggestedSymbol("FV-2026-000012")).toBe("2026000012");
    expect(suggestedSymbol("ZF-2026-000012", "deposit")).toBe("9026000012");
    expect(suggestedSymbol("Z-7", "deposit")).toBe("7");
  });
  it("names a deposit as a non-tax document without a tax date", () => {
    const document = creationDocument({ ...fixture(), kind: "deposit" }, supplier);
    expect(document).toMatchObject({ kind: "deposit", tax_date: "" });
    expect(documentName(document)).toBe("Zálohová faktura");
    expect(documentKicker(document)).toContain("není daňový doklad");
  });
  it("charges only the remainder and keeps the full price in lines", () => {
    const document = creationDocument(settlement(), supplier, "", [deposit(20000)]);
    expect(document.totals).toMatchObject({ net: 30000, tax: 6300, gross: 36300, breakdown: [{ rate: 21, net: 30000, tax: 6300, gross: 36300 }] });
    expect(document.totals.lines[0].gross).toBe(60500);
    expect(creationInput(document)).toMatchObject({ amount: 36300, amount_without_vat: 30000 });
    expect(deductionRows(document)).toEqual([
      { label: "Cena celkem", amount: 60500 },
      { label: "Odečtená záloha ZF-2026-000001\n(doklad DP-ZF-2026-000001)", amount: -24200 },
    ]);
  });
  it("accepts a fully covered final invoice with nothing to pay", () => {
    expect(creationInput(creationDocument(settlement(), supplier, "", [deposit(50000)]))).toMatchObject({ amount: 0, amount_without_vat: 0 });
  });
  it("rejects a deposit larger than the matching VAT rate instead of moving tax", () => {
    expect(() => creationDocument(settlement(), supplier, "", [deposit(50001)])).toThrow("převyšuje");
    expect(() => creationDocument(settlement(), supplier, "", [deposit(100, 12)])).toThrow("12 %");
  });
  it("needs a verified deposit, a known customer and the tax document", () => {
    expect(() => creationDocument(settlement(), supplier, "", [])).toThrow("není dostupná");
    expect(() => creationDocument({ ...settlement(), customer_id: "" }, supplier, "", [deposit(100)])).toThrow("ze seznamu");
    expect(() => creationDocument(settlement(), supplier, "", [deposit(100, 21, { tax_number: undefined })])).toThrow("daňový doklad");
    expect(() => creationDocument({ ...settlement(), kind: "deposit" }, supplier, "", [deposit(100)])).toThrow("jinou zálohu");
    expect(() => creationDocument({ ...fixture(), kind: "deposit", customer: { ...fixture().customer, ico: "" } }, supplier)).toThrow("IČO");
  });
  it("ignores malformed kinds and duplicate deposits from the client", () => {
    expect(() => parseCreationDraft({ ...fixture(), kind: "credit" })).toThrow();
    expect(() => parseCreationDraft({ ...fixture(), deposit_ids: [id, id] })).toThrow();
  });
  it("prefills a new draft without copying numbers, dates, totals or deposits", () => {
    const base = emptyCreation(supplier, "2026-12-01", id, "FV-2026-000099");
    const draft = draftFromDocument(creationDocument(settlement(), supplier, "", [deposit(100)]), base);
    expect(draft).toMatchObject({ request_id: id, invoice_number: "FV-2026-000099", issue_date: "2026-12-01", customer: { name: "Odběratel s.r.o." } });
    expect(draft).not.toHaveProperty("deposit_ids");
    expect(draft.items[0]).not.toHaveProperty("gross");
  });
  it("explains database refusals and passes unknown errors on", () => {
    expect(depositError({ message: "ERROR: deposit_settled" })?.error).toContain("stornujte vyúčtování");
    expect(depositError({ message: "other" })).toBeNull();
    expect(depositError(null)).toBeNull();
  });
});
