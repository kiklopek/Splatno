// Run with pg available in NODE_PATH against a disposable local PostgreSQL cluster.
// The database must be empty. Never accepts a network hostname or production URL.
const { Client } = require("pg");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const host = process.argv[2];
assert(host && path.isAbsolute(host));
const config = {
  host,
  port: 56441,
  user: require("node:os").userInfo().username,
  database: "postgres",
};
const a = new Client(config),
  b = new Client(config);
const org = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const insert = (
  db,
  id,
  vs = "123",
  reason = "vs",
  company = org,
  currency = "CZK",
) =>
  db.query(
    "insert into public.bank_payments values ($1,$2,'2026-12-15',12.30,$3,$4,$5,'bank_import')",
    [company, id, currency, vs, reason],
  );
async function run() {
  await a.connect();
  await b.connect();
  await a.query(`begin;
 create role anon; create role authenticated;
 create schema private;
 create table public.bank_statement_imports(statement_account text,period_from date,period_to date,account_mismatch boolean not null,error_count int not null);
 create table public.bank_payments(organization_id uuid,external_id text,booked_on date,amount numeric,currency text,variable_symbol text,match_reason text,source text,unique(organization_id,external_id));`);
  await a.query(
    fs.readFileSync(
      path.join(
        __dirname,
        "../supabase/migrations/20261215030000_bank_statement_coverage.sql",
      ),
      "utf8",
    ),
  );
  await a.query("commit");
  await b.query("set statement_timeout='2s'");
  await a.query("begin");
  await insert(a, "gpc", "00 123");
  await assert.rejects(insert(b, "csv"), /possible_duplicate/);
  await insert(b, "csv", "123", "vs", other);
  await insert(b, "eur", "123", "vs", org, "EUR");
  await a.query("commit");
  await assert.rejects(insert(b, "csv"), /possible_duplicate/);
  await insert(b, "csv", "123", null);
  await assert.rejects(insert(b, "csv", "123", null), /duplicate key/);
  await a.query("begin");
  await insert(a, "rollback", "55");
  await a.query("rollback");
  await insert(b, "retry", "55");
  assert.equal(
    (await b.query("select * from public.bank_payments")).rowCount,
    5,
  );
  console.log(
    "OK: contention, committed duplicate, manual review, bank ID, currency, organization and rollback",
  );
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([a.end(), b.end()]));
