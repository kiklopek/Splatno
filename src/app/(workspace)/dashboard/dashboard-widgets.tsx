"use client";

import { SummaryMoney } from "@/components/money-amount";
import Link from "next/link";
import { useRef, useState } from "react";
import { Modal } from "@/components/modal";
import { Icon, type IconName } from "@/components/icons";
import type { DashboardData } from "@/lib/dashboard-summary";
import type { InvoiceReport } from "@/lib/report-query";
import type { FinanceSnapshot } from "@/lib/pilot/forecast";
import type { DashboardPeriod } from "@/lib/dashboard-period";
import { bankBalance, sumMoney } from "./overview-model";
import {
  dashboardAxis,
  dashboardMoney,
  dashboardPaidShare,
  dashboardBeforeDue,
  dashboardMonthlyStatuses,
  dashboardTrendGroups,
  type DashboardStatusReports,
} from "./dashboard-presentation";
import styles from "./dashboard-summary.module.css";
import o from "./overview.module.css";

export function CurrencyTotals({ totals }: { totals: Record<string, number> }) {
  const entries = Object.entries(totals).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className={o.currencyTotals}>
      {(entries.length ? entries : [["CZK", 0] as const]).map(
        ([currency, amount]) => (
          <div key={currency}><SummaryMoney value={Number(amount)} currency={currency} /></div>
        ),
      )}
    </div>
  );
}

export function SectionError({
  children,
  retry,
}: {
  children: React.ReactNode;
  retry: () => void;
}) {
  return (
    <div className={styles.sectionError} role="alert">
      <p>{children}</p>
      <button type="button" onClick={retry}>
        Zkusit znovu <span aria-hidden="true">↻</span>
      </button>
    </div>
  );
}

function Count({
  value,
  failed,
  label = "Načítání počtu faktur",
}: {
  value: number | undefined;
  failed?: boolean;
  label?: string;
}) {
  return value === undefined ? (
    failed ? (
      <span className={o.unavailable}>Nedostupné</span>
    ) : (
      <span
        className={o.countSkeleton}
        aria-label={label}
        role="status"
      />
    )
  ) : (
    <>{new Intl.NumberFormat("cs-CZ").format(value)}</>
  );
}

export function DashboardKpiGrid({
  summary,
  total,
  paidCount,
  failed,
  retry,
  invoiceQuery,
  finance,
}: {
  invoiceQuery: string;
  summary: DashboardData;
  total: number | undefined;
  paidCount: number | undefined;
  failed: boolean;
  retry: () => void;
  /** Present only where bank statements and received invoices are tracked. */
  finance?: { snapshot: FinanceSnapshot | undefined; failed: boolean };
}) {
  const beforeDue = dashboardBeforeDue(summary);
  const bank = finance?.snapshot && bankBalance(finance.snapshot);
  const bills = finance?.snapshot?.items.filter((row) => row.direction === "out");
  const metrics: {
    label: string;
    icon: IconName;
    tone: string;
    count: React.ReactNode;
    detail: React.ReactNode;
    note: string;
    href: string;
  }[] = [
    finance
      ? {
          label: "Na účtech",
          icon: "bank",
          tone: "neutral",
          count: !finance.snapshot ? (
            <Count value={undefined} failed={finance.failed} label="Načítání zůstatku" />
          ) : bank?.minor == null ? (
            <span className={o.unavailable}>Neověřeno</span>
          ) : (
            <SummaryMoney value={bank.minor / 100} currency={bank.currency} whole />
          ),
          detail: !finance.snapshot ? null : (
            <span>
              {bank ? bank.note : "doplňte bankovní účet"}
              {bank?.others.length ? ` · a ${bank.others.join(", ")}` : ""}
            </span>
          ),
          note: "Součet posledních výpisů",
          href: "/reports/finance",
        }
      : {
          label: "Celkem faktur",
          icon: "document",
          tone: "neutral",
          count: <Count value={total} failed={failed} />,
          detail: <span>Za celé období</span>,
          note: "Včetně zaplacených a stornovaných",
          href: `/invoices?${invoiceQuery}`,
        },
    {
      label: "Čeká na splatnost",
      icon: "hourglass",
      tone: beforeDue.count === 0 ? "neutral" : "waiting",
      count: <Count value={beforeDue.count} />,
      detail: <CurrencyTotals totals={beforeDue.totals} />,
      note: "Nezaplacené, splatné dnes nebo později",
      href: `/invoices?status=pending&${invoiceQuery}`,
    },
    {
      label: "Po splatnosti",
      icon: "clock",
      tone: summary.overdue_count === 0 ? "neutral" : "overdue",
      count: <Count value={summary.overdue_count} />,
      detail: <CurrencyTotals totals={summary.overdue_totals} />,
      note: "Zbývající částka k úhradě",
      href: `/invoices?status=overdue&${invoiceQuery}`,
    },
    finance
      ? {
          label: "Máte zaplatit",
          icon: "file-invoice",
          tone: "payable",
          count: <Count value={bills?.length} failed={finance.failed} label="Načítání přijatých faktur" />,
          detail: bills && (
            <CurrencyTotals totals={Object.fromEntries(sumMoney(bills).map(({ currency, minor }) => [currency, minor / 100]))} />
          ),
          note: "Neuhrazené přijaté faktury",
          href: "/invoices/received",
        }
      : {
          label: "Zaplaceno",
          icon: "tick",
          tone: "paid",
          count: <Count value={paidCount} failed={failed} />,
          detail: <CurrencyTotals totals={summary.paid_totals} />,
          note: "Částka včetně částečných úhrad",
          href: `/invoices?status=paid&${invoiceQuery}`,
        },
  ];
  return (
    <section aria-label="Souhrn pohledávek" className={o.metrics}>
      {metrics.map((metric) => (
        <article key={metric.label} className={o.metric} data-tone={metric.tone} title={metric.note}>
          <span className={o.metricIcon}>
            <Icon name={metric.icon} />
          </span>
          <div className={o.metricBody}>
            <Link className={o.metricLabel} href={metric.href}>
              {metric.label}
            </Link>
            <strong className={o.metricValue}>{metric.count}</strong>
            <div className={o.metricDetail}>{metric.detail}</div>
          </div>
        </article>
      ))}
      {failed ? (
        <div className={o.metricRetry}>
          <SectionError retry={retry}>
            Počty faktur se nepodařilo aktualizovat. Peněžní souhrny zůstávají
            dostupné.
          </SectionError>
        </div>
      ) : null}
    </section>
  );
}

