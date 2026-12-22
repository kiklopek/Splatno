import { documentName, issuedDocument } from "@/lib/invoice-creation";
import { invoiceSpayd } from "@/lib/czech-payment";
import { minorUnits } from "@/lib/money";
import { exactMoney } from "@/lib/money-display";
import type { Invoice } from "@/types/invoice";
import styles from "./invoice-detail.module.css";

// Render a strict allowlist. Do not fetch defaults or reconstruct historical
// instructions from the current company, invoice notes or unverified OCR.
export function CustomerPreview({ invoice }: { invoice: Invoice }) {
  const doc = issuedDocument(invoice);
  const cancelled = invoice.status === "cancelled";
  const paid = minorUnits(invoice.paid_amount);
  const total = minorUnits(invoice.amount);
  const balance =
    cancelled || invoice.status === "paid" ? 0 : Math.max(0, total - paid);
  const amount = (n: number) => exactMoney(n / 100, invoice.currency);
  const original =
    doc &&
    typeof doc.supplier.name === "string" &&
    doc.supplier.name.trim() &&
    doc.invoice_number === invoice.invoice_number &&
    doc.currency === invoice.currency &&
    doc.due_date === invoice.due_date &&
    typeof doc.totals.gross === "number" &&
    Number.isFinite(doc.totals.gross) &&
    minorUnits(doc.totals.gross) === total
      ? doc
      : null;
  const bank =
    balance > 0 &&
    original?.payment_method === "bank" &&
    typeof original.payment_account === "string" &&
    original.payment_account === invoice.payment_account &&
    (original.variable_symbol || "") === (invoice.variable_symbol || "") &&
    invoiceSpayd(invoice, {})
      ? original.payment_account
      : null;
  return (
    <section
      className={styles.customerPreview}
      aria-label="Údaje pro odběratele"
    >
      <div>
        <span>
          {cancelled
            ? "Stornováno"
            : balance === 0
              ? "Uhrazeno"
              : "Zbývá uhradit"}
        </span>
        <strong>{amount(balance)}</strong>
      </div>
      <dl>
        <dt>{documentName(doc)}</dt>
        <dd>{invoice.invoice_number}</dd>
        {original && (
          <>
            <dt>Dodavatel</dt>
            <dd>{original.supplier.name}</dd>
          </>
        )}
        <dt>Odběratel</dt>
        <dd>{invoice.counterparty_name}</dd>
        <dt>Celkem</dt>
        <dd>{amount(total)}</dd>
        <dt>Uhrazeno</dt>
        <dd>{amount(paid)}</dd>
        <dt>Splatnost</dt>
        <dd>
          <time dateTime={invoice.due_date}>
            {invoice.due_date.split("-").reverse().join(". ")}
          </time>
        </dd>
        <dt>Variabilní symbol</dt>
        <dd>{invoice.variable_symbol || "Neuveden"}</dd>
        {bank && (
          <>
            <dt>Účet dodavatele</dt>
            <dd>{bank}</dd>
          </>
        )}
      </dl>
      {balance > 0 && !bank && (
        <p>
          {original?.payment_method === "cash"
            ? "Způsob úhrady je hotovost."
            : "Platební údaje ověřte na původní faktuře."}
        </p>
      )}
    </section>
  );
}
