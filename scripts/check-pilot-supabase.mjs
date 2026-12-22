// Read-only post-deployment checks. Never request real tenant rows or log API bodies.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const ref = process.argv[2];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (
  !/^[a-z0-9]{20}$/.test(ref ?? "") ||
  url?.replace(/\/$/, "") !== "https://" + ref + ".supabase.co"
)
  throw Error("Uveďte ID projektu odpovídající NEXT_PUBLIC_SUPABASE_URL.");
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!anon || !service || anon === service)
  throw Error("Chybí samostatný veřejný nebo serverový klíč.");
const options = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: (input, init) =>
      fetch(input, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      }),
  },
};
const admin = createClient(url, service, options);
const guest = createClient(url, anon, options);
const scope = { target_org: randomUUID() };
const empty = (rows) => Array.isArray(rows) && !rows.length;
const list = { ...scope, scope: "open", search_text: "", page_number: 1 };
const checks = [
  ["list_pilot_bills", list, (r) => r?.total === 0 && empty(r.rows)],
  [
    "pilot_bill_history",
    { ...scope, bill: randomUUID(), page_number: 1 },
    empty,
  ],
  ["outgoing_matches", scope, empty],
  ["pilot_cash_items", scope, empty],
  ["pilot_followup_history", { ...scope, targets: [randomUUID()] }, empty],
  ["customer_balances", scope, empty],
  [
    "payment_archive",
    {
      ...scope,
      page_number: 1,
      query_text: "",
      scope: "all",
      ordering: "amount_asc",
    },
    (r) => r?.total === 0 && empty(r.ids),
  ],
  [
    "pilot_usage",
    { ...scope, month_start: "2026-01-01" },
    (r) =>
      r?.length === 1 &&
      r[0].issued === 0 &&
      r[0].closed === 0 &&
      r[0].late === 0,
  ],
];
function verify(name, ok, code) {
  if (!ok) process.exitCode = 1;
  console.log(name, ok ? "OK" : "FAIL " + (code ?? "unexpected result"));
}
const health = await options.global.fetch(
  url.replace(/\/$/, "") + "/auth/v1/health",
  { headers: { apikey: anon } },
);
verify("Auth", health.ok, health.status);
for (const [name, args, validate] of checks) {
  const [result, denied] = await Promise.all([
    admin.rpc(name, args),
    guest.rpc(name, args),
  ]);
  verify(name, !result.error && validate(result.data), result.error?.code);
  verify(
    name + " anon",
    ["42501", "PGRST202"].includes(denied.error?.code),
    denied.error?.code,
  );
}
for (const bucket of ["invoice-documents", "bank-statements"]) {
  const { data, error } = await admin.storage.getBucket(bucket);
  verify(bucket, !error && data?.public === false, error?.statusCode);
}
