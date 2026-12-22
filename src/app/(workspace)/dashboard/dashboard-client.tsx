"use client";

import { ApiRequestError } from "@/lib/api-client";
import { ExactMoney } from "@/components/money-amount";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { useSmallMobile } from "@/components/layout/mobile-header-slot";
import { WorkspaceTopbar } from "@/components/layout/workspace-topbar";
import { AppFrame } from "@/components/layout/app-shell";
import { Icon } from "@/components/icons";
import { useRevalidateOnRevisit } from "@/lib/revalidate-on-revisit";
import { canManageInvoices } from "@/lib/role-access";
import { useAccessProfile } from "@/lib/use-access-role";
import { todayInTimeZone } from "@/lib/reminders";
import type { DashboardPageData } from "@/lib/dashboard-page-data";
import {
  DashboardKpiGrid,
  PaymentTrendChart,
  SectionError,
} from "./dashboard-widgets";
import { dashboardDate } from "./dashboard-presentation";
import { OutlookCard, TasksCard } from "./overview-cards";
import { financeTasks, plural, shortfalls, summaryTasks, upcoming } from "./overview-model";
import { useFinance } from "./use-finance";
import { DashboardReminderOverview as ReminderOverview } from "./dashboard-reminders";
import styles from "./dashboard-summary.module.css";
import o from "./overview.module.css";
import { emptyDashboardData } from "@/lib/dashboard-summary";
import {
  dashboardPeriodRange,
  dashboardRangeParams,
  type DashboardPeriod,
} from "@/lib/dashboard-period";

const statusLabel = {
  pending: "Čeká na úhradu",
  overdue: "Po splatnosti",
  paid: "Zaplaceno",
  cancelled: "Stornováno",
};

function useSnapshot(today: string, period: DashboardPeriod, initialData: DashboardPageData) {
  const range = dashboardPeriodRange(today, period);
  const params = dashboardRangeParams(range).toString();
  const key = `/api/dashboard?${params}`;
  const fallback =
    initialData.period?.from === range.from &&
    initialData.period?.to === range.to
      ? initialData
      : undefined;
  const revalidateOnRevisit = useRevalidateOnRevisit(key);
  const { data, error, mutate } = useSWR<DashboardPageData>(key, {
    fallbackData: fallback,
    revalidateOnMount: !fallback || revalidateOnRevisit,
    keepPreviousData: false,
    refreshInterval: 60_000,
    // Only transient read failures retry; permission failures must stay visible.
    shouldRetryOnError: (error: unknown) =>
      error instanceof ApiRequestError &&
      (error.status === 0 ||
        error.status === 408 ||
        error.status === 429 ||
        error.status >= 500),
    errorRetryCount: 2,
    errorRetryInterval: 1_500,
  });
  return { data, error, params, reload: () => { void mutate(); } };
}

const hourInPrague = (date: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      timeZone: "Europe/Prague",
    }).format(date),
  );

