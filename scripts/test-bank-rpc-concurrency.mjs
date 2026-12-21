// Run with pg on NODE_PATH against an isolated, disposable local cluster:
// node scripts/test-bank-rpc-concurrency.mjs /absolute/path/to/socket-dir
// The fixture creates cluster roles if missing. Never use a shared database.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import { isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { replayMigrations } from "./payment-assistance-db-fixture.mjs";

const { Client } = createRequire(import.meta.url)("pg");
const host = process.argv[2];
assert(host && isAbsolute(host), "Local Unix socket directory required");
const config = {
  host,
  port: 56441,
  user: userInfo().username,
  database: "postgres",
  statement_timeout: 15000,
};
const name = "bank_rpc_" + randomUUID().replaceAll("-", "");
const admin = new Client(config);
const a = new Client({ ...config, database: name });
const b = new Client({ ...config, database: name });
const actor = randomUUID(),
  org = randomUUID();
const hash = (value) => createHash("sha256").update(value).digest("hex");
async function setup() {
  const roles = (await a.query("select rolname from pg_roles")).rows.map(
    (r) => r.rolname,
  );
  await replayMigrations((sql) =>
    a.query(
      sql.replace(
        /create role (anon|authenticated|service_role)( bypassrls)?;/g,
        (m, r) => (roles.includes(r) ? "" : m),
      ),
    ),
  );
  await a.query(
    "insert into auth.users(id,email) values($1,'bank-rpc@example.invalid')",
    [actor],
  );
  await a.query(
    "insert into public.organizations(id,name,ico) values($1,'Bank RPC','27082440')",
    [org],
  );
  await a.query(
    "insert into public.subscriptions(organization_id,status,plan,period,billing_exempt) values($1,'active','business','yearly',true)",
    [org],
  );
  await a.query(
    "insert into public.organization_members(organization_id,user_id,email,role) values($1,$2,'bank-rpc@example.invalid','admin')",
    [org, actor],
  );
  for (const db of [a, b]) await db.query("set role service_role");
}
async function invoice(vs) {
  return (
    await a.query(
      `insert into public.invoices(organization_id,invoice_number,counterparty_name,counterparty_email,
 amount_without_vat,vat_rate,amount,currency,issue_date,due_date,variable_symbol,created_by)
 values($1,'FV-'||$2,'Test','buyer@example.invalid',700,0,700,'CZK',current_date-1,current_date,$2,$3) returning id`,
      [org, vs, actor],
    )
  ).rows[0].id;
}
async function preview(db, format, vs, invoiceId) {
  const id = format + "-" + vs;
  const meta = {
    source_format: format,
    original_filename: id + "." + format,
    file_hash: hash(id),
    accepted_count: 1,
    automation_mode: invoiceId ? "automatic" : "shadow",
  };
  const row = {
    line_number: 1,
    record_type: format === "gpc" ? "075" : "csv",
    fingerprint: hash("row" + id),
    disposition: "accepted",
    external_id: id,
    amount: 700,
    currency: "CZK",
    variable_symbol: vs,
    proposal_kind: invoiceId ? "exact" : "manual",
    proposal_confidence: invoiceId ? "safe" : "review",
    proposal_reason: invoiceId ? "VS" : "check",
    proposed_invoice_ids: invoiceId ? [invoiceId] : [],
  };
  return (
    await db.query(
      "select public.create_bank_statement_preview($1,$2,$3,jsonb_build_array($4::jsonb||jsonb_build_object('booked_on',current_date))) as preview",
      [org, actor, meta, row],
    )
  ).rows[0].preview;
}
async function reconcile(db, item, auto = true) {
  return (
    await db.query(
      "select public.reconcile_bank_statement($1,$2,$3,$4,$5,false) as result",
      [org, actor, item.id, item.revision, auto],
    )
  ).rows[0].result;
}
// Establish that B is really waiting inside its RPC before releasing A.
async function overlap(first, second, release) {
  await a.query("begin");
  let pending;
  try {
    const winner = await first();
    pending = second();
    pending.catch(() => {});
    const deadline = Date.now() + 5000;
    while (
      !(
        await admin.query(
          "select $1::integer=any(pg_blocking_pids($2)) as blocked",
          [a.processID, b.processID],
        )
      ).rows[0].blocked
    ) {
      assert(Date.now() < deadline, "Second RPC never blocked behind first");
      await delay(15);
    }
    await a.query(release);
    return [winner, await pending];
  } finally {
    await a.query("rollback");
    if (pending) await pending.catch(() => {});
  }
}
async function checkInvoice(id, amount) {
  const { rows } = await a.query(
    `select i.paid_amount::integer as paid,
 (select count(*)::integer from public.bank_payment_allocations where invoice_id=i.id and is_committed) as allocations
 from public.invoices i where id=$1`,
    [id],
  );
  assert.deepEqual(rows, [{ paid: amount, allocations: amount ? 1 : 0 }]);
}
async function run() {
  const first = await invoice("111");
  const [original, repeat] = await overlap(
    () => preview(a, "gpc", "111", first),
    () => preview(b, "gpc", "111", first),
    "commit",
  );
  assert.equal(repeat.duplicate, true);
  assert.equal(repeat.id, original.id);
  const [booked, retry] = await overlap(
    () => reconcile(a, original),
    () => reconcile(b, repeat),
    "commit",
  );
  assert.equal(booked.imported, 1);
  assert.equal(retry.imported, 0);
  assert.equal(retry.idempotent, true);
  await checkInvoice(first, 700);
  console.log("PASS concurrent preview and repeated booking");

  const next = await invoice("222");
  const csv = await preview(a, "csv", "00222", null);
  const gpc = await preview(b, "gpc", "222", next);
  const [manual, blocked] = await overlap(
    () => reconcile(a, csv, false),
    () => reconcile(b, gpc),
    "commit",
  );
  assert.equal(manual.imported, 1);
  assert.equal(blocked.status, "review");
  assert.equal(blocked.errors[0]?.code, "possible_duplicate");
  assert.equal(blocked.revision, gpc.revision + 1);
  await assert.rejects(reconcile(b, gpc), /revision_conflict/);
  const reviewed = { ...gpc, revision: blocked.revision };
  const skipped = await reconcile(b, reviewed);
  assert.equal(skipped.imported, 0);
  assert.equal(skipped.remaining, 1);
  await checkInvoice(next, 0);
  console.log(
    "PASS CSV vs GPC, revision conflict and retry without automatic booking",
  );

  // The user opened CSV before the automatic GPC transaction committed.
  // A stale manual confirmation must not bypass the overlap check.
  const reverse = await invoice("444");
  const auto = await preview(a, "gpc", "444", reverse);
  const stale = await preview(b, "csv", "00444", null);
  const [paid, held] = await overlap(
    () => reconcile(a, auto),
    () => reconcile(b, stale, false),
    "commit",
  );
  assert.equal(paid.imported, 1);
  assert.equal(
    held.imported,
    0,
    "stale manual review booked an overlapping payment",
  );
  assert.equal(held.errors[0]?.code, "possible_duplicate");
  const entry = (
    await b.query(
      "select id,overlap_warning from public.bank_statement_entries where import_id=$1",
      [stale.id],
    )
  ).rows[0];
  assert.equal(entry.overlap_warning, true);
  const again = await reconcile(
    b,
    { ...stale, revision: held.revision },
    false,
  );
  assert.equal(again.imported, 0);
  await assert.rejects(
    b.query("select public.acknowledge_statement_overlap($1,$2,$3,$4)", [
      org,
      actor,
      entry.id,
      held.revision,
    ]),
    /revision_conflict/,
  );
  await b.query("select public.acknowledge_statement_overlap($1,$2,$3,$4)", [
    org,
    actor,
    entry.id,
    again.revision,
  ]);
  const confirmed = await reconcile(
    b,
    { ...stale, revision: again.revision + 1 },
    false,
  );
  assert.equal(confirmed.imported, 1);
  await checkInvoice(reverse, 700);
  console.log("PASS GPC vs stale manual CSV and explicit overlap confirmation");
  const last = await invoice("333");
  const item = await preview(a, "gpc", "333", last);
  const [aborted, recovered] = await overlap(
    () => reconcile(a, item),
    () => reconcile(b, item),
    "rollback",
  );
  assert.equal(aborted.imported, 1);
  assert.equal(recovered.imported, 1);
  assert.equal(recovered.revision, item.revision + 1);
  await checkInvoice(last, 700);
  assert.equal(
    (
      await a.query(
        "select count(*)::integer n from public.bank_payments where organization_id=$1",
        [org],
      )
    ).rows[0].n,
    5,
  );
  console.log("PASS rollback and recovery with a single allocation");
}
await admin.connect();
try {
  await admin.query("create database " + name);
  try {
    await a.connect();
    await b.connect();
    await setup();
    await run();
  } finally {
    await Promise.allSettled([a.end(), b.end()]);
    await admin.query("drop database " + name);
  }
} finally {
  await admin.end();
}
