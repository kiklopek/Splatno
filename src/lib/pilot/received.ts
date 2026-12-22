import { parseIsdoc } from "../invoice-isdoc";
import { minorUnits, isIsoCurrency } from "../money";
export type Bill = {
  id: string;
  supplier: string;
  supplier_ico?: string | null;
  variable_symbol?: string | null;
  document_number: string;
  due_date: string;
  amount_minor: number;
  paid_minor: number;
  currency: string;
  state: "open" | "settled" | "cancelled";
  revision: number;
};
export type Debit = {
  id: string;
  counterparty_name: string | null;
  variable_symbol: string | null;
  currency: string;
  booked_on: string;
  minor: number;
};
export type Outgoing = Pick<
  Bill,
  | "id"
  | "supplier"
  | "document_number"
  | "revision"
  | "currency"
  | "amount_minor"
> & { entry_id: string; booked_on: string; variable_symbol: string };
export type BillPage = { rows: Bill[]; total: number };
export type BillEvent = {
  revision: number;
  action: "bank" | "create" | "edit" | "payment" | "reverse" | Bill["state"];
  recorded_at: string;
  snapshot: Omit<Bill, "id"> & {
    bank_date?: string;
    bank_vs?: string;
    bank_minor?: number;
  };
};
export function paymentMinor(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,12}([,.]\d{1,2})?$/.test(value))
    throw Error("Zadejte částku s nejvýše dvěma desetinnými místy.");
  const minor = minorUnits(value.replace(",", "."));
  if (minor <= 0) throw Error("Zadejte kladnou částku.");
  return minor;
}
export function fromIsdoc(xml: string, ico: string) {
  const doc = parseIsdoc(xml);
  if (!doc || !["1", "7"].includes(doc.documentType ?? ""))
    throw Error(
      "Vyberte fakturu nebo zjednodušený daňový doklad ve formátu ISDOC.",
    );
  const own = ico.replace(/\s/g, "");
  if (!own || doc.customer.ico !== own || doc.supplier.ico === own)
    throw Error(
      "Ověřte IČO odběratele a dodavatele. Odběratelem musí být vaše firma.",
    );
  const {
    invoiceNumber: number,
    currency,
    payableAmount,
    supplier: { name },
  } = doc;
  if (
    !number ||
    number.length > 80 ||
    !name ||
    name.length > 150 ||
    !currency ||
    !isIsoCurrency(currency) ||
    !payableAmount ||
    payableAmount <= 0 ||
    payableAmount >= 1e12
  )
    throw Error(
      "Zkontrolujte dodavatele, číslo dokladu, měnu a částku k úhradě.",
    );
  return {
    name,
    number,
    currency,
    amount: payableAmount.toFixed(2),
    supplierIco: /^\d{8}$/.test(doc.supplier.ico ?? "") ? (doc.supplier.ico ?? "") : "",
    vs: doc.variableSymbol ?? "",
    due: doc.dueDate ?? "",
  };
}