export function DashboardClient({
  initialData,
  initialNow,
  financeOrg,
}: {
  financeOrg?: string;
  initialData: DashboardPageData;
  initialNow?: string;
}) {
  const profile = useAccessProfile();
  const role = profile?.role ?? null;
  const canManage = canManageInvoices(role);
  const [now, setNow] = useState(() => new Date(initialNow ?? Date.now()));
  // A tab left open overnight must move to the new day. The server clock stays
  // the reference, so a wrong clock on the device does not change the date.
  useEffect(() => {
    const offset = initialNow ? Date.parse(initialNow) - Date.now() : 0;
    const update = () => {
      const next = new Date(Date.now() + offset);
      setNow((old) => (hourInPrague(old) === hourInPrague(next) && todayInTimeZone(old) === todayInTimeZone(next) ? old : next));
    };
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [initialNow]);
  useEffect(() => {
    const dismiss = (event: Event) => {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>(
        "details[data-dashboard-popup][open]",
      )) {
        if (event instanceof KeyboardEvent) {
          if (event.key !== "Escape") continue;
          menu.open = false;
          menu.querySelector("summary")?.focus();
        } else if (event.target instanceof Node && !menu.contains(event.target))
          menu.open = false;
      }
    };
    document.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, []);
  const [months, setMonths] = useState<DashboardPeriod>("all");
  const [currency, setCurrency] = useState("CZK");
  const today = todayInTimeZone(now);
  const hour = hourInPrague(now);
  const greeting =
    hour < 11 ? "Dobré ráno" : hour < 18 ? "Dobrý den" : "Dobrý večer";
  // Cards and tasks always describe everything that is open. Only the chart
  // follows the period, so a shorter period can never hide an overdue invoice.
  const {
    data: overall,
    error: summaryError,
    reload: reloadSummary,
    params: rangeParams,
  } = useSnapshot(today, "all", initialData);
  const {
    data: periodSummary,
    error: periodError,
    reload: reloadPeriod,
  } = useSnapshot(today, months, initialData);
  const summary = overall ?? emptyDashboardData;
  const finance = useFinance(financeOrg);
  const todo = finance.snapshot && financeTasks(finance.snapshot);
  const chart = periodSummary?.charts?.[currency];
  const report = chart ?? { monthly: [] };
  const statusReports = chart?.statuses ?? {
    paid: { monthly: [] },
    pending: { monthly: [] },
    overdue: { monthly: [] },
  };
  const currencies = [
    ...new Set(["CZK", currency, ...(periodSummary?.currencies ?? [])]),
  ].sort();

  const mobile = useSmallMobile();
  const fresh = overall?.invoice_count === 0;
  const short = !!finance.snapshot && shortfalls(finance.snapshot).length > 0;
  const chartCard = (
    <PaymentTrendChart
      key="chart"
      data={report}
      statusReports={statusReports}
      summary={periodSummary ?? emptyDashboardData}
      paidCount={periodSummary?.paid_invoice_count}
      loading={!periodSummary}
      failed={Boolean(periodError)}
      retry={reloadPeriod}
      currency={currency}
      currencies={currencies}
      onCurrencyChange={setCurrency}
      period={months}
      onPeriodChange={setMonths}
    />
  );
  const lead = financeOrg ? (
    <TasksCard
      key="lead"
      tasks={todo}
      next={finance.snapshot && todo && upcoming(finance.snapshot, Math.min(3, 6 - todo.length))}
      failed={finance.failed}
      retry={() => void finance.reload()}
      done="Výpisy, platby i splatnosti jsou v pořádku."
    />
  ) : canManage ? (
    <div key="lead" className={o.lead}>
      <TasksCard
        tasks={summaryTasks(summary, rangeParams)}
        retry={reloadSummary}
        done="Nic není po splatnosti a žádná platba ani doklad nečeká na kontrolu."
      />
      {!fresh && <RecentInvoices invoices={summary.recent} invoiceQuery={rangeParams} limit={3} />}
    </div>
  ) : (
    <RecentInvoices key="lead" invoices={summary.recent} invoiceQuery={rangeParams} />
  );
  const next = financeOrg ? (
    <OutlookCard key="next" snapshot={finance.snapshot} failed={finance.failed} retry={() => void finance.reload()} />
  ) : (
    <ReminderOverview key="next" summary={summary} canManage={canManage} today={today} />
  );
  return (
    <AppFrame
      layout="overview"
      topbar={mobile ? null : undefined}
      invoiceCount={summary.active_count}
      className={`content ${styles.page}`}
    >
      <header className={styles.heading}>
        <div>
          <p className={styles.date}>
            {new Intl.DateTimeFormat("cs-CZ", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone: "Europe/Prague",
            }).format(now)}
          </p>
          <h1>
            {greeting}
            {profile?.name ? `, ${profile.name}` : ""}!
          </h1>
          <p>
            {!overall ? (
              "Načítání přehledu…"
            ) : summary.active_count ? (
              <>
                {plural(summary.active_count, "faktura čeká", "faktury čekají", "faktur čeká")} na úplnou úhradu
                {summary.overdue_count
                  ? `, z toho ${summary.overdue_count} po splatnosti`
                  : ""}
                .
              </>
            ) : (
              "Nemáte žádné neuhrazené faktury."
            )}
          </p>
        </div>
      </header>
      {mobile && <WorkspaceTopbar />}
      {summaryError ? (
        <SectionError
          retry={reloadSummary}
        >
          Přehled se nepodařilo aktualizovat. Zkuste načtení zopakovat.
        </SectionError>
      ) : null}
      {overall ? (
        <>
          {fresh ? (
            <section className={styles.welcome}>
              <Icon name="document" />
              <div>
                <h2>Zatím nemáte žádné faktury</h2>
                <p>
                  {canManage
                    ? "Začněte první fakturou. Úkoly, příjmy a graf se doplní samy."
                    : "Jakmile firma přidá fakturu, uvidíte ji tady."}
                </p>
              </div>
              {canManage && (
                <nav aria-label="První faktura">
                  <Link className={styles.textLink} href="/invoices/create">Vystavit fakturu <Icon name="arrow-right" /></Link>
                  <Link className={styles.textLink} href="/invoices/import">Importovat fakturu <Icon name="arrow-right" /></Link>
                </nav>
              )}
            </section>
          ) : null}
          <DashboardKpiGrid
            invoiceQuery={rangeParams}
            summary={summary}
            total={overall.invoice_count}
            paidCount={overall.paid_invoice_count}
            failed={Boolean(summaryError)}
            retry={reloadSummary}
            finance={financeOrg ? finance : undefined}
          />
          <div className={o.board} data-fresh={fresh || undefined}>
            {/* On phones the 30-day outlook is the last card, unless money may run out. */}
            {fresh ? [lead, next] : mobile && financeOrg && !short ? [lead, chartCard, next] : [lead, next, chartCard]}
          </div>
        </>
      ) : !summaryError ? (
        <p role="status">Načítání přehledu…</p>
      ) : null}
    </AppFrame>
  );
}

