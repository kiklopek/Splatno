import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { FinanceSnapshot } from "@/lib/pilot/forecast";
import { FinanceView } from "./finance-panel";
import { OutlookCard, TasksCard } from "./overview-cards";
import { bankBalance, financeTasks, outlook, shortfalls, summaryTasks, upcoming } from "./overview-model";
import { emptyDashboardData } from "@/lib/dashboard-summary";
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string | { pathname: string; query: Record<string, string> }; children: React.ReactNode }) => (
    <a href={typeof href === "string" ? href : `${href.pathname}?${new URLSearchParams(href.query)}`}>{children}</a>
  ),
}));

const item = (over: Partial<FinanceSnapshot["items"][number]>) => ({
  id: "a", direction: "in" as const, name: "Alfa", number: "FV-1", due: "2026-12-10", currency: "CZK",
  amount_minor: 100000, kind: null, follow_on: null, revision: 1, ...over,
});
const account = { account: "123/0100", currency: "CZK", reason: "Výpis ověřen", through: "2026-12-22", closingMinor: 500000, current: true };
const clean: FinanceSnapshot = {
  org: "org", day: "2026-12-22", checkedAt: "2026-12-22T10:00:00Z", items: [], openings: { CZK: 500000 },
  payments: 0, review: 0, recurring: 0, accounts: [account], editable: true,
};
const text = (node: React.ReactElement) => renderToStaticMarkup(node).replaceAll("&nbsp;", " ").replaceAll("\u00a0", " ");
const today = (over: Partial<FinanceSnapshot> = {}) =>
  text(<TasksCard tasks={financeTasks({ ...clean, ...over })} retry={() => {}} done="Vše ověřeno." />);

