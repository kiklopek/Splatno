import { czechIbanToAccount, parseCzechAccount } from "./czech-payment";
import type { IssuedInvoiceDocument } from "./invoice-creation";

// Export vydaných faktur do XML pro import v programu POHODA (Stormware).
// Podle oficiálního schématu version_2 (data.xsd, invoice.xsd, type.xsd) a
// ukázky importu faktur od Stormware. Popis: docs/accounting/pohoda-xml.md.
//
// Exportují se jen faktury vystavené ve Splatnu. Co nejde převést jednoznačně
// (cizí měna, neznámá sazba DPH, nesedící součty), se do souboru nedostane a
// vrátí se v seznamu `skipped` s důvodem: nic se nedopočítává ani nehádá.

export type PohodaSkipped = { invoice_number: string; reason: string };
export type PohodaExport = {
  xml: Uint8Array;
  exported: string[];
  skipped: PohodaSkipped[];
};

const NS = {
  dat: "http://www.stormware.cz/schema/version_2/data.xsd",
  inv: "http://www.stormware.cz/schema/version_2/invoice.xsd",
  typ: "http://www.stormware.cz/schema/version_2/type.xsd",
};

// Windows-1250 jako v ukázkách Stormware. Znak, který v ní není, se zapíše
// jako číselná entita XML, takže se neztratí.
const CP1250 = (() => {
  const decoder = new TextDecoder("windows-1250");
  const map = new Map<string, number>();
  for (let byte = 0; byte < 256; byte += 1) {
    const char = decoder.decode(new Uint8Array([byte]));
    if (char !== "�" && !map.has(char)) map.set(char, byte);
  }
  return map;
})();

function escape(value: string) {
  let out = "";
  for (const char of value.normalize("NFC")) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 && char !== "\n" && char !== "\t") continue;
    if (char === "&") out += "&amp;";
    else if (char === "<") out += "&lt;";
    else if (char === ">") out += "&gt;";
    else if (char === '"') out += "&quot;";
    else if (CP1250.has(char)) out += char;
    else out += `&#${code};`;
  }
  return out;
}

function encode(xml: string) {
  const bytes: number[] = [];
  for (const char of xml) {
    const byte = CP1250.get(char);
    if (byte === undefined) throw Error("Interní chyba kódování exportu POHODA.");
    bytes.push(byte);
  }
  return new Uint8Array(bytes);
}

const cents = (value: number) => Math.round(value * 100);
const money = (value: number) => (cents(value) / 100).toFixed(2);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function el(name: string, value: string | null | undefined) {
  return value ? `<${name}>${escape(value)}</${name}>` : "";
}

/** Částky pro blok homeCurrency, nebo důvod, proč fakturu nelze převést. */
function summary(document: IssuedInvoiceDocument): string | { error: string } {
  if (document.kind === "deposit") return { error: "Zálohová faktura není daňový doklad. Zaúčtujte ručně." };
  if (document.deposits?.length) return { error: "Vyúčtování s odečtenou zálohou zaúčtujte ručně." };
  let none = 0, lowNet = 0, lowVat = 0, highNet = 0, highVat = 0;
  for (const row of document.totals.breakdown) {
    const net = cents(row.net), tax = cents(row.tax), gross = cents(row.gross);
    if (net + tax !== gross) return { error: "Součty DPH na faktuře nesedí." };
    if (row.rate === null || row.rate === 0) {
      if (tax !== 0) return { error: "Nulová sazba s nenulovou DPH." };
      none += gross;
    } else if (!document.supplier.vat_payer) {
      return { error: "Neplátce DPH s nenulovou sazbou." };
    } else if (row.rate === 21) {
      highNet += net;
      highVat += tax;
    } else if (row.rate === 12) {
      lowNet += net;
      lowVat += tax;
    } else {
      return { error: `Sazba ${row.rate} % nemá v POHODĚ jednoznačné místo. Zaúčtujte ručně.` };
    }
  }
  if (none + lowNet + lowVat + highNet + highVat !== cents(document.totals.gross))
    return { error: "Rozpis DPH nesouhlasí s celkovou částkou." };
  const parts: string[] = [];
  if (none) parts.push(`<typ:priceNone>${money(none / 100)}</typ:priceNone>`);
  if (lowNet || lowVat)
    parts.push(
      `<typ:priceLow>${money(lowNet / 100)}</typ:priceLow>`,
      `<typ:priceLowVAT>${money(lowVat / 100)}</typ:priceLowVAT>`,
      `<typ:priceLowSum>${money((lowNet + lowVat) / 100)}</typ:priceLowSum>`,
    );
  if (highNet || highVat)
    parts.push(
      `<typ:priceHigh>${money(highNet / 100)}</typ:priceHigh>`,
      `<typ:priceHighVAT>${money(highVat / 100)}</typ:priceHighVAT>`,
      `<typ:priceHighSum>${money((highNet + highVat) / 100)}</typ:priceHighSum>`,
    );
  return parts.join("");
}

