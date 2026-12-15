import { createCsv } from "./csv";
import { minorUnits } from "./money";
import { csvIdentity } from "./bank-formats/csv-identity";

type Invoice = { invoice_number: string; currency: string; id: string };
export type AccountingPayment = {
  id: string;
  booked_on: string;
  amount: number;
  external_id: string;
  currency: string;
  variable_symbol: string | null;
  source: string;
  match_status: string;
  invoice_id: string | null;
  direct: Invoice | null;
  allocations: { amount: number; invoice: Invoice | null }[];
  /** Řádky výpisu, ze kterých pohyb vznikl (jen v rámci téže firmy). */
  sources?: { csv_original_id: string | null; statement_account: string | null }[];
};

const STATUSES = new Set(["matched", "split", "ambiguous", "unmatched"]);
const SCOPED_CSV = /^csv1-[0-9a-f]{64}$/;

// Původní ID z banky místo hashe csv1-. Ukáže se jen tehdy, když z něj jde
// hash znovu spočítat (účet výpisu + měna + ID). Jinak by export tiše tvrdil
// původ, který evidence nedokládá.
function origin(p: AccountingPayment) {
  const legacy = { id: p.external_id, account: "" };
  if (!SCOPED_CSV.test(p.external_id)) return legacy;
  const found = new Map<string, { id: string; account: string }>();
  for (const s of p.sources ?? []) {
    if (s.csv_original_id === null) continue;
    const account = s.statement_account ?? "";
    found.set(JSON.stringify([s.csv_original_id, account]), {
      id: s.csv_original_id,
      account,
    });
  }
  if (!found.size) return legacy;
  const [only] = found.values();
  const check = csvIdentity({
    account: only.account,
    accountVerified: true,
    currency: p.currency,
    rawId: only.id,
  });
  if (found.size > 1 || !check.ok || check.externalId !== p.external_id)
    throw Error("Nesoulad původu pohybu " + p.id + ".");
  return only;
}

export function accountingMonth(month: string) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, index] = month.split("-").map(Number);
  return {
    start: month + "-01",
    end: new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10),
  };
}

function safe(value: string | null) {
  const text = (value ?? "").replace(/[\r\n\t]/g, " ");
  return /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
}
function decimal(minor: number) {
  return (minor / 100).toFixed(2).replace(".", ",");
}

export function accountingCsv(
  payments: AccountingPayment[],
  { withSource = false }: { withSource?: boolean } = {},
) {
  const lines: string[][] = [
    [
      "Datum zaúčtování",
      "ID platby",
      "ID pohybu",
      "Zdroj",
      "VS",
      "Měna",
      "Platba celkem",
      "Číslo faktury",
      "ID faktury",
      "Přiřazeno",
      "Nepřiřazeno",
      "Stav platby",
      ...(withSource ? ["Interní reference", "Účet výpisu"] : []),
    ],
  ];
  const seen = new Set<string>();
  for (const p of payments) {
    if (seen.has(p.id)) throw Error("Opakovaný pohyb.");
    seen.add(p.id);
    if (!STATUSES.has(p.match_status)) throw Error("Neznámý stav platby.");
    const source = withSource ? origin(p) : null;
    const total = minorUnits(p.amount);
    const parts = p.allocations.length
      ? p.allocations
      : p.invoice_id
        ? [{ amount: p.amount, invoice: p.direct }]
        : [];
    const allocated = parts.reduce((sum, a) => {
      if (
        !a.invoice ||
        a.invoice.currency !== p.currency ||
        minorUnits(a.amount) <= 0
      )
        throw Error("Nesoulad přiřazení.");
      return sum + minorUnits(a.amount);
    }, 0);
    if (
      total <= 0 ||
      allocated > total ||
      (p.invoice_id &&
        (parts.length !== 1 || parts[0].invoice?.id !== p.invoice_id)) ||
      (p.match_status === "split" &&
        (parts.length < 2 || allocated !== total)) ||
      (p.match_status === "matched" && (!parts.length || allocated !== total)) ||
      (p.match_status === "unmatched" && parts.length > 0) ||
      new Set(parts.map((a) => a.invoice?.id)).size !== parts.length
    )
      throw Error("Neúplná evidence plateb.");
    const status = !allocated
      ? p.match_status === "ambiguous"
        ? "Ke kontrole"
        : "Nepřiřazeno"
      : allocated < total
        ? "Částečně přiřazeno"
        : parts.length > 1
          ? "Rozděleno"
          : "Přiřazeno";
    // Only the first line carries the full payment and remainder. Summing a
    // column within each currency must never double count a split payment.
    for (const [i, part] of (parts.length ? parts : [null]).entries()) {
      lines.push([
        p.booked_on,
        p.id,
        safe(source ? source.id : p.external_id),
        p.source === "manual" ? "Ručně" : "Banka",
        safe(p.variable_symbol),
        p.currency,
        i ? "" : decimal(total),
        safe(part?.invoice?.invoice_number ?? null),
        part?.invoice?.id ?? "",
        part ? decimal(minorUnits(part.amount)) : "0,00",
        i ? "" : decimal(total - allocated),
        status,
        ...(source ? [safe(p.external_id), safe(source.account)] : []),
      ]);
    }
  }
  return createCsv(lines);
}