it("says that nothing waits only when every source is verified", () => {
  expect(today()).toContain("Dnes není co řešit");
  for (const over of [{ recurring: null }, { accounts: [] }, { accounts: [{ ...account, current: false, reason: "Chybí výpis" }] }, { accounts: [{ ...account, closingMinor: null }] }])
    expect(today(over)).not.toContain("Dnes není co řešit");
  expect(today({ recurring: null })).toContain("nepodařilo se ověřit");
  for (const node of [<TasksCard key="1" tasks={undefined} retry={() => {}} done="" />, <TasksCard key="2" tasks={undefined} failed retry={() => {}} done="" />])
    expect(text(node)).not.toContain("Dnes není co řešit");
});
it("links every task to the page where it can be solved", () => {
  const html = today({
    review: 2, payments: 3, recurring: 1,
    items: [
      item({ id: "late" }),
      item({ id: "promised", kind: "promise", follow_on: "2026-12-24" }),
      item({ id: "broken", kind: "promise", follow_on: "2026-12-20" }),
      item({ id: "dispute", kind: "dispute" }),
      item({ id: "today-in", due: "2026-12-22" }),
      item({ id: "bill", direction: "out", name: "Dodavatel", due: "2026-12-22" }),
      item({ id: "later", direction: "out", due: "2026-12-23" }),
    ],
  });
  for (const part of ["2 výpisy ke kontrole", "/invoices/payments", "3 platby bez faktury", "archive?scope=review", "1 opakovaná faktura", "/invoices/recurring", "Upomenout 2 faktury", "2 000 Kč", "po splatnosti bez dohody · další: 1 přislíbená, 1 sporná", "/reports/pilot", "/invoices/received?bill=bill", "dnes · Dodavatel", "1 000 Kč"])
    expect(html).toContain(part);
  expect(html).not.toContain("bill=later");
});
it("puts paying suppliers before a new statement and dates the old one", () => {
  const stale = { ...account, current: false, closingMinor: null, lastMinor: 48250000, through: "2026-12-21", reason: "Ověřte aktuálnost výpisu" };
  const snapshot = { ...clean, openings: {}, accounts: [stale], items: [item({ id: "bill", direction: "out" })] };
  const tasks = financeTasks(snapshot);
  expect(tasks.map((task) => task.key)).toEqual(["bills", "statement"]);
  expect(tasks[1]).toMatchObject({ title: "Nahrát nový výpis", note: expect.stringMatching(/^poslední je z 21/) });
  // The last verified balance is shown with its date, yet it never becomes an estimate.
  expect(bankBalance(snapshot)).toMatchObject({ minor: 48250000, note: expect.stringMatching(/^výpis z 21/) });
  expect(outlook(snapshot)).toMatchObject({ closing: null, missing: { text: "Nahrajte dnešní výpis" } });
});
it("warns about a shortfall in every currency and never next to an all-clear", () => {
  const eur = { ...account, account: "2", currency: "EUR", closingMinor: 100000 };
  const snapshot = { ...clean, accounts: [account, eur], openings: { CZK: 500000, EUR: 100000 }, items: [
    item({ id: "czk", direction: "out", due: "2026-12-28", amount_minor: 700000 }),
    item({ id: "eur", direction: "out", due: "2026-12-24", currency: "EUR", amount_minor: 250000 }),
  ] };
  const html = text(<TasksCard tasks={financeTasks(snapshot)} retry={() => {}} done="" />);
  expect(html).not.toContain("Dnes není co řešit");
  for (const part of ["Na účtu může chybět", "2 000 Kč", "1 500 €"]) expect(html).toContain(part);
  const card = text(<OutlookCard snapshot={snapshot} failed={false} retry={() => {}} />);
  expect(card).toContain("Zůstatek v EUR může 24");
  expect(shortfalls({ ...snapshot, payments: 1 })).toEqual([]);
});
it("says what the estimate leaves out", () => {
  const html = text(<OutlookCard snapshot={{ ...clean, items: [item({ id: "late" })] }} failed={false} retry={() => {}} />);
  expect(html).toContain("Počítá jen zadané doklady, bez 1 000 Kč po splatnosti nebo ve sporu.");
});
it("keeps overdue invoices visible when all are promised or disputed", () => {
  const [task] = financeTasks({ ...clean, items: [item({ kind: "promise", follow_on: "2026-12-24" })] });
  expect(task).toMatchObject({ title: "1 faktura po splatnosti", note: "1 přislíbená" });
});
it("sums several bills per currency without mixing currencies", () => {
  const html = today({ items: [
    ...Array.from({ length: 5 }, (_, i) => item({ id: `b${i}`, direction: "out" })),
    item({ id: "eur", direction: "out", currency: "EUR", amount_minor: 1050, due: "2026-12-22" }),
  ] });
  for (const part of ["Zaplatit 6 přijatých faktur", "z toho po splatnosti: 5", "5 000 Kč", "10,50 €"]) expect(html).toContain(part);
});
it("lists open work from the summary where finance data is not tracked", () => {
  const tasks = summaryTasks({ ...emptyDashboardData, overdue_count: 7, overdue_totals: { CZK: 320000.4 }, payments_needing_review: 1, ocr_pending_confirmation: 2 }, "to=2026-12-22");
  expect(tasks.map((task) => [task.title, task.href])).toEqual([
    ["7 faktur po splatnosti", "/invoices?status=overdue&to=2026-12-22"],
    ["1 platba bez faktury", "/invoices/payments/archive?scope=review"],
    ["2 doklady k potvrzení", "/invoices/import"],
  ]);
  expect(tasks[0].amounts).toEqual([{ currency: "CZK", minor: 32000040 }]);
  expect(summaryTasks(emptyDashboardData, "")).toEqual([]);
});
it("shows a bank balance only from known statements and dates it by the oldest one", () => {
  expect(bankBalance({ ...clean, accounts: [] })).toBeNull();
  expect(bankBalance({ ...clean, accounts: [account, { ...account, account: "2", closingMinor: null }] })?.minor).toBeNull();
  expect(bankBalance({ ...clean, accounts: [account, { ...account, account: "2", through: "2026-12-20" }, { ...account, currency: "EUR" }] }))
    .toMatchObject({ currency: "CZK", minor: 1000000, note: expect.stringMatching(/^nejstarší výpis z 20/), others: ["EUR"] });
});
it("never estimates a balance from missing statements or unresolved payments", () => {
  const items = [item({ id: "in", due: "2026-12-30" }), item({ id: "out", direction: "out", due: "2026-12-28", amount_minor: 700000 })];
  const known = outlook({ ...clean, items });
  expect(known).toMatchObject({ missing: null, closing: -100000, incoming: 100000, outgoing: 700000 });
  expect(text(<OutlookCard snapshot={{ ...clean, items }} failed={false} retry={() => {}} />)).toContain("klesnout pod nulu");
  for (const over of [{ payments: 1 }, { review: 1 }, { accounts: [] }, { openings: {}, accounts: [{ ...account, current: false }] }]) {
    const view = outlook({ ...clean, items, ...over });
    expect(view.missing).not.toBeNull();
    expect(view.closing).toBeNull();
    const html = text(<OutlookCard snapshot={{ ...clean, items, ...over }} failed={false} retry={() => {}} />);
    expect(html).toContain("Zůstatek zatím nejde odhadnout");
    expect(html).toContain("Přijde <b>1 000 Kč</b>");
    expect(html).not.toContain("odhad na");
  }
});
it("lists the next movements on the dates the outlook uses", () => {
  const snapshot = { ...clean, items: [
    item({ id: "today", direction: "out", due: "2026-12-22" }),
    item({ id: "late", due: "2026-12-01" }),
    item({ id: "dispute", due: "2026-12-24", kind: "dispute" }),
    item({ id: "promised", due: "2026-12-01", kind: "promise", follow_on: "2026-12-26" }),
    item({ id: "bill", direction: "out", due: "2026-12-24", name: "Dodavatel" }),
    item({ id: "eur", due: "2026-12-30", currency: "EUR" }),
    item({ id: "far", due: "2027-03-01" }),
  ] };
  const rows = upcoming(snapshot, 9);
  expect(rows.map((row) => row.href)).toEqual(["/invoices/received?bill=bill", "/invoices/promised", "/invoices/eur"]);
  expect(rows[1].note).toContain("přislíbená úhrada 26");
  expect(rows[2].amounts?.[0].currency).toBe("EUR");
  expect(upcoming(snapshot, 1)).toHaveLength(1);
  expect(upcoming(snapshot, -1)).toEqual([]);
  const html = text(<TasksCard tasks={[]} next={rows} retry={() => {}} done="" />);
  expect(html).toContain("Dnes není co řešit");
  expect(html).toContain("Nejbližší příjmy a platby");
  expect(text(<TasksCard tasks={undefined} next={rows} failed retry={() => {}} done="" />)).not.toContain("Nejbližší příjmy");
});
it("keeps accounts, scenarios and open items on the finance page", () => {
  const html = text(<FinanceView snapshot={{ ...clean, items: [item({})] }} reload={async () => {}} />);
  for (const part of ["Účty a poslední ověřené výpisy", "Scénář výhledu", "Co vstupuje do výhledu", "Otevřené doklady v CZK (1)", "+ Přidat závazek"]) expect(html).toContain(part);
});