function account(document: IssuedInvoiceDocument) {
  if (document.payment_method !== "bank") return "";
  const raw = document.payment_account.trim();
  const local = /^CZ/i.test(raw) ? czechIbanToAccount(raw.replace(/\s/g, "").toUpperCase()) : raw;
  const parsed = parseCzechAccount(local);
  if (!parsed) return "";
  const number = parsed.prefix ? `${parsed.prefix}-${parsed.number}` : parsed.number;
  return `<inv:account><typ:accountNo>${number}</typ:accountNo><typ:bankCode>${parsed.bank}</typ:bankCode></inv:account>`;
}

function invoice(document: IssuedInvoiceDocument, prices: string) {
  const customer = document.customer;
  return [
    '<inv:invoice version="2.0"><inv:invoiceHeader>',
    "<inv:invoiceType>issuedInvoice</inv:invoiceType>",
    // checkDuplicity (výchozí true): POHODA odmítne číslo, které už má.
    `<inv:number><typ:numberRequested>${escape(document.invoice_number)}</typ:numberRequested></inv:number>`,
    el("inv:symVar", document.variable_symbol),
    `<inv:date>${document.issue_date}</inv:date>`,
    `<inv:dateTax>${document.tax_date}</inv:dateTax>`,
    `<inv:dateDue>${document.due_date}</inv:dateDue>`,
    `<inv:classificationVAT><typ:classificationVATType>${document.supplier.vat_payer ? "inland" : "nonSubsume"}</typ:classificationVATType></inv:classificationVAT>`,
    el("inv:text", `Faktura ${document.invoice_number}`),
    "<inv:partnerIdentity><typ:address>",
    el("typ:company", customer.name),
    el("typ:ico", customer.ico),
    el("typ:dic", customer.dic),
    "</typ:address></inv:partnerIdentity>",
    `<inv:paymentType><typ:paymentType>${document.payment_method === "cash" ? "cash" : "draft"}</typ:paymentType></inv:paymentType>`,
    account(document),
    el("inv:note", document.public_note),
    "<inv:intNote>Importováno ze Splatna.</inv:intNote>",
    "</inv:invoiceHeader>",
    "<inv:invoiceSummary><inv:roundingDocument>none</inv:roundingDocument>",
    `<inv:homeCurrency>${prices}</inv:homeCurrency>`,
    "</inv:invoiceSummary></inv:invoice>",
  ].join("");
}

export function pohodaInvoicesXml(
  supplierIco: string,
  documents: IssuedInvoiceDocument[],
  packId: string,
): PohodaExport {
  if (!/^\d{8}$/.test(supplierIco)) throw Error("Pro export do POHODY doplňte IČO firmy.");
  const exported: string[] = [];
  const skipped: PohodaSkipped[] = [];
  const items: string[] = [];
  const numbers = new Set<string>();
  for (const document of documents) {
    const number = document.invoice_number;
    const skip = (reason: string) => skipped.push({ invoice_number: number, reason });
    if (numbers.has(number)) { skip("Číslo faktury je v exportu dvakrát."); continue; }
    numbers.add(number);
    if (document.supplier.ico !== supplierIco) { skip("Faktura je vystavená na jiné IČO než firma."); continue; }
    if (document.currency !== "CZK") { skip("Faktura v cizí měně: POHODA potřebuje kurz. Zaúčtujte ručně."); continue; }
    if (![document.issue_date, document.tax_date, document.due_date].every((d) => DATE.test(d))) { skip("Neplatné datum na faktuře."); continue; }
    if (!number.trim() || number.length > 32) { skip("Číslo faktury je prázdné nebo delší než 32 znaků."); continue; }
    const prices = summary(document);
    if (typeof prices !== "string") { skip(prices.error); continue; }
    items.push(`<dat:dataPackItem id="fa${items.length + 1}" version="2.0">${invoice(document, prices)}</dat:dataPackItem>`);
    exported.push(number);
  }
  const xml =
    '<?xml version="1.0" encoding="Windows-1250"?>\n' +
    `<dat:dataPack id="${escape(packId)}" ico="${supplierIco}" application="Splatno" version="2.0" note="Vydané faktury" xmlns:dat="${NS.dat}" xmlns:inv="${NS.inv}" xmlns:typ="${NS.typ}">` +
    items.join("") +
    "</dat:dataPack>\n";
  return { xml: encode(xml), exported, skipped };
}
