import type { IconName } from "@/components/icons";
import type { DashboardData } from "@/lib/dashboard-summary";
import { forecast, type CashItem, type FinanceSnapshot } from "@/lib/pilot/forecast";

export type Money = { minor: number; currency: string };
export type Task = {
  key: string;
  tone: "alert" | "warn" | "todo" | "out";
  icon: IconName;
  title: string;
  note?: string;
  amounts?: Money[];
  href: string;
};

/** Whole crowns stay short; anything with a remainder keeps both decimals. */
export function shortMoney({ minor, currency }: Money) {
  const digits = minor % 100 ? 2 : 0;
  return new Intl.NumberFormat("cs-CZ", {
    style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(minor / 100);
}
export const shortDate = (day: string) =>
  new Date(day + "T12:00:00Z").toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", timeZone: "Europe/Prague" });

export const plural = (n: number, one: string, few: string, many: string) =>
  `${new Intl.NumberFormat("cs-CZ").format(n)} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;

/** Totals per currency, CZK first. Currencies are never added together. */
export function sumMoney(rows: Pick<CashItem, "amount_minor" | "currency">[]): Money[] {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amount_minor);
  return [...totals]
    .map(([currency, minor]) => ({ currency, minor }))
    .sort((a, b) => Number(b.currency === "CZK") - Number(a.currency === "CZK") || a.currency.localeCompare(b.currency));
}

const overdueTitle = (n: number) => `${plural(n, "faktura", "faktury", "faktur")} po splatnosti`;
const unverifiedAccounts = (snapshot: FinanceSnapshot) =>
  snapshot.accounts.filter((account) => !account.current || account.closingMinor === null);

const outdated = (account: FinanceSnapshot["accounts"][number], day: string) =>
  account.reason === "Ověřte aktuálnost výpisu" && !!account.through && account.through < day;

/** What blocks an estimate in one currency; null when every source is verified. */
function missingFor(snapshot: FinanceSnapshot, currency: string, opening: number | null | undefined) {
  const unverified = unverifiedAccounts(snapshot).filter((account) => account.currency === currency);
  if (!snapshot.accounts.length) return { text: "Doplňte bankovní účet", href: "/settings" };
  if (opening == null || unverified.length)
    return { text: unverified.length && unverified.every((account) => outdated(account, snapshot.day)) ? "Nahrajte dnešní výpis" : "Doplňte výpis", href: "/invoices/payments" };
  if (snapshot.review) return { text: "Zkontrolujte výpisy", href: "/invoices/payments" };
  if (snapshot.payments) return { text: "Přiřaďte platby bez faktury", href: "/invoices/payments/archive?scope=review" };
  return null;
}

/** Every currency whose verified outlook drops below zero: the first such day and the lowest balance. */
export function shortfalls(snapshot: FinanceSnapshot) {
  return Object.entries(forecast(snapshot.day, snapshot.items, snapshot.openings, "expected"))
    .flatMap(([currency, plan]) => {
      const first = missingFor(snapshot, currency, plan.opening) ? undefined : plan.days.find((day) => day.balance! < 0);
      return first ? [{ currency, date: first.date, low: Math.min(...plan.days.map((day) => day.balance!)) }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency));
}

/** Links to existing pages only. Nothing here changes money or sends messages. */
export function financeTasks(snapshot: FinanceSnapshot): Task[] {
  const { items, day, review, payments, recurring, accounts } = snapshot;
  const tasks: Task[] = [];
  const unverified = unverifiedAccounts(snapshot);
  for (const { currency, date, low } of shortfalls(snapshot))
    tasks.push({ key: `short-${currency}`, tone: "alert", icon: "bank", title: "Na účtu může chybět", note: `od ${shortDate(date)} · podle zadaných příjmů a plateb`, amounts: [{ minor: -low, currency }], href: "/reports/finance" });

  const bills = items.filter((row) => row.direction === "out" && row.due <= day).sort((a, b) => a.due.localeCompare(b.due));
  if (bills.length === 1)
    tasks.push({
      key: "bills", tone: "alert", icon: "file-invoice", title: "Zaplatit dodavateli",
      note: `${bills[0].due === day ? "dnes" : `splatné ${shortDate(bills[0].due)}`} · ${bills[0].name}`,
      amounts: sumMoney(bills), href: `/invoices/received?bill=${encodeURIComponent(bills[0].id)}`,
    });
  if (bills.length > 1) {
    const late = bills.filter((row) => row.due < day).length;
    tasks.push({
      key: "bills", tone: "alert", icon: "file-invoice", title: `Zaplatit ${plural(bills.length, "přijatou fakturu", "přijaté faktury", "přijatých faktur")}`,
      note: late ? `z toho po splatnosti: ${late}` : "splatné dnes", amounts: sumMoney(bills), href: "/invoices/received",
    });
  }

  if (!accounts.length)
    tasks.push({ key: "account", tone: "warn", icon: "bank", title: "Doplnit bankovní účet", note: "bez něj nejde ověřit zůstatek", href: "/settings" });
  if (unverified.length === 1)
    tasks.push({ key: "statement", tone: "warn", icon: "statement", title: "Nahrát nový výpis", note: `${outdated(unverified[0], day) ? `poslední je z ${shortDate(unverified[0].through!)}` : unverified[0].reason} · ${unverified[0].account} · ${unverified[0].currency}`, href: "/invoices/payments" });
  if (unverified.length > 1)
    tasks.push({ key: "statement", tone: "warn", icon: "statement", title: `Nahrát nové výpisy (${unverified.length})`, note: unverified.map((a) => `${a.account} ${a.currency}`).join(", "), href: "/invoices/payments" });

  const late = items.filter((row) => row.direction === "in" && row.due < day);
  if (late.length) {
    const isPromised = (row: CashItem) => row.kind === "promise" && !!row.follow_on && row.follow_on >= day;
    const promised = late.filter(isPromised).length;
    const disputed = late.filter((row) => row.kind === "dispute").length;
    const open = late.filter((row) => !isPromised(row) && row.kind !== "dispute");
    const agreed = [promised && plural(promised, "přislíbená", "přislíbené", "přislíbených"), disputed && plural(disputed, "sporná", "sporné", "sporných")].filter(Boolean).join(", ");
    tasks.push({
      key: "overdue", tone: "alert", icon: "clock",
      title: open.length ? `Upomenout ${plural(open.length, "fakturu", "faktury", "faktur")}` : overdueTitle(late.length),
      note: open.length ? `po splatnosti bez dohody${agreed ? ` · další: ${agreed}` : ""}` : agreed,
      amounts: sumMoney(open.length ? open : late), href: "/reports/pilot",
    });
  }
  if (payments > 0)
    tasks.push({ key: "payments", tone: "warn", icon: "payment-card", title: `${plural(payments, "platba", "platby", "plateb")} bez faktury`, note: "přiřadit ručně", href: "/invoices/payments/archive?scope=review" });
  if (review > 0)
    tasks.push({ key: "review", tone: "warn", icon: "statement", title: `${plural(review, "výpis", "výpisy", "výpisů")} ke kontrole`, note: "zkontrolovat před zaúčtováním", href: "/invoices/payments" });
  if (recurring === null)
    tasks.push({ key: "recurring", tone: "warn", icon: "calendar", title: "Opakované faktury", note: "nepodařilo se ověřit", href: "/invoices/recurring" });
  else if (recurring > 0)
    tasks.push({ key: "recurring", tone: "todo", icon: "calendar", title: plural(recurring, "opakovaná faktura", "opakované faktury", "opakovaných faktur"), note: "vystavit dnes", href: "/invoices/recurring" });
  return tasks;
}

/** The next expected movements after today, on the same dates as the 30-day outlook. */
export function upcoming(snapshot: FinanceSnapshot, limit: number): Task[] {
  return Object.values(forecast(snapshot.day, snapshot.items, snapshot.openings, "expected"))
    .flatMap((plan) => plan.days.slice(1).flatMap((day) => day.items.map((item) => ({ date: day.date, item }))))
    .sort((a, b) => a.date.localeCompare(b.date) || b.item.amount_minor - a.item.amount_minor)
    .slice(0, Math.max(0, limit))
    .map(({ date, item }) => {
      const incoming = item.direction === "in";
      return {
        key: `${item.direction}-${item.id}`, tone: incoming ? "todo" : "out", icon: incoming ? "banknote" : "file-invoice", title: item.name,
        note: `${incoming ? (item.kind === "promise" ? "přislíbená úhrada" : "má zaplatit") : "máte zaplatit"} ${shortDate(date)}`,
        amounts: sumMoney([item]),
        href: incoming ? `/invoices/${encodeURIComponent(item.id)}` : `/invoices/received?bill=${encodeURIComponent(item.id)}`,
      };
    });
}

/** The same list for organisations without the finance snapshot. */
export function summaryTasks(summary: DashboardData, invoiceQuery: string): Task[] {
  const tasks: Task[] = [];
  if (summary.overdue_count > 0)
    tasks.push({
      key: "overdue", tone: "alert", icon: "clock", title: overdueTitle(summary.overdue_count), note: "zbývá uhradit",
      amounts: sumMoney(Object.entries(summary.overdue_totals).map(([currency, value]) => ({ currency, amount_minor: Math.round(Number(value) * 100) }))),
      href: `/invoices?status=overdue&${invoiceQuery}`,
    });
  if (summary.payments_needing_review > 0)
    tasks.push({ key: "payments", tone: "warn", icon: "payment-card", title: `${plural(summary.payments_needing_review, "platba", "platby", "plateb")} bez faktury`, note: "přiřadit ručně", href: "/invoices/payments/archive?scope=review" });
  if (summary.ocr_pending_confirmation > 0)
    tasks.push({ key: "ocr", tone: "todo", icon: "document", title: `${plural(summary.ocr_pending_confirmation, "doklad", "doklady", "dokladů")} k potvrzení`, note: "zkontrolovat načtené údaje", href: "/invoices/import" });
  return tasks;
}

const mainCurrency = (codes: string[]) => (codes.includes("CZK") ? "CZK" : [...codes].sort()[0]);

const known = (account: FinanceSnapshot["accounts"][number]) => account.closingMinor ?? account.lastMinor ?? null;
/** Last known balance with the date it is valid for; null when any account is unknown. */
export function bankBalance({ accounts }: FinanceSnapshot) {
  if (!accounts.length) return null;
  const currency = mainCurrency(accounts.map((account) => account.currency));
  const own = accounts.filter((account) => account.currency === currency);
  const through = own.map((account) => account.through).filter((day): day is string => !!day).sort();
  return {
    currency,
    minor: own.some((account) => known(account) === null) ? null : own.reduce((sum, account) => sum + known(account)!, 0),
    note: through.length < own.length ? "chybí výpis" : `${through[0] === through.at(-1) ? "výpis" : "nejstarší výpis"} z ${shortDate(through[0])}`,
    others: [...new Set(accounts.map((account) => account.currency))].filter((code) => code !== currency).sort(),
  };
}

/** The balance is estimated only from verified statements with nothing unresolved. */
export function outlook(snapshot: FinanceSnapshot) {
  const plans = forecast(snapshot.day, snapshot.items, snapshot.openings, "expected");
  const codes = [...new Set([...Object.keys(plans), ...snapshot.accounts.map((account) => account.currency)])];
  const currency = codes.length ? mainCurrency(codes) : "CZK";
  const plan = plans[currency];
  const missing = missingFor(snapshot, currency, plan?.opening);
  return {
    currency, missing,
    incoming: plan?.incoming ?? 0,
    outgoing: plan?.outgoing ?? 0,
    closing: missing ? null : plan!.closing,
    days: missing ? [] : plan!.days.map((day) => ({ date: day.date, balance: day.balance! })),
    /** Overdue without a valid promise, or disputed: real claims the estimate leaves out. */
    excluded: sumMoney(plan?.excluded ?? [])[0] ?? null,
    until: plan?.days[29].date ?? null,
    others: codes.filter((code) => code !== currency).sort(),
  };
}
