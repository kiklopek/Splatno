"use client";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { minorUnits } from "@/lib/money";
import type {
  PaymentsPageOpenInvoice as Invoice,
  PaymentsPagePayment as Payment,
} from "@/lib/payments-page-data";

export function InvoiceSearch({
  payment,
  onPick,
  disabled,
}: {
  payment: Payment;
  onPick: (invoice: Invoice) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{
    invoices: Invoice[];
    total: number;
  } | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      apiFetch<{ invoices: Invoice[]; total: number }>(
        `/api/payments/invoice-candidates?q=${encodeURIComponent(query.trim())}&page=${page}`,
      )
        .then((data) => {
          if (active) setResult(data);
        })
        .catch(() => {
          if (active) setError(true);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, page, open]);
  function move(next: number) {
    setResult(null);
    setError(false);
    setPage(next);
  }
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Hledat ve všech fakturách</summary>
      <input
        type="search"
        aria-label="Číslo faktury, odběratel, IČO nebo VS"
        placeholder="Číslo, odběratel, IČO, VS…"
        maxLength={100}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          move(1);
        }}
      />
      {error ? (
        <p role="alert">Faktury nelze načíst. Zkuste hledání znovu.</p>
      ) : !result ? (
        <p role="status">Hledám…</p>
      ) : (
        <>
          {!result.invoices.length && <p>Žádné výsledky.</p>}
          {result.invoices.map((invoice) => {
            const remaining =
              minorUnits(invoice.amount) - minorUnits(invoice.paid_amount);
            const fits =
              payment.currency === invoice.currency &&
              minorUnits(payment.amount) <= remaining;
            return (
              <div key={invoice.id}>
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={!fits || disabled}
                  onClick={(e) => {
                    onPick(invoice);
                    const details = e.currentTarget.closest("details");
                    if (details) details.open = false;
                  }}
                >
                  {invoice.invoice_number} · {invoice.counterparty_name} ·{" "}
                  {(remaining / 100).toLocaleString("cs-CZ")} {invoice.currency}
                </button>
                {!fits && (
                  <small>
                    {payment.currency !== invoice.currency
                      ? "Jiná měna"
                      : "Nedostatečný zůstatek"}
                  </small>
                )}
              </div>
            );
          })}
          {result.total > 25 && (
            <div>
              <button
                type="button"
                className="btn secondary compact"
                disabled={page === 1}
                onClick={() => move(page - 1)}
              >
                Zpět
              </button>
              <span>
                {" "}
                {page} / {Math.ceil(result.total / 25)}{" "}
              </span>
              <button
                type="button"
                className="btn secondary compact"
                disabled={page * 25 >= result.total}
                onClick={() => move(page + 1)}
              >
                Další
              </button>
            </div>
          )}
        </>
      )}
    </details>
  );
}