const PERIODS: [DashboardPeriod, string][] = [
  [3, "Poslední 3 měsíce"],
  [6, "Posledních 6 měsíců"],
  [12, "Posledních 12 měsíců"],
  ["all", "Za celé období"],
];

export function PaymentTrendChart({
  data,
  statusReports,
  summary,
  paidCount,
  loading,
  failed,
  retry,
  currency,
  currencies,
  onCurrencyChange,
  period,
  onPeriodChange,
}: {
  data: Pick<InvoiceReport, "monthly"> | undefined;
  statusReports: DashboardStatusReports | undefined;
  summary: DashboardData;
  paidCount: number | undefined;
  loading: boolean;
  failed: boolean;
  retry: () => void;
  currency: string;
  currencies: string[];
  onCurrencyChange: (value: string) => void;
  period: DashboardPeriod;
  onPeriodChange: (value: DashboardPeriod) => void;
}) {
  const [values, setValues] = useState(false);
  const optionsRef = useRef<HTMLDetailsElement>(null);
  const rows = dashboardMonthlyStatuses(data, statusReports);
  const plotRows = dashboardTrendGroups(rows);
  const axis = dashboardAxis(Math.max(0, ...plotRows.map((row) => row.total)), currency);
  const share = loading ? null : dashboardPaidShare(summary, paidCount);
  const count = (value: number) => new Intl.NumberFormat("cs-CZ").format(value);
  const monthName = (value: string) =>
    /^\d{4}-\d{2}$/.test(value)
      ? new Intl.DateTimeFormat("cs-CZ", { month: "short" }).format(
          new Date(`${value}-15T12:00:00Z`),
        )
      : value;
  const periodSelect = (
    <select
      aria-label="Období grafu"
      value={period}
      onChange={(event) =>
        onPeriodChange(event.target.value === "all" ? "all" : (Number(event.target.value) as 3 | 6 | 12))
      }
    >
      {PERIODS.map(([value, label]) => (
        <option key={value} value={value}>{label}</option>
      ))}
    </select>
  );
  return (
    <section
      className={`${o.card} ${o.chart}`}
      aria-labelledby="dashboard-trend-heading"
      aria-busy={loading}
    >
      <header className={o.head}>
        <h2 id="dashboard-trend-heading">
          <Link href="/reports" title="Aktuální stav nezrušených faktur podle měsíce vystavení, včetně částečných úhrad.">Faktury v čase</Link>
        </h2>
        <div className={o.period}>{periodSelect}</div>
        <details ref={optionsRef} data-dashboard-popup className={o.options}>
          <summary aria-label="Nastavení grafu">
            <Icon name="more" />
          </summary>
          <div data-popup>
            <label>
              Měna grafu
              <select
                aria-label="Měna grafu"
                value={currency}
                onChange={(event) => onCurrencyChange(event.target.value)}
              >
                {currencies.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            {/* Takes over where the card is too narrow for the select in the heading. */}
            <label className={o.periodInMenu}>
              Období grafu
              {periodSelect}
            </label>
            <button
              type="button"
              onClick={() => {
                // The dialog returns focus to what opened it, and this button is about to hide.
                optionsRef.current?.querySelector("summary")?.focus();
                if (optionsRef.current) optionsRef.current.open = false;
                setValues(true);
              }}
            >
              Zobrazit hodnoty grafu
            </button>
          </div>
        </details>
      </header>
      {failed ? (
        <SectionError retry={retry}>
          Graf se nepodařilo načíst. Ostatní přehledy zůstávají dostupné.
        </SectionError>
      ) : loading ? (
        <div className={o.skeleton} role="status" aria-label="Načítání grafu" />
      ) : (
        <>
          {share && (
            <p className={o.share}>
              <strong>{share.percent} %</strong>{" "}
              <span>faktur uhrazeno ({count(share.paid)} z celkem {count(share.total)})</span>
            </p>
          )}
          {!rows.length ? (
            <div className={o.empty}>
              Ve zvoleném období a měně nejsou žádné faktury. Zkuste jiné období
              nebo měnu.
            </div>
          ) : (
            <>
              <div className={o.legend}>
                <span><i data-status="paid" />Uhrazeno</span>
                <span><i data-status="pending" />Čeká na splatnost</span>
                <span><i data-status="overdue" />Po splatnosti</span>
              </div>
              <div
                className={o.plot}
                aria-label={
                  plotRows === rows
                    ? "Měsíční částky faktur"
                    : "Částky faktur za celé období"
                }
              >
                <div className={o.axis} aria-hidden="true">
                  {axis.ticks.map((tick) => (
                    <span key={tick.value} style={{ bottom: `${(tick.value / axis.top) * 100}%` }}>
                      <em>{tick.label}</em>
                    </span>
                  ))}
                </div>
                <div className={o.months} data-count={plotRows.length}>
                  {plotRows.map((row, index) => (
                    <div
                      key={row.key}
                      className={o.month}
                      data-side={index < plotRows.length / 2 ? "left" : "right"}
                      data-latest={index === plotRows.length - 1 || undefined}
                      data-alternate={(plotRows.length - 1 - index) % 2 === 1 || undefined}
                      tabIndex={0}
                      aria-label={`${row.key}: vystaveno ${dashboardMoney(row.issued, currency)}, uhrazeno bez storen ${dashboardMoney(row.paid, currency)}, čeká na úhradu ${dashboardMoney(row.pending, currency)}, po splatnosti ${dashboardMoney(row.overdue, currency)}`}
                    >
                      <span className={o.tooltip} aria-hidden="true">
                        <strong>{row.key}</strong>
                        <span>Vystaveno: {dashboardMoney(row.issued, currency)}</span>
                        <span>Uhrazeno bez storen: {dashboardMoney(row.paid, currency)}</span>
                        <span>Čeká na splatnost: {dashboardMoney(row.pending, currency)}</span>
                        <span>Po splatnosti: {dashboardMoney(row.overdue, currency)}</span>
                      </span>
                      <div className={o.bar}>
                        {(["overdue", "pending", "paid"] as const).map((status) =>
                          row[status] > 0 ? (
                            <i key={status} data-status={status} style={{ height: `${(row[status] / axis.top) * 100}%` }} />
                          ) : null,
                        )}
                      </div>
                      <small title={row.key}>{monthName(row.key)}</small>
                    </div>
                  ))}
                </div>
              </div>
              <Modal open={values} onClose={() => setValues(false)} labelledBy="chart-values-heading" className={o.valuesDialog}>
                <div className={o.head}>
                  <h2 id="chart-values-heading">Hodnoty grafu v {currency}</h2>
                  <button type="button" className={o.close} aria-label="Zavřít" onClick={() => setValues(false)}><Icon name="close" /></button>
                </div>
                <p>Aktuální stav nezrušených faktur podle měsíce vystavení.</p>
                <div className={o.values} tabIndex={0} role="region" aria-labelledby="chart-values-heading">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Měsíc</th>
                      <th scope="col">Vystaveno</th>
                      <th scope="col">Uhrazeno v reportu</th>
                      <th scope="col">Uhrazeno bez storen</th>
                      <th scope="col">Čeká na splatnost</th>
                      <th scope="col">Po splatnosti</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.key}>
                        <th scope="row">{row.key}</th>
                        <td>{dashboardMoney(Number(row.issued), currency)}</td>
                        <td>{dashboardMoney(row.reportPaid, currency)}</td>
                        <td>{dashboardMoney(row.paid, currency)}</td>
                        <td>{dashboardMoney(row.pending, currency)}</td>
                        <td>{dashboardMoney(row.overdue, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </Modal>
            </>
          )}
        </>
      )}
    </section>
  );
}
