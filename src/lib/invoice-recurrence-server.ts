import "server-only";
import { createHash } from "node:crypto";
import type { RequestIdentity } from "./auth";
import type { Json } from "@/types/database";
import type { Invoice } from "@/types/invoice";
import { calculateCreation, draftFromDocument, emptyCreation, InvoiceCreationError, issuedDocument } from "./invoice-creation";
import { CREATION_COMPANY_FIELDS, creationSupplier } from "./invoice-creation-server";
import { InvoiceIssueError, issueCreation } from "./invoice-issue-server";
import { addDays, daysBetween, nextPeriod, type Recurrence, type RecurrenceSource, type RecurrenceTemplate } from "./invoice-recurrence";
import { todayInTimeZone } from "./reminders";

type Identity = Pick<RequestIdentity, "service" | "user" | "membership">;
const unavailable = () => new InvoiceCreationError("Opakované faktury se nepodařilo ověřit. Zkuste to znovu.", 503);
const changed = () => new InvoiceCreationError("Opakování se mezitím změnilo. Načtěte stránku znovu.", 409);

/** One fixed invoice id per recurrence and period: the primary key of invoices
 * prevents a second document after a double click, retry or second tab. */
export function recurrenceInvoiceId(recurrence: string, period: string) {
  const hex = createHash("sha256").update(`splatno-recurrence:${recurrence}:${period}`).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function supplierOf({ service, membership }: Identity) {
  const { data, error } = await service.from("organizations").select(CREATION_COMPANY_FIELDS).eq("id", membership.organization_id).single();
  if (error || !data) throw unavailable();
  return creationSupplier(data);
}

export async function listRecurrences(identity: Identity): Promise<Recurrence[]> {
  const org = identity.membership.organization_id;
  const [supplier, { data, error }] = await Promise.all([
    supplierOf(identity),
    identity.service.from("invoice_recurrences").select("*").eq("organization_id", org)
      .order("active", { ascending: false }).order("next_on").order("id").limit(500),
  ]);
  if (error || !data) throw unavailable();
  if (!data.length) return [];
  const { data: sources, error: sourceError } = await identity.service.from("invoices").select("id, invoice_number")
    .eq("organization_id", org).in("id", data.map((row) => row.source_invoice_id));
  if (sourceError || !sources) throw unavailable();
  const numbers = new Map(sources.map((row) => [row.id, row.invoice_number]));
  const today = todayInTimeZone();
  return data.map((row) => {
    const template = row.template as unknown as RecurrenceTemplate;
    let total: number | null = null;
    try {
      total = calculateCreation(template.items, supplier.vat_payer === true).gross;
    } catch {
      /* Shown as an amount that needs checking, never as zero. */
    }
    return {
      id: row.id,
      source: { id: row.source_invoice_id, number: numbers.get(row.source_invoice_id) ?? "—" },
      customer: template.customer.name,
      currency: template.currency,
      total,
      interval_months: row.interval_months,
      next_on: row.next_on,
      due_days: row.due_days,
      active: row.active,
      due: row.active && row.next_on <= today,
      last_invoice_id: row.last_invoice_id,
    };
  });
}

async function repeatableInvoice(identity: Identity, id: string) {
  const { data, error } = await identity.service.from("invoices").select("*")
    .eq("organization_id", identity.membership.organization_id).eq("id", id).maybeSingle();
  if (error) throw unavailable();
  const invoice = data as Invoice | null;
  const document = invoice && issuedDocument(invoice);
  if (!invoice || !document || document.kind || document.deposits?.length || invoice.status === "cancelled")
    throw new InvoiceCreationError("Opakovat lze jen běžnou fakturu vystavenou ve Splatnu, která není stornovaná.", 409);
  return { invoice, document };
}

/** Values for the setup form; an existing schedule is offered for editing. */
export async function recurrenceSource(identity: Identity, id: string): Promise<RecurrenceSource> {
  const { invoice, document } = await repeatableInvoice(identity, id);
  const { data: row, error } = await identity.service.from("invoice_recurrences").select("next_on, due_days, interval_months")
    .eq("organization_id", identity.membership.organization_id).eq("source_invoice_id", id).maybeSingle();
  if (error) throw unavailable();
  const today = todayInTimeZone();
  let next = nextPeriod(invoice.issue_date, 1, Number(invoice.issue_date.slice(8)));
  while (next < today) next = nextPeriod(next, 1, Number(invoice.issue_date.slice(8)));
  return {
    id,
    number: invoice.invoice_number,
    customer: invoice.counterparty_name,
    total: document.totals.gross,
    currency: invoice.currency,
    due_days: row?.due_days ?? Math.min(365, Math.max(0, daysBetween(invoice.issue_date, invoice.due_date))),
    next_on: row?.next_on ?? next,
    interval_months: row?.interval_months ?? 1,
    exists: Boolean(row),
  };
}

export async function saveRecurrence(
  identity: Identity,
  value: { source: string; interval_months: number; next_on: string; due_days: number },
) {
  const { invoice, document } = await repeatableInvoice(identity, value.source);
  const org = identity.membership.organization_id;
  const plan = {
    interval_months: value.interval_months,
    next_on: value.next_on,
    anchor_day: Number(value.next_on.slice(8)),
    due_days: value.due_days,
    active: true,
  };
  const { data: existing, error: readError } = await identity.service.from("invoice_recurrences").select("id, next_on")
    .eq("organization_id", org).eq("source_invoice_id", invoice.id).maybeSingle();
  if (readError) throw unavailable();
  // A period that is already waiting may stay in the past; a new one may not.
  if (value.next_on < todayInTimeZone() && value.next_on !== existing?.next_on)
    throw new InvoiceCreationError("Datum další faktury nesmí být v minulosti.");
  if (existing) {
    const { data, error } = await identity.service.from("invoice_recurrences").update(plan)
      .eq("organization_id", org).eq("id", existing.id).eq("next_on", existing.next_on).select("id");
    if (error) throw unavailable();
    if (!data.length) throw changed();
    return;
  }
  const { customer_id, customer, currency, payment_method, payment_account, items, public_note, internal_note } =
    draftFromDocument(document, emptyCreation(await supplierOf(identity), todayInTimeZone(), crypto.randomUUID()));
  const template: RecurrenceTemplate = {
    customer_id: invoice.customer_id || customer_id, customer, currency, payment_method, payment_account, items, public_note, internal_note,
  };
  const { error } = await identity.service.from("invoice_recurrences").insert({
    ...plan, organization_id: org, source_invoice_id: invoice.id, created_by: identity.user.id,
    template: template as unknown as Json,
  });
  if (error?.code === "23505") throw changed();
  if (error) throw unavailable();
}

async function readRecurrence(identity: Identity, id: string) {
  const { data, error } = await identity.service.from("invoice_recurrences").select("*")
    .eq("organization_id", identity.membership.organization_id).eq("id", id).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw new InvoiceCreationError("Opakování nebylo nalezeno.", 404);
  return data;
}

export async function setRecurrenceActive(identity: Identity, id: string, active: boolean) {
  await readRecurrence(identity, id);
  const { error } = await identity.service.from("invoice_recurrences").update({ active })
    .eq("organization_id", identity.membership.organization_id).eq("id", id);
  if (error) throw unavailable();
}

/** Moves on only from the period the user saw. False means somebody else moved it. */
async function advance(identity: Identity, row: { id: string; next_on: string; interval_months: number; anchor_day: number }, invoice?: string) {
  const { data, error } = await identity.service.from("invoice_recurrences")
    .update({ next_on: nextPeriod(row.next_on, row.interval_months, row.anchor_day), ...(invoice ? { last_invoice_id: invoice } : {}) })
    .eq("organization_id", identity.membership.organization_id).eq("id", row.id).eq("next_on", row.next_on).select("id");
  if (error) throw unavailable();
  return data.length > 0;
}

export async function skipRecurrence(identity: Identity, id: string, period: string) {
  const row = await readRecurrence(identity, id);
  if (row.next_on !== period || !(await advance(identity, row))) throw changed();
}

/** Issues the waiting period after the user's confirmation. Sends nothing. */
export async function issueRecurrence(identity: Identity, id: string, period: string, expectedTotal: number) {
  const row = await readRecurrence(identity, id);
  const invoiceId = recurrenceInvoiceId(row.id, period);
  const { data: stored, error } = await identity.service.from("invoices").select("id, invoice_number")
    .eq("organization_id", identity.membership.organization_id).eq("id", invoiceId).maybeSingle();
  if (error) throw unavailable();
  if (stored) {
    // The previous attempt issued the invoice but its answer was lost.
    if (row.next_on === period) await advance(identity, row, stored.id);
    return stored;
  }
  const today = todayInTimeZone();
  if (row.next_on !== period || !row.active) throw changed();
  if (period > today) throw new InvoiceCreationError("Toto období ještě nenastalo.", 409);
  const template = row.template as unknown as RecurrenceTemplate;
  const draft = {
    ...emptyCreation(await supplierOf(identity), today, invoiceId),
    ...template,
    tax_date: period,
    due_date: addDays(today, row.due_days),
    variable_symbol: "",
  };
  let invoice: { id: string; invoice_number: string };
  try {
    ({ invoice } = await issueCreation(identity, draft, { autoNumber: true, symbolFromNumber: true, expectedTotal }));
  } catch (cause) {
    if (cause instanceof InvoiceIssueError && cause.code === "total_mismatch")
      throw new InvoiceCreationError("Částka se od načtení změnila. Načtěte stránku znovu a zkontrolujte ji.", 409);
    throw cause;
  }
  await advance(identity, row, invoice.id);
  return { id: invoice.id, invoice_number: invoice.invoice_number };
}
