import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadCustomerHistory } from "./customer-history";
import { CustomerHistoryView } from "@/app/(workspace)/customers/[id]/customer-history-view";
import { canAccessPage } from "./role-access";

const id = "650e8400-e29b-41d4-a716-446655440000";
const event = { key: "1", day: "2026-11-20", invoice_id: id, number: "FV-1", currency: "CZK", amount: null, detail: null, state: null, follow_on: null };
const rows = [
  { ...event, kind: "followup", state: "promise", detail: "Interní dohoda", follow_on: "2026-12-01" },
  { ...event, kind: "reminder", detail: "overdue", state: "bounced" },
  { ...event, kind: "payment", amount: 1210.5, state: "manual" },
  { ...event, kind: "invoice", amount: 5000 },
];
const customer = { id, name: "Odběratel", ico: "25596641", email: null, balances: [{ currency: "CZK", total_invoiced: 5000, outstanding: 3789.5, overdue_amount: 3789.5 }] };
function identity(role = "accounting", timeline: unknown = { total: 51, currencies: ["CZK", "EUR"], rows }, found: unknown = customer) {
  const rpc = vi.fn((name: string) => name === "customer_balances"
    ? { eq: () => ({ maybeSingle: async () => ({ data: found, error: null }) }) }
    : Promise.resolve(timeline ? { data: timeline, error: null } : { data: null, error: { message: "missing" } }));
  return { user: { service: { rpc }, membership: { organization_id: "org", role } } as never, rpc };
}

it("shows amounts, readable states, links and the next page", async () => {
  const { user, rpc } = identity();
  const history = (await loadCustomerHistory(user, id, { currency: "CZK", page: "1" }))!;
  expect(rpc).toHaveBeenCalledWith("customer_timeline", { target_org: "org", target_customer: id, currency_filter: "CZK", page_number: 1 });
  const html = renderToStaticMarkup(<CustomerHistoryView id={id} history={history} />);
  for (const text of ["Příslib úhrady", "Interní dohoda", "Vráceno přijímajícím serverem", "Potvrzeno ručně", `/invoices/${id}#invoice-payments`, `/customers/${id}?currency=CZK&amp;page=2`])
    expect(html).toContain(text);
});
it("hides internal negotiation notes from a viewer, who may open the page", async () => {
  const history = (await loadCustomerHistory(identity("viewer").user, id, {}))!;
  expect(JSON.stringify(history)).not.toContain("Interní dohoda");
  expect(canAccessPage("viewer", `/customers/${id}`)).toBe(true);
  expect(canAccessPage("viewer", "/customers/new")).toBe(false);
  expect(canAccessPage("viewer", "/invoices/recurring")).toBe(false);
});
it("separates an unknown customer from an unreadable or empty history", async () => {
  expect(await loadCustomerHistory(identity("admin", undefined, null).user, id, {})).toBeNull();
  await expect(loadCustomerHistory(identity("admin", null).user, id, {})).rejects.toThrow();
  const { user, rpc } = identity("admin", { total: 0, currencies: [], rows: [] });
  const empty = (await loadCustomerHistory(user, id, { currency: "x'", page: "-4" }))!;
  expect(rpc).toHaveBeenCalledWith("customer_timeline", expect.objectContaining({ currency_filter: "", page_number: 1 }));
  expect(renderToStaticMarkup(<CustomerHistoryView id={id} history={empty} />)).toContain("zatím nemá žádné doklady");
});
