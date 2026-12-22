import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixture, supplier } from "@/test/invoice-creation-fixtures";
import { creationDocument, creationInput } from "./invoice-creation";
import { addDays, nextPeriod } from "./invoice-recurrence";

vi.mock("server-only", () => ({}));
const issue = vi.hoisted(() => vi.fn());
vi.mock("./invoice-issue-server", async () => {
  const { InvoiceCreationError } = await import("./invoice-creation");
  class InvoiceIssueError extends InvoiceCreationError {
    constructor(message: string, status: number, readonly code: string) { super(message, status); }
  }
  return { InvoiceIssueError, issueCreation: issue };
});
vi.mock("./reminders", () => ({ todayInTimeZone: () => "2027-02-28" }));
import { issueRecurrence, listRecurrences, recurrenceInvoiceId, saveRecurrence, setRecurrenceActive, skipRecurrence } from "./invoice-recurrence-server";

type Row = Record<string, unknown>;
const source = "550e8400-e29b-41d4-a716-446655440000";
let tables: Record<string, Row[]>;
let broken = "";
/** Small in-memory table with the filters used here, organization included. */
function from(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let action: (() => Row[]) | null = null;
  const matching = () => tables[table].filter((row) => filters.every((f) => f(row)));
  const result = () => (broken === table ? { data: null, error: { message: "down" } } : { data: action ? action() : matching(), error: null });
  const query = {
    select: () => query, order: () => query, limit: () => query,
    eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
    in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return query; },
    update: (patch: Row) => { action = () => matching().map((row) => Object.assign(row, patch)); return query; },
    insert: (row: Row) => { action = () => { tables[table].push({ id: "rec-1", last_invoice_id: null, ...row }); return []; }; return query; },
    maybeSingle: async () => { const { data, error } = result(); return { data: data?.[0] ? { ...data[0] } : null, error }; },
    single: async () => query.maybeSingle(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
  };
  return query;
}
const identity = { service: { from }, user: { id: "actor" }, membership: { organization_id: "org", role: "accounting" } } as never;
const foreign = { service: { from }, user: { id: "actor" }, membership: { organization_id: "other", role: "admin" } } as never;
const plan = { source, interval_months: 1, next_on: "2027-02-28", due_days: 14 };
const recurrence = () => tables.invoice_recurrences[0];

beforeEach(() => {
  broken = "";
  const company = { ...supplier, registered_address: supplier.address };
  tables = {
    organizations: [{ id: "org", ...company }, { id: "other", ...company }],
    invoices: [{ id: source, organization_id: "org", status: "paid", customer_id: "c1", ...creationInput(creationDocument(fixture(), supplier)) }],
    invoice_recurrences: [],
  };
  issue.mockReset().mockImplementation(async (_identity: unknown, draft: Row) => {
    const invoice = { id: draft.request_id, organization_id: "org", invoice_number: "FV-2027-000001" };
    tables.invoices.push(invoice);
    return { invoice, replayed: false };
  });
});

