import { describe, it, expect } from "vitest";
import { importRequiresReview, type ReviewInput } from "./review-policy";

// Kdy se import výpisu nesmí zaúčtovat automaticky. Výchozí je kontrola;
// automatika jen tam, kde je účet výpisu i úplnost dat prokázaná.
const gpcOk: ReviewInput = {
  sourceFormat: "gpc",
  statementAccount: "CZ6501000000006786420257",
  customLayout: false,
  incompleteHistory: false,
  gpcCoverageVerified: true,
  hasReversals: false,
};
const csv = (over: Partial<ReviewInput> = {}): ReviewInput => ({
  ...gpcOk,
  sourceFormat: "csv",
  gpcCoverageVerified: false,
  ...over,
});

describe("importRequiresReview", () => {
  it("ověřený GPC s pokrytím a úplnou historií smí automaticky", () => {
    expect(importRequiresReview(gpcOk)).toBe(false);
  });

  it.each([null, undefined, "", "   "])(
    "běžné CSV bez účtu výpisu (%j) jde vždy ke kontrole",
    (statementAccount) => {
      expect(importRequiresReview(csv({ statementAccount }))).toBe(true);
    },
  );
  it("CSV bez vlastního rozložení a bez účtu jde ke kontrole i při úplné historii", () => {
    expect(
      importRequiresReview(csv({ statementAccount: null, customLayout: false, incompleteHistory: false })),
    ).toBe(true);
  });
  it("CSV s vlastním rozložením jde ke kontrole i s vybraným účtem", () => {
    expect(importRequiresReview(csv({ customLayout: true }))).toBe(true);
  });
  it("CSV s ověřeným účtem a bez vlastního rozložení se neblokuje kvůli formátu", () => {
    expect(importRequiresReview(csv())).toBe(false);
  });

  it.each([
    ["neúplná historie", { incompleteHistory: true }],
    ["GPC bez ověřeného pokrytí", { gpcCoverageVerified: false }],
    ["storna (kód 4/5)", { hasReversals: true }],
    ["vlastní rozložení", { customLayout: true }],
    ["GPC bez účtu", { statementAccount: null }],
  ] as [string, Partial<ReviewInput>][])("%s → kontrola", (_l, over) => {
    expect(importRequiresReview({ ...gpcOk, ...over })).toBe(true);
  });

  it("CAMT bez účtu jde ke kontrole", () => {
    expect(
      importRequiresReview({ ...gpcOk, sourceFormat: "camt053", statementAccount: null, gpcCoverageVerified: false }),
    ).toBe(true);
  });
  it("neznámý formát jde ke kontrole", () => {
    expect(
      importRequiresReview({ ...gpcOk, sourceFormat: "xls" as ReviewInput["sourceFormat"] }),
    ).toBe(true);
  });
});
