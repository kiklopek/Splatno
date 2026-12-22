import { expect, it } from "vitest";
import { readReceived } from "./received-ocr";
const text = `Faktura číslo: 2026001
Dodavatel:
Servis s.r.o.
IČO: 12345678
Odběratel:
Firma s.r.o.
IČO: 87654321
Variabilní symbol: 456
Datum splatnosti: 12. 10. 2026
Celkem k úhradě: 1 200,50 CZK`;
const org = { name: "Firma s.r.o.", ico: "87654321", dic: null };
it("uses the supplier and outstanding amount for received OCR", () => {
  expect(readReceived({ text }, org)).toMatchObject({
    name: "Servis s.r.o.",
    supplierIco: "12345678",
    amount: "1200.50",
    due: "2026-10-12",
    vs: "456",
    number: "2026001",
    currency: "CZK",
  });
  expect(() => readReceived({ text }, { ...org, ico: "12345678" })).toThrow();
  expect(() =>
    readReceived({ text: text.replace("87654321", "11112222") }, org),
  ).toThrow();
  expect(() => readReceived({ text: "Dobropis\n" + text }, org)).toThrow();
});
