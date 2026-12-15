import { describe, expect, it } from "vitest";
import { isIsoCurrency } from "./money";
import { validatePaymentRows } from "./payment-import";

describe("kód měny podle ISO 4217", () => {
  it("accepts real codes and refuses typos that only look like one", () => {
    for (const code of ["CZK", "EUR", "USD", "GBP", "PLN", "HUF"]) expect(isIsoCurrency(code)).toBe(true);
    for (const code of ["CZC", "EUE", "XYZ", "czk", "CZ", "CZKK", ""]) expect(isIsoCurrency(code)).toBe(false);
  });

  it("keeps a bank row with a made-up currency out of the import", () => {
    const row = { external_id: "1", booked_on: "2026-12-01", amount: 10, currency: "CZC" };
    expect(validatePaymentRows([row], 1)).toBeFalsy();
    expect(validatePaymentRows([{ ...row, currency: "CZK" }], 1)).toBeTruthy();
  });
});
