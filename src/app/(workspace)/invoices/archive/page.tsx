"use client";

import { formatCzechDate } from "@/lib/display-date";
import { ExactMoney } from "@/components/money-amount";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { AppFrame } from "@/components/layout/app-shell";
import { Icon } from "@/components/icons";
import { MobileDisclosure } from "@/components/mobile-disclosure";
import type { Invoice } from "@/types/invoice";
import Link from "next/link";

type ArchivePageData = {
  invoices: Invoice[];
  total: number;
  total_pages: number;
  currencies: string[];
  active_count: number;
};

const date = formatCzechDate;

export default function InvoiceArchivePage() {
  const router = useRouter();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [archiveStatus, setArchiveStatus] = useState<"closed" | "paid" | "cancelled">("closed");
  const [currency, setCurrency] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  function requestParams(requestedPage = page, format?: "xlsx", searchQuery = debouncedQuery) {
    const params = new URLSearchParams({ paged: "1", page: String(requestedPage), status: archiveStatus });
    if (searchQuery.trim()) params.set("q", searchQuery.trim());
    if (currency !== "all") params.set("currency", currency);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (format) params.set("format", format);
    return params;
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), query ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [query]);

  const listKey = `/api/invoices?${requestParams().toString()}`;
  const { data, error: loadError, isLoading } = useSWR<ArchivePageData>(listKey);
  const invoices = data?.invoices ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.total_pages ?? 1;
  const currencies = data?.currencies ?? [];
  const activeCount = data?.active_count ?? 0;
  const loading = isLoading && !data;
  const error = exportError || (loadError instanceof Error ? loadError.message : "");

  function changeFilter(change: () => void) {
    setPage(1);
    change();
  }

  async function exportExcel() {
    setExporting(true);
    setExportError("");
    try {
      const response = await fetch(`/api/invoices?${requestParams(1, "xlsx").toString()}`);
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Export archivu se nepodařilo připravit.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `archiv-faktur-${from || "zacatek"}-${to || "dnes"}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : "Export archivu se nepodařilo připravit.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <AppFrame layout="collection" invoiceCount={loading ? undefined : activeCount}>
      <header className="section-header">
        <div>
          <p>ARCHIV</p>
          <h1>Archiv faktur</h1>
          <span>Úplný přehled zaplacených a stornovaných faktur.</span>
        </div>
        <div className="section-actions">
          <button className="btn secondary" onClick={exportExcel} disabled={!total || exporting}>
            <Icon name="download" />
            {exporting ? "Připravuji…" : "Export do Excelu"}
          </button>
        </div>
      </header>

      <MobileDisclosure label="Filtry archivu" className="mobile-filter-disclosure">
      <section className="page-panel filter-panel">
        <div className="filter-row archive-filter-row">
          <label className="grow">
            <span>Hledat</span>
            <input value={query} maxLength={100} onChange={(event) => changeFilter(() => setQuery(event.target.value))} placeholder="Číslo faktury, odběratel, IČO, DIČ, e-mail, VS nebo poznámka" aria-describedby="archive-search-hint" />
          </label>
          <label>
            <span>Stav</span>
            <select value={archiveStatus} onChange={(event) => changeFilter(() => setArchiveStatus(event.target.value as typeof archiveStatus))}>
              <option value="closed">Celý archiv</option>
              <option value="paid">Pouze zaplacené</option>
              <option value="cancelled">Pouze stornované</option>
            </select>
          </label>
          <label>
            <span>Měna</span>
            <select value={currency} onChange={(event) => changeFilter(() => setCurrency(event.target.value))}>
              <option value="all">Všechny měny</option>
              {currencies.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label>
            <span>Vystaveno od</span>
            <input type="date" value={from} max={to || undefined} onChange={(event) => changeFilter(() => setFrom(event.target.value))} />
          </label>
          <label>
            <span>Vystaveno do</span>
            <input type="date" value={to} min={from || undefined} onChange={(event) => changeFilter(() => setTo(event.target.value))} />
          </label>
        </div>
        <small id="archive-search-hint" className="search-hint">Bez diakritiky, i podle více slov v libovolném pořadí.</small>
      </section>
      </MobileDisclosure>

      <section className="page-panel data-panel" data-workspace-surface="records">
        {error ? <p className="page-state error-state">{error}</p>
          : loading ? <p className="page-state">Načítám archiv…</p>
          : !invoices.length ? <p className="page-state">V archivu tomuto filtru neodpovídá žádná faktura.</p>
          : (
            <div className="large-table invoice-list-table archive-invoice-table">
              <table>
                <thead>
                  <tr>
                    <th>Faktura</th><th>Odběratel</th><th>Částka</th><th>Vystavení</th>
                    <th>Splatnost</th><th>Datum úhrady</th><th>Stav</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => (
                    <tr
                      key={invoice.id}
                      className={`invoice-row${invoice.status === "paid" ? " is-paid" : ""}`}
                      onClick={(event) => {
                        // Bez téhle podmínky by klik na odkaz v buňce spustil
                        // navigaci dvakrát (odkaz i řádek). Stejný vzor jako
                        // v seznamu faktur a na přehledu.
                        const target = event.target;
                        if (target instanceof Element && target.closest("a, button, input, select, textarea")) return;
                        router.push(`/invoices/${invoice.id}`);
                      }}
                    >
                      {/* Odkaz v první buňce, ne jen onClick na <tr>: řádek
                          bez něj nebyl klávesnicí dosažitelný vůbec, takže
                          archiv se dal ovládat výhradně myší. Klik na řádek
                          zůstává jako vylepšení pro myš. */}
                      <td data-label="Faktura" className="archive-invoice-number"><Link href={`/invoices/${invoice.id}`}><strong>{invoice.invoice_number}</strong></Link><small>VS {invoice.variable_symbol || "—"}</small></td>
                      <td data-label="Odběratel" className="archive-invoice-customer">{invoice.customer_id ? <Link href={`/customers?highlight=${invoice.customer_id}`} className="archive-customer-link"><strong>{invoice.counterparty_name}</strong></Link> : <strong>{invoice.counterparty_name}</strong>}<small>{invoice.counterparty_email}</small></td>
                      <td data-label="Částka" className="archive-invoice-amount"><strong><ExactMoney value={Number(invoice.amount)} currency={invoice.currency} /></strong><small>Uhrazeno <ExactMoney value={Number(invoice.paid_amount)} currency={invoice.currency} /></small></td>
                      <td data-label="Vystavení" className="archive-invoice-issued">{date(invoice.issue_date)}</td>
                      <td data-label="Splatnost" className="archive-invoice-due">{date(invoice.due_date)}</td>
                      <td data-label="Datum úhrady" className="archive-invoice-paid-at">{invoice.status === "paid" ? date(invoice.paid_at) : "—"}</td>
                      <td data-label="Stav" className="archive-invoice-status">{invoice.status === "paid" ? <span className="sr-only">Zaplaceno</span> : <span className="status cancelled">Stornováno</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      {!error && totalPages > 1 && (
        <nav className="invoice-pagination" aria-label="Stránkování archivu">
          <button className="btn secondary" disabled={loading || page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>← Předchozí</button>
          <span>Strana <strong>{page}</strong> z {totalPages}</span>
          <button className="btn secondary" disabled={loading || page >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>Další →</button>
        </nav>
      )}
    </AppFrame>
  );
}
