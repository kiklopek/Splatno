import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
export const NOW = "2026-10-19T08:00:00.000Z";
export async function fixtures(sourceRoot, scenario = "normal") {
  const imp = (p) => import(pathToFileURL(resolve(sourceRoot, p)).href);
  const [dash, report, invoice, sub] = await Promise.all([
    imp("scripts/dashboard-design-fixtures.mjs"),
    imp("scripts/reports-design-fixtures.mjs"),
    imp("scripts/invoices-design-fixtures.mjs"),
    imp("scripts/subscription-design-fixtures.mjs"),
  ]);
  const neutralize = (value) => {
    if (Array.isArray(value)) return value.map(neutralize);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        ["counterparty_name", "customer_name"].includes(k)
          ? "Ukázkový odběratel s.r.o."
          : k === "customers" && Array.isArray(v) && typeof v[0] === "string"
            ? v.map((_, i) => `Ukázkový odběratel ${i + 1}`)
            : // any list of customers/debtors (incl. customer_concentration on reports)
              /customer|debtor/.test(k) && Array.isArray(v)
              ? v.map((x, i) =>
                  typeof x === "object"
                    ? { ...neutralize(x), name: `Ukázkový odběratel ${i + 1}` }
                    : x,
                )
              : neutralize(v),
      ]),
    );
  };
  const empty = scenario === "empty",
    stress = scenario === "stress",
    viewer = scenario === "viewer";
  const supplier = {
    name: "Ukázková firma s.r.o.",
    ico: "12345678",
    dic: "CZ12345678",
    address: "Ukázková 1, Praha",
    registered_address: "Ukázková 1, Praha",
    operating_address: "",
    data_box_id: "",
    phone: "",
    email: "demo@example.invalid",
    vat_payer: scenario !== "nonvat",
    bank_account_czk: "123456789/0100",
    bank_account_eur: "",
    bank_accounts: [],
    logo_path: null,
    revision: 1,
  };
  const rows = invoice.invoiceRows.map((r, i) => ({
    ...r,
    counterparty_name: stress
      ? "Mezinárodní společnost s velmi dlouhým obchodním názvem bez možnosti zkrácení ".repeat(
          2,
        )
      : `Ukázkový odběratel ${i + 1} s.r.o.`,
    counterparty_email: `kontakt${i + 1}@example.invalid`,
    file_url: null,
    ...(stress
      ? {
          amount: 999999999999.99,
          invoice_number: "FV-2026-NEOBVYKLE-DLOUHE-CISLO-1234567890",
        }
      : {}),
  }));
  const list = invoice.invoicePage(
    undefined,
    empty ? "empty" : viewer ? "viewer" : "normal",
    rows,
  );
  const customers = {
    can_manage: !viewer,
    customers: empty
      ? []
      : rows.map((r, i) => ({
          id: String(i + 1),
          name: r.counterparty_name,
          ico: "12345678",
          dic: "CZ12345678",
          address: "Ukázková ulice 123, Praha 110 00",
          email: stress
            ? "velmi.dlouha.kontaktni.adresa.pro.overeni.zalamovani@example.invalid"
            : r.counterparty_email,
          phone: "+420 777 123 456",
          notes: null,
          total_invoiced: r.amount,
          outstanding:
            i === 0 ? r.amount : Math.max(0, r.amount - r.paid_amount),
          overdue_amount: i < 3 ? r.amount : 0,
          overdue_count: i < 3 ? 1 : 0,
          invoice_count: i + 1,
          balances: [{ currency: "CZK", total_invoiced: r.amount, outstanding: i === 0 ? r.amount : Math.max(0, r.amount - r.paid_amount), overdue_amount: i < 3 ? r.amount : 0 }],
          last_invoice_date: r.issue_date,
          reminder_policy_name: i % 2 ? "Standardní upomínky" : null,
        })),
  };
  const summary = neutralize(
    dash.scenarioSummary(empty ? "empty" : stress ? "stress" : "normal"),
  );
  const detail = neutralize(dash.scenarioInvoiceDetail(dash.invoices[0].id));
  detail.invoice = {
    ...rows[0],
    reminder_policy: { name: "Standardní" },
    ...(scenario === "paid"
      ? { status: "paid", paid_amount: rows[0].amount }
      : {}),
  };
  detail.payments = [];
  detail.can_manage = !viewer;
  if (empty) {
    detail.reminders = [];
    detail.events = [];
  }
  const policy = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Standardní",
    is_default: true,
    days_from_due: [-3, 0, 7, 14],
    archived_at: null,
  };
  const templates = Object.fromEntries(
    ["before_due", "on_due", "overdue", "escalation"].map((stage) => [
      stage,
      {
        subject: "Faktura {{invoice_number}}",
        body: "Dobrý den, připomínáme fakturu {{invoice_number}} v částce {{amount}} {{currency}}.",
        reply_to: null,
        cc: [],
      },
    ]),
  );
  const reminder = {
    settings: {
      active: false,
      days: policy.days_from_due,
      templates,
      last_change: null,
    },
    company: supplier,
    policies: [policy],
    operations: {
      can_run: !viewer,
      upcoming: empty
        ? []
        : rows
            .slice(0, 4)
            .map((r) => ({ ...r, next_reminder_at: "2026-10-20T08:00:00Z" })),
      failed: [],
      recent: [],
      automation_run: null,
    },
  };
  const settings = {
    company: supplier,
    bank_accounts: [],
    draft_scope: "audit:synthetic",
    members: [
      {
        id: "audit-user",
        email: "demo@example.invalid",
        role: "admin",
        active: true,
        current: true,
        created_at: NOW,
      },
    ],
    access_events: [],
    current_role: viewer ? "viewer" : "admin",
    registration_path: null,
    support_sessions: [],
  };
  const payments = {
    payments: empty
      ? []
      : rows.slice(0, 4).map((r, i) => ({
          id: "payment-" + i,
          external_id: "AUDIT-" + i,
          booked_on: "2026-10-18",
          amount: r.amount,
          currency: "CZK",
          variable_symbol: r.variable_symbol,
          counterparty_name: r.counterparty_name,
          match_status: i ? "unmatched" : "matched",
          source: "bank_import",
          invoice_id: i ? null : r.id,
          invoices: i
            ? null
            : {
                invoice_number: r.invoice_number,
                counterparty_name: r.counterparty_name,
              },
          allocations: [],
        })),
    open_invoices: rows.map((r) => ({ ...r })),
    can_manage: !viewer,
    gpc_enabled: true,
    runtime_mode: "production-database",
    assistance_flags: {
      mode: "off",
      memory: false,
      reevaluation: false,
      camt: false,
    },
  };
  const billing = sub.subscriptionFixture(
    empty ? "missing" : viewer ? "readonly" : "active",
  );
  const reports = neutralize(
    report.reportsFixture(empty ? "empty" : "populated"),
  );
  const notifications = {
    items: empty
      ? []
      : [
          {
            id: "audit-notification",
            type: "invoice_overdue",
            title: "Faktura po splatnosti",
            message: "Ukázková faktura čeká na úhradu.",
            created_at: NOW,
            read_at: null,
            href: "/invoices",
          },
        ],
    unread_count: empty ? 0 : 1,
    total: empty ? 0 : 1,
    has_more: false,
    through: NOW,
    next_cursor: null,
  };
  // Pilot pages: finance, received and recurring invoices, history, daily check.
  const long = stress ? "Mezinárodní dodavatelská společnost s velmi dlouhým obchodním názvem a.s." : "Ukázkový dodavatel s.r.o.";
  const minor = stress ? 99999999999 : 1249000;
  const cash = (id, direction, due, extra = {}) => ({ id, direction, name: long, number: `2026/10/${id}`, due, currency: "CZK", amount_minor: minor, kind: null, follow_on: null, revision: 1, ...extra });
  const account = { account: "123456789/0100", currency: "CZK", reason: "Ověřte aktuálnost výpisu", through: "2026-10-16", closingMinor: null, lastMinor: 48250000, current: false };
  const finance = {
    org: "audit-org", day: "2026-10-19", checkedAt: NOW, openings: empty ? { CZK: 48250000 } : {}, payments: empty ? 0 : 3, review: empty ? 0 : 1, recurring: empty ? 0 : 2,
    accounts: [empty ? { ...account, reason: "Výpis ověřen", through: "2026-10-19", closingMinor: 48250000, current: true } : account], editable: !viewer,
    items: empty ? [] : [cash("101", "in", "2026-10-10"), cash("102", "in", "2026-10-25", { kind: "promise", follow_on: "2026-10-28" }), cash("201", "out", "2026-10-19"), cash("202", "out", "2026-11-02")],
  };
  const bill = (i, extra = {}) => ({ id: `bill-${i}`, supplier: long, supplier_ico: "25596641", variable_symbol: `20261000${i}`, document_number: `2026/10/00${i}`, due_date: `2026-10-${10 + i}`, amount_minor: minor, paid_minor: 0, currency: "CZK", state: "open", revision: 1, ...extra });
  const bills = empty ? [] : [bill(1), bill(2, { paid_minor: 400000 }), bill(3, { currency: "EUR" }), bill(4), bill(5)];
  const received = {
    bills: { rows: bills, total: bills.length },
    outgoing: empty ? [] : [{ ...bill(4), entry_id: "entry-1", booked_on: "2026-10-18" }],
    debits: { rows: [], total: 0 }, history: [],
  };
  const repeated = { id: "r1", source: { id: "i1", number: rows[0].invoice_number }, customer: rows[0].counterparty_name, currency: "CZK", total: rows[0].amount, interval_months: 1, next_on: "2026-10-18", due_days: 14, active: true, due: true, last_invoice_id: "i2" };
  const recurring = { editable: !viewer, recurrences: empty ? [] : [repeated, { ...repeated, id: "r2", due: false, next_on: "2027-01-31", interval_months: 3 }, { ...repeated, id: "r3", due: false, active: false }] };
  const recurrenceSource = { id: "i1", number: rows[0].invoice_number, customer: rows[0].counterparty_name, total: rows[0].amount, currency: "CZK", due_days: 14, next_on: "2026-11-19", interval_months: 1, exists: false };
  const event = { day: "2026-10-12", invoice_id: "i1", number: rows[0].invoice_number, currency: "CZK", amount: null, detail: null, state: null, follow_on: null };
  const history = {
    name: rows[0].counterparty_name, ico: "25596641", email: "fakturace@example.invalid", currency: "", page: 1, total: empty ? 0 : 73, currencies: empty ? [] : ["CZK", "EUR"],
    balances: empty ? [] : [{ currency: "CZK", total_invoiced: 184500, outstanding: rows[0].amount, overdue_amount: 24200 }, { currency: "EUR", total_invoiced: 900, outstanding: 0, overdue_amount: 0 }],
    rows: empty ? [] : [
      { ...event, key: "1", kind: "followup", state: "promise", detail: "Zaplatí po dokončení druhé etapy.", follow_on: "2026-10-30" },
      { ...event, key: "2", kind: "reminder", detail: "overdue", state: "bounced" },
      { ...event, key: "3", kind: "payment", amount: 24200, state: "manual" },
      { ...event, key: "4", kind: "email", detail: "fakturace@example.invalid", state: "accepted" },
      { ...event, key: "5", kind: "invoice", amount: rows[0].amount }],
  };
  const checked = {
    page: 1, day: "2026-10-19", month: "2026-10", readOnly: viewer, usage: null, offer: null, setting: null,
    data: {
      accounts: [account], organization: "audit-org", name: supplier.name, mode: "off", admin: !viewer, ready: false, stale: !empty, payments: empty ? 0 : 3, review: empty ? 0 : 1, total: empty ? 0 : 3,
      items: empty ? [] : rows.slice(0, 3).map((r, i) => ({
        id: r.id, number: r.invoice_number, customer: r.counterparty_name, due: r.due_date, currency: "CZK", balance: r.amount, updated: NOW,
        reason: i ? "Bez dohody" : "Příslib úhrady", events: i ? [] : [{ revision: 1, kind: "promise", follow_on: "2026-10-30", note: "Zaplatí do konce měsíce.", recorded_at: NOW }],
        reminder: { preview: i === 1 ? "Dobrý den, připomínáme úhradu faktury." : null, blockers: i === 1 ? [] : ["Chybí aktuální výpis."], checkPayments: true },
      })),
    },
  };
  return {
    finance, received, recurring, recurrenceSource, history, today: checked,
    // Synthetic invitation for /pozvanka (fictional company, reserved domain).
    invitation: { status: "valid", email: "pozvany@example.invalid", role: "accounting", companyName: "Ukázková firma s.r.o.", companyLogo: null, expiresAt: "2026-10-26T12:00:00Z" },
    summary,
    reports,
    list,
    totals: invoice.invoiceTotals(undefined, empty ? "empty" : "normal", rows),
    initialQuery: invoice.initialQuery,
    rows,
    detail,
    customers,
    reminder,
    settings,
    payments,
    billing,
    notifications,
    supplier,
    policy,
    creation: {
      supplier,
      customers: customers.customers,
      today: "2026-10-19",
      suggested_number: "FV-2026-000027",
      draft_scope: "audit-org:audit-user",
      can_send: true,
    },
    profile: {
      role: viewer ? "viewer" : "admin",
      name: "Ukázkový uživatel",
      email: "demo@example.invalid",
      companyName: supplier.name,
      vatPayer: supplier.vat_payer,
      pilot: true,
    },
  };
}
