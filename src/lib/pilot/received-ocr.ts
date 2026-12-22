import {
  parseInvoiceText,
  receivedParties,
  type InvoiceOcrOrganization,
  type OcrDocumentLayout,
} from "../invoice-ocr";
import { fromIsdoc } from "./received";
import { minorUnits } from "../money";
export function readReceived(
  doc: {
    text: string;
    layout?: OcrDocumentLayout;
    isdoc?: { xml: string } | null;
    warnings?: string[];
  },
  organization: InvoiceOcrOrganization,
) {
  if (doc.isdoc)
    return {
      ...fromIsdoc(doc.isdoc.xml, organization.ico ?? ""),
      notice: "Údaje z vloženého ISDOC porovnejte s PDF.",
    };
  const { name, seller, buyer } = receivedParties(doc.text, doc.layout);
  const own = organization.ico?.replace(/\s/g, "");
  if (!own || seller.includes(own) || buyer.length !== 1 || buyer[0] !== own)
    throw Error(
      "Nelze ověřit IČO odběratele. Zkontrolujte doklad a případně ho zadejte ručně.",
    );
  const { invoice, document_kind, field_sources } = parseInvoiceText({
    text: doc.text,
    layout: doc.layout,
    organization,
    fileUrl: "",
  });
  if (
    document_kind !== "issued_invoice" ||
    /dobropis|opravný daňový doklad|credit note/i.test(doc.text)
  )
    throw Error("Vyberte běžnou přijatou fakturu.");
  const minor =
    minorUnits(invoice.amount) -
    minorUnits(invoice.money_evidence?.initial_paid ?? 0);
  return {
    name,
    supplierIco: seller.length === 1 && /^\d{8}$/.test(seller[0]) ? seller[0] : "",
    number: invoice.invoice_number,
    vs: invoice.variable_symbol,
    due: invoice.due_date,
    amount: minor > 0 && field_sources.amount ? (minor / 100).toFixed(2) : "",
    currency: field_sources.currency ? invoice.currency : "",
    notice: [
      "Návrh z OCR. Porovnejte údaje s originálem, zejména dodavatele a částku po zálohách.",
      ...(doc.warnings ?? []),
    ].join(" "),
  };
}
