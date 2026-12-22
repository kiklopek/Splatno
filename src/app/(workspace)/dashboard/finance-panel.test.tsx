import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { FinanceSnapshot } from "@/lib/pilot/forecast";
import { FinanceView } from "./finance-panel";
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
const today = (over: Partial<FinanceSnapshot> = {}) => {
  const html = renderToStaticMarkup(<FinanceView snapshot={{ ...clean, ...over }} reload={async () => {}} />);
  return html.slice(html.indexOf("Co dnes vyřešit"), html.indexOf("</section>")).replaceAll("&nbsp;", " ");
};

it("says that nothing waits only when every source is verified", () => {
  expect(today()).toContain("Dnes není co řešit");
  for (const over of [{ recurring: null }, { accounts: [] }, { accounts: [{ ...account, current: false, reason: "Chybí výpis" }] }, { accounts: [{ ...account, closingMinor: null }] }])
    expect(today(over)).not.toContain("Dnes není co řešit");
  expect(today({ recurring: null })).toContain("nepodařilo ověřit");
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
  for (const text of ["Zkontrolovat výpisy (2)", "Vyřešit platby (3)", "Vystavit opakované faktury (1)", "po splatnosti (4)", "příslibem nebo sporem: 2", "/invoices/received?bill=bill", "splatné dnes"])
    expect(html).toContain(text);
  expect(html).not.toContain("bill=later");
});
it("keeps a long list of bills short but complete in count", () => {
  const html = today({ items: Array.from({ length: 5 }, (_, i) => item({ id: `b${i}`, direction: "out" })) });
  expect(html.match(/bill=b/g)).toHaveLength(3);
  expect(html).toContain("k úhradě (2)");
});