describe("recurring invoices", () => {
  it("keeps the anchor day across short months, leap years and year ends", () => {
    expect(nextPeriod("2027-01-31", 1, 31)).toBe("2027-02-28");
    expect(nextPeriod("2027-02-28", 1, 31)).toBe("2027-03-31");
    expect(nextPeriod("2028-01-30", 1, 30)).toBe("2028-02-29");
    expect(nextPeriod("2027-11-30", 3, 30)).toBe("2028-02-29");
    expect(addDays("2027-12-25", 14)).toBe("2028-01-08");
  });
  it("derives a stable valid id for each period", () => {
    const id = recurrenceInvoiceId("rec-1", "2027-02-28");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(recurrenceInvoiceId("rec-1", "2027-02-28")).toBe(id);
    expect(recurrenceInvoiceId("rec-1", "2027-03-28")).not.toBe(id);
  });
  it("saves only an ordinary issued invoice of the same organization", async () => {
    await expect(saveRecurrence(foreign, plan)).rejects.toMatchObject({ status: 409 });
    await expect(saveRecurrence(identity, { ...plan, next_on: "2027-02-27" })).rejects.toThrow("minulosti");
    tables.invoices[0].status = "cancelled";
    await expect(saveRecurrence(identity, plan)).rejects.toMatchObject({ status: 409 });
    tables.invoices[0] = { ...tables.invoices[0], status: "paid", ...creationInput(creationDocument({ ...fixture(), kind: "deposit" }, supplier)) };
    await expect(saveRecurrence(identity, plan)).rejects.toMatchObject({ status: 409 });
    expect(tables.invoice_recurrences).toHaveLength(0);
  });
  it("issues one invoice per period with a new number and dates, then moves on", async () => {
    await saveRecurrence(identity, plan);
    expect(await listRecurrences(identity)).toMatchObject([{ total: 60500, due: true, source: { number: "FV-2026-000027" } }]);
    expect(await listRecurrences(foreign)).toEqual([]);
    const first = await issueRecurrence(identity, "rec-1", "2027-02-28", 60500);
    expect(issue).toHaveBeenCalledWith(identity, expect.objectContaining({
      request_id: first.id, customer_id: "c1", invoice_number: "", variable_symbol: "",
      issue_date: "2027-02-28", tax_date: "2027-02-28", due_date: "2027-03-14",
    }), { autoNumber: true, symbolFromNumber: true, expectedTotal: 60500 });
    expect(recurrence()).toMatchObject({ next_on: "2027-03-28", last_invoice_id: first.id });
    // A repeated click for the same period returns the same document.
    expect((await issueRecurrence(identity, "rec-1", "2027-02-28", 60500)).id).toBe(first.id);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(recurrence().next_on).toBe("2027-03-28");
    await expect(issueRecurrence(identity, "rec-1", "2027-03-28", 60500)).rejects.toThrow("nenastalo");
  });
  it("recovers when the invoice was issued but the schedule did not move", async () => {
    await saveRecurrence(identity, plan);
    const id = recurrenceInvoiceId("rec-1", "2027-02-28");
    tables.invoices.push({ id, organization_id: "org", invoice_number: "FV-2027-000001" });
    expect(await issueRecurrence(identity, "rec-1", "2027-02-28", 60500)).toMatchObject({ id });
    expect(issue).not.toHaveBeenCalled();
    expect(recurrence()).toMatchObject({ next_on: "2027-03-28", last_invoice_id: id });
  });
  it("does not issue paused, foreign or already changed periods and keeps the period after a failure", async () => {
    await saveRecurrence(identity, plan);
    await expect(issueRecurrence(foreign, "rec-1", "2027-02-28", 60500)).rejects.toMatchObject({ status: 404 });
    await expect(issueRecurrence(identity, "rec-1", "2027-01-28", 60500)).rejects.toMatchObject({ status: 409 });
    await setRecurrenceActive(identity, "rec-1", false);
    await expect(issueRecurrence(identity, "rec-1", "2027-02-28", 60500)).rejects.toMatchObject({ status: 409 });
    expect(issue).not.toHaveBeenCalled();
    await setRecurrenceActive(identity, "rec-1", true);
    issue.mockRejectedValueOnce(new Error("down"));
    await expect(issueRecurrence(identity, "rec-1", "2027-02-28", 60500)).rejects.toThrow("down");
    expect(recurrence().next_on).toBe("2027-02-28");
  });
  it("skips only the period the user saw and edits one schedule per invoice", async () => {
    await saveRecurrence(identity, plan);
    await skipRecurrence(identity, "rec-1", "2027-02-28");
    await expect(skipRecurrence(identity, "rec-1", "2027-02-28")).rejects.toMatchObject({ status: 409 });
    expect(recurrence().next_on).toBe("2027-03-28");
    await saveRecurrence(identity, { ...plan, interval_months: 3, next_on: "2027-04-30" });
    expect(tables.invoice_recurrences).toHaveLength(1);
    expect(recurrence()).toMatchObject({ interval_months: 3, anchor_day: 30, next_on: "2027-04-30" });
  });
  it("reports a failed read instead of an empty list", async () => {
    broken = "invoice_recurrences";
    await expect(listRecurrences(identity)).rejects.toMatchObject({ status: 503 });
  });
});
