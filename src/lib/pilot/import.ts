import { parseGpcWithFingerprint } from "../gpc-core";
import {
  splitCsvRow,
  parseBankAmount,
  parseBankDate,
  isRealPaymentDate,
  normalizeVariableSymbol,
} from "../payment-import";

export type Kind = "invoices" | "payments";
export const labels = {
  id: "Číslo / ID",
  vs: "Variabilní symbol",
  amount: "Částka",
  currency: "Měna",
  date: "Datum vystavení / platby",
  due: "Splatnost",
  customer: "Odběratel",
  status: "Stav před obdobím",
};
const aliases = {
  id: ["id", "cislofaktury", "invoicenumber", "externalid", "idplatby"],
  vs: ["vs", "variabilnisymbol", "variablesymbol"],
  amount: ["castka", "amount", "celkem", "castkasdph", "grossamount"],
  currency: ["mena", "currency"],
  date: [
    "datum",
    "vystaveno",
    "vystaveni",
    "issuedate",
    "bookedon",
    "datumplatby",
    "datumvystaveni",
  ],
  due: ["splatnost", "duedate", "datumsplatnosti"],
  customer: ["odberatel", "firma", "customer", "counterpartyname"],
  status: ["stav", "status"],
};
export type Field = keyof typeof labels;
export const fields = (kind: Kind): Field[] => [
  "id",
  "vs",
  "amount",
  "currency",
  "date",
  ...(kind === "invoices" ? (["due", "customer", "status"] as const) : []),
];
export type Sheet = {
  headers: string[];
  rows: string[][];
  map: Partial<Record<Field, number>>;
  kind: Kind;
  blocked?: Set<string>;
  ignored?: number;
};
const clean = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]/g, "");
export function csv(text: string, kind: Kind): Sheet {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((x) => x.trim());
  if (lines.length < 2 || lines.length > 10001 || text.length > 5000000)
    throw Error("Zvolte CSV s hlavičkou a 1 až 10 000 řádky.");
  const delimiter = [";", ",", "\t"].sort(
    (a, b) => lines[0].split(b).length - lines[0].split(a).length,
  )[0];
  const headers = splitCsvRow(lines[0], delimiter);
  if (
    headers.length < 5 ||
    headers.length > 100 ||
    headers.some((x) => !x || x.length > 120) ||
    new Set(headers).size !== headers.length
  )
    throw Error("Zkontrolujte názvy sloupců a oddělovač v CSV.");
  const map: Sheet["map"] = {};
  for (const key of fields(kind)) {
    const matches = headers.flatMap((h, i) =>
      aliases[key].includes(clean(h)) ? [i] : [],
    );
    if (matches.length === 1) map[key] = matches[0];
  }
  const rows = lines.slice(1).map((line, i) => {
    const row = splitCsvRow(line, delimiter);
    if (row.length !== headers.length)
      throw Error("Nesouhlasí počet sloupců na řádku " + (i + 2) + ".");
    return row;
  });
  return { kind, headers, map, rows };
}
export function kb(bytes: Uint8Array): Sheet {
  // Only equality within this tab matters. Production hashes stay server-side.
  const keys = new Map<string, string>();
  const result = parseGpcWithFingerprint(
    (line) => {
      if (typeof line !== "string") return "preview";
      if (!keys.has(line)) keys.set(line, String(keys.size + 1));
      return keys.get(line)!;
    },
    bytes,
    { dialect: "km", bankCode: "0100" },
  );
  if (
    result.totals.errors ||
    !result.payments.length ||
    result.entries.some((x) => x.disposition === "duplicate")
  )
    throw Error("KB výpis obsahuje chyby, duplicity nebo žádné příjmy.");
  return {
    kind: "payments",
    headers: ["ID", "VS", "Částka", "Měna", "Datum"],
    map: { id: 0, vs: 1, amount: 2, currency: 3, date: 4 },
    rows: result.payments.map((p) => [
      p.external_id,
      p.variable_symbol,
      String(p.amount),
      p.currency,
      p.booked_on,
    ]),
    blocked: new Set(
      result.payments
        .filter((p) => p.counterparty_account_verified === false)
        .map((p) => p.external_id),
    ),
    ignored: result.totals.ignored,
  };
}
export function records(sheet: Sheet) {
  const { kind, map } = sheet;
  const cols = fields(kind)
    .map((k) => map[k])
    .filter((x) => x !== undefined);
  if (
    cols.length !== new Set(cols).size ||
    fields(kind).some((k) => k !== "status" && map[k] === undefined)
  )
    throw Error("Přiřaďte každému povinnému poli jiný sloupec.");
  const ids = new Set<string>();
  return sheet.rows.map((row, i) => {
    const get = (k: Field) => row[map[k] ?? -1]?.trim() ?? "";
    const id = get("id"),
      raw = get("amount"),
      amount = parseBankAmount(raw),
      currency = get("currency").toUpperCase(),
      date = parseBankDate(get("date")),
      vs = normalizeVariableSymbol(get("vs")),
      customer = get("customer"),
      due = parseBankDate(get("due"));
    const fail = (why: string) => {
      throw Error(
        (kind === "payments" ? "Výpis" : "Faktury") +
          ", řádek " +
          (i + 2) +
          " – " +
          why,
      );
    };
    if (!id || ids.has(id)) fail("chybějící nebo duplicitní ID");
    ids.add(id);
    if (
      !/^[+]?\d+(?:[.,]\d{1,2})?$/.test(raw.replace(/\s/g, "")) ||
      !(amount > 0 && amount <= 1e12) ||
      !["CZK", "EUR"].includes(currency)
    )
      fail("očekáváme kladnou částku a CZK nebo EUR");
    if (
      !isRealPaymentDate(date) ||
      (kind === "invoices" &&
        (!isRealPaymentDate(due) || !customer || due < date))
    )
      fail("zkontrolujte datum, splatnost a odběratele");
    if (vs && !/^\d{1,10}$/.test(vs)) fail("neplatný VS");
    return {
      id,
      amount,
      currency,
      date,
      vs,
      customer,
      originalVs: get("vs"),
      email:
        row[
          sheet.headers.findIndex((h) =>
            ["email", "counterpartyemail"].includes(clean(h)),
          )
        ] ?? "",
      vat:
        row[
          sheet.headers.findIndex((h) =>
            ["sazbadph", "vatrate"].includes(clean(h)),
          )
        ] ?? "",
      due,
      blocked:
        sheet.blocked?.has(id) ||
        !["", "open", "otevrena", "neuhrazena"].includes(
          clean(get("status")),
        ) ||
        (!!get("status") && !clean(get("status"))),
    };
  });
}
export type Row = ReturnType<typeof records>[number];