function RecentInvoices({
  invoices,
  invoiceQuery,
  limit = 5,
}: {
  limit?: number;
  invoiceQuery: string;
  invoices: DashboardPageData["recent"];
}) {
  const router = useRouter();
  const preview = invoices.slice(0, limit);
  const badges = (invoice: DashboardPageData["recent"][number]) => {
    const partial =
      (invoice.status === "pending" || invoice.status === "overdue") &&
      Number(invoice.paid_amount) > 0;
    return (
      <span
        className={styles.statuses}
        title={`${statusLabel[invoice.status]}${partial ? " · Částečně uhrazeno" : ""}`}
      >
        <span className={styles.status} data-status={invoice.status}>
          {partial ? "Částečně uhrazeno" : statusLabel[invoice.status]}
        </span>
      </span>
    );
  };
  return (
    <section
      className={styles.card}
      aria-labelledby="dashboard-invoices-heading"
    >
      <header className={styles.cardHeader}>
        <div>
          <h2 id="dashboard-invoices-heading">Poslední faktury</h2>
        </div>
        <Link className={styles.textLink} href={`/invoices?${invoiceQuery}`}>
          Zobrazit všechny <Icon name="arrow-right" />
        </Link>
      </header>
      {!invoices.length ? (
        <div className={styles.emptyList}>
          Ve vybraném období nejsou žádné evidované faktury.
        </div>
      ) : (
        <>
          <div className={styles.invoiceTable}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Faktura</th>
                  <th scope="col">Odběratel</th>
                  <th scope="col">Částka</th>
                  <th scope="col">Splatnost</th>
                  <th scope="col">Stav</th>
                  <th scope="col">
                    <span className={styles.srOnly}>Akce</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {preview.map((invoice) => (
                  <tr
                    key={invoice.id}
                    onClick={(event) => {
                      if (window.getSelection()?.toString()) return;
                      if (
                        event.target instanceof Element &&
                        event.target.closest(
                          "a, button, input, select, textarea, summary, details",
                        )
                      )
                        return;
                      router.push(`/invoices/${invoice.id}`);
                    }}
                  >
                    <td
                      title={`Variabilní symbol: ${invoice.variable_symbol || "—"}`}
                    >
                      <Link href={`/invoices/${invoice.id}`}>
                        {invoice.invoice_number}
                      </Link>
                      <small>VS {invoice.variable_symbol || "—"}</small>
                      {/* Shown instead of the Odběratel column when the table is narrow. */}
                      <small className={styles.compactCustomer}>
                        {invoice.counterparty_name}
                      </small>
                    </td>
                    <td title={invoice.counterparty_email || undefined}>
                      <strong>{invoice.counterparty_name}</strong>
                      <small>{invoice.counterparty_email}</small>
                    </td>
                    <td className={styles.amount}>
                      <ExactMoney
                        value={Number(invoice.amount)}
                        currency={invoice.currency}
                      />
                    </td>
                    <td
                      title={`${invoice.reminders_sent}× upomínka`}
                      className={
                        invoice.status === "overdue"
                          ? styles.overdueDate
                          : undefined
                      }
                    >
                      {dashboardDate(invoice.due_date)}
                      <small>{invoice.reminders_sent}× upomínka</small>
                    </td>
                    <td>{badges(invoice)}</td>
                    <td>
                      <InvoiceActions
                        id={invoice.id}
                        number={invoice.invoice_number}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div
            className={styles.invoiceCards}
            role="list"
            aria-label="Poslední faktury"
          >
            {preview.slice(0, 3).map((invoice) => (
              <article
                className={styles.invoiceCard}
                key={invoice.id}
                role="listitem"
              >
                <header>
                  <Link href={`/invoices/${invoice.id}`}>
                    {invoice.invoice_number}
                  </Link>
                </header>
                <strong>{invoice.counterparty_name}</strong>
                <span>{invoice.counterparty_email}</span>
                <div className={styles.invoiceCardAmount}>
                  <ExactMoney
                    value={Number(invoice.amount)}
                    currency={invoice.currency}
                  />
                </div>
                <footer>
                  {invoice.reminders_sent > 0 && (
                    <span className={styles.invoiceCardReminders}>
                      {invoice.reminders_sent}× upomínka
                    </span>
                  )}
                </footer>
                <div className={styles.invoiceCardSide}>
                  {badges(invoice)}
                  <small>VS {invoice.variable_symbol || "—"}</small>
                  <span className={styles.invoiceCardDue}>
                    <span>Splatnost</span>
                    <time dateTime={invoice.due_date}>
                      {dashboardDate(invoice.due_date)}
                    </time>
                  </span>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function InvoiceActions({ id, number }: { id: string; number: string }) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(number);
      setNotice("Zkopírováno");
    } catch {
      setNotice("Číslo můžete označit a zkopírovat z řádku.");
    }
  }
  return (
    <details data-dashboard-popup className={styles.invoiceActions}>
      <summary aria-label={`Akce faktury ${number}`}>
        <Icon name="more" />
      </summary>
      <div data-popup>
        <Link href={`/invoices/${id}`}>Otevřít detail faktury</Link>
        <button type="button" onClick={() => void copy()}>
          Kopírovat číslo faktury
        </button>
        {notice ? <span role="status">{notice}</span> : null}
      </div>
    </details>
  );
}
