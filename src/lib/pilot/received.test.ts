import { expect, it } from "vitest";
import { fromIsdoc, paymentMinor } from "./received";
const xml = `<Invoice xmlns="http://isdoc.cz/namespace/2013"><DocumentType>1</DocumentType><ID>FP-1</ID><LocalCurrencyCode>CZK</LocalCurrencyCode>
<AccountingSupplierParty><Party><PartyName><Name>Firma</Name></PartyName></Party></AccountingSupplierParty>
<AccountingCustomerParty><Party><PartyIdentification><ID>12345678</ID></PartyIdentification></Party></AccountingCustomerParty>
<LegalMonetaryTotal><TaxInclusiveAmount>500</TaxInclusiveAmount><PayableAmount>200.40</PayableAmount></LegalMonetaryTotal></Invoice>`;
it("reads supplier and payable amount, rejects the wrong buyer, zero, credits and DTD", () => {
  expect(fromIsdoc(xml, "12345678")).toMatchObject({
    name: "Firma",
    number: "FP-1",
    amount: "200.40",
    currency: "CZK",
  });
  expect(() => fromIsdoc(xml, "87654321")).toThrow();
  for (const bad of [
    xml.replace("200.40", "0"),
    xml.replace(">1<", ">2<"),
    "<!DOCTYPE Invoice>" + xml,
  ])
    expect(() => fromIsdoc(bad, "12345678")).toThrow();
});
it("validates exact positive payments", () => {
  expect(paymentMinor("12,03")).toBe(1203);
  for (const value of ["0", "-1", "1.009", "1e4", "", null, 3])
    expect(() => paymentMinor(value)).toThrow();
});
