import { getRequestIdentity, canManageInvoices } from "@/lib/auth";
import {
  accountingCsv,
  accountingMonth,
  type AccountingPayment,
} from "@/lib/payment-accounting";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const problem = (error: string, status: number) =>
  Response.json({ error }, { headers, status });

const PAYMENT_SELECT =
  "id,booked_on,amount,external_id,currency,variable_symbol,source,match_status,invoice_id,direct:invoices!bank_payments_invoice_same_org_fkey(id,invoice_number,currency),allocations:bank_payment_allocations!bank_payment_allocations_payment_same_org(amount,invoice:invoices!bank_payment_allocations_invoice_same_org(id,invoice_number,currency))";
// Řádky výpisu, ze kterých pohyb vznikl. FK entries→payments je jen přes id,
// proto se firma filtruje v dotazu i ověřuje u každého řádku a importu.
const SOURCE_SELECT =
  ",sources:bank_statement_entries!bank_statement_entries_bank_payment_id_fkey(organization_id,csv_original_id,import:bank_statement_imports!bank_statement_entries_import_same_org(organization_id,statement_account))";
// Databáze bez migrace csv_identity: sloupec nebo vazba chybí.
const MISSING_SOURCE = new Set(["42703", "PGRST200", "PGRST204"]);

type SourceRow = {
  organization_id: string;
  csv_original_id: string | null;
  import: { organization_id: string; statement_account: string | null } | null;
};
function ownSources(rows: unknown, org: string): AccountingPayment["sources"] {
  // Bez řádků výpisu (ruční platba, starší data) → starší zobrazení ID.
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) throw Error();
  return (rows as SourceRow[]).map((row) => {
    if (row.organization_id !== org || row.import?.organization_id !== org)
      throw Error();
    return {
      csv_original_id: row.csv_original_id,
      statement_account: row.import.statement_account,
    };
  });
}
export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity) return problem("Přihlaste se znovu.", 401);
  if (identity.support || !canManageInvoices(identity.membership.role))
    return problem("Export je dostupný účetní a správci firmy.", 403);
  const org = identity.membership.organization_id;
  const month = new URL(request.url).searchParams.get("month") ?? "";
  const range = accountingMonth(month);
  if (!range) return problem("Zvolte měsíc ve formátu RRRR-MM.", 400);
  const rows: AccountingPayment[] = [];
  let expected: number | undefined;
  let size = 0;
  let withSource = true;
  try {
    while (true) {
      let request = identity.service
        .from("bank_payments")
        .select(PAYMENT_SELECT + (withSource ? SOURCE_SELECT : ""), {
          count: "exact",
        })
        .eq("organization_id", org)
        .eq("allocations.organization_id", org)
        .eq("allocations.is_committed", true);
      if (withSource) request = request.eq("sources.organization_id", org);
      const { data, count, error } = await request
        .gte("booked_on", range.start)
        .lt("booked_on", range.end)
        .order("booked_on")
        .order("id")
        .order("id", { referencedTable: "allocations" })
        .range(rows.length, rows.length + 499);
      // Starší formát jen od první stránky, nikdy ne napůl.
      if (
        error &&
        withSource &&
        !rows.length &&
        MISSING_SOURCE.has((error as { code?: string }).code ?? "")
      ) {
        withSource = false;
        continue;
      }
      if (error || !data || count === null) throw Error();
      // Dynamický select ztrácí typ; tvar odpovídá PAYMENT_SELECT (+ SOURCE_SELECT).
      const page = data as unknown as (AccountingPayment & { sources?: unknown })[];
      expected ??= count;
      if (
        count !== expected ||
        rows.length + page.length > count ||
        (!page.length && rows.length < count)
      )
        return problem("Evidence se změnila. Stáhněte přehled znovu.", 409);
      if (!count)
        return problem("V tomto měsíci nejsou žádné zaúčtované platby.", 404);
      for (const p of page) {
        size += Math.max(1, p.allocations.length);
        if (p.allocations.length >= 1000 || size > 20000 || count > 10000)
          return problem(
            "Přehled přesahuje limit exportu. Soubor nebyl vytvořen.",
            413,
          );
      }
      for (const raw of page)
        rows.push(
          withSource
            ? { ...raw, sources: ownSources(raw.sources, org) }
            : { ...raw, sources: undefined },
        );
      if (rows.length === count) break;
    }
    return new Response(accountingCsv(rows, { withSource }), {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="splatno-platby-' + month + '.csv"',
      },
    });
  } catch {
    return problem("Úplnost exportu nelze ověřit. Zkuste to znovu.", 503);
  }
}
