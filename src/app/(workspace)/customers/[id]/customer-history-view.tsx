import { PageHeader } from "@/components/layout/page-header";
import Link from "next/link";
import { formatCzechDate } from "@/lib/display-date";
import { exactMoney } from "@/lib/money-display";
import type { CustomerHistory, HistoryEvent } from "@/lib/customer-history";
import s from "./customer-history.module.css";

const PAGE = 50;
const stages: Record<string, string> = {
  before_due: "před splatností",
  on_due: "v den splatnosti",
  overdue: "po splatnosti",
  escalation: "eskalace",
};
const deliveries: Record<string, string> = {
  accepted: "Předáno e-mailové službě",
  delivered: "Doručeno",
  delayed: "Doručení se zpozdilo",
  bounced: "Vráceno přijímajícím serverem",
  complained: "Příjemce označil zprávu jako spam",
  failed: "Nepodařilo se odeslat",
};

/** Plain words for one stored event, with the place where it can be handled. */
function describe(row: HistoryEvent): { title: string; note: string | null; hash: string; problem?: boolean } {
  switch (row.kind) {
    case "invoice":
      return { title: "Vystavena faktura", note: null, hash: "" };
    case "cancelled":
      return { title: "Stornována faktura", note: null, hash: "" };
    case "payment":
      return { title: "Přijata platba na fakturu", note: row.state === "manual" ? "Potvrzeno ručně" : null, hash: "#invoice-payments" };
    case "reminder":
      return {
        title: `Upomínka ${stages[row.detail ?? ""] ?? ""} k faktuře`,
        note: deliveries[row.state ?? ""] ?? null,
        hash: "#invoice-reminders",
        problem: ["failed", "bounced", "complained"].includes(row.state ?? ""),
      };
    case "email":
      return {
        title: "Odeslána faktura",
        note: [row.detail, deliveries[row.state ?? ""]].filter(Boolean).join(" · "),
        hash: "",
        problem: row.state === "failed",
      };
    case "followup": {
      const until = row.follow_on ? ` do ${formatCzechDate(row.follow_on)}` : "";
      return {
        title: `${row.state === "promise" ? `Příslib úhrady${until}` : row.state === "dispute" ? "Spor" : "Jednání uzavřeno"} k faktuře`,
        note: row.detail,
        hash: "",
      };
    }
  }
}

export function CustomerHistoryView({ id, history }: { id: string; history: CustomerHistory }) {
  const { balances, currencies, currency, page, total, rows } = history;
  const href = (next: { currency?: string; page?: number }) => {
    const query = new URLSearchParams();
    const code = next.currency ?? currency;
    if (code) query.set("currency", code);
    if (next.page && next.page > 1) query.set("page", String(next.page));
    return `/customers/${id}${query.size ? `?${query}` : ""}`;
  };
  return (
    <div className={s.page}>
      <PageHeader
        back={{ href: "/customers", label: "Zákazníci" }}
        title={history.name}
        essential
        description={[history.ico && `IČO ${history.ico}`, history.email].filter(Boolean).join(" · ")}
      />
      {balances.length > 0 && (
        <section className={s.balances} aria-label="Zůstatky">
          {balances.map((row) => (
            <div key={row.currency}>
              <span>Dluží v {row.currency}</span>
              <strong>{exactMoney(row.outstanding, row.currency)}</strong>
              <small>
                {row.overdue_amount > 0
                  ? `Po splatnosti ${exactMoney(row.overdue_amount, row.currency)}`
                  : row.outstanding > 0
                    ? "Nic po splatnosti"
                    : "Vše uhrazeno"}
              </small>
            </div>
          ))}
        </section>
      )}
      <section className={s.card} aria-labelledby="history-heading">
        <div className={s.head}>
          <h2 id="history-heading">Historie</h2>
          {currencies.length > 1 && (
            <nav aria-label="Měna">
              {["", ...currencies].map((code) => (
                <Link key={code} href={href({ currency: code })} aria-current={code === currency ? "true" : undefined}>
                  {code || "Vše"}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {!rows.length ? (
          <p>{total ? "Na této straně už nic není." : currency ? "V této měně nemá zákazník žádné doklady." : "Zákazník zatím nemá žádné doklady."}</p>
        ) : (
          <ol>
            {rows.map((row) => {
              const { title, note, hash, problem } = describe(row);
              return (
                <li key={row.kind + row.key}>
                  <time dateTime={row.day}>{formatCzechDate(row.day)}</time>
                  <div>
                    <span>
                      {title} <Link href={`/invoices/${row.invoice_id}${hash}`}>{row.number}</Link>
                    </span>
                    {note && <small data-problem={problem || undefined}>{note}</small>}
                  </div>
                  {row.amount !== null && <strong>{exactMoney(Number(row.amount), row.currency)}</strong>}
                </li>
              );
            })}
          </ol>
        )}
        {(page > 1 || page * PAGE < total) && (
          <nav className={s.pages} aria-label="Stránky historie">
            {page > 1 ? <Link href={href({ page: page - 1 })}>← Novější</Link> : <span />}
            {page * PAGE < total && <Link href={href({ page: page + 1 })}>Starší →</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}
