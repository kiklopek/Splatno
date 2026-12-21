import { createHash } from "node:crypto";
import { getRequestIdentity, canManageInvoices } from "@/lib/auth";
import { issuedDocument } from "@/lib/invoice-creation";
import { accountingMonth } from "@/lib/payment-accounting";
import { pohodaInvoicesXml, type PohodaSkipped } from "@/lib/pohoda-xml";
import type { IssuedInvoiceDocument } from "@/lib/invoice-creation";

// Vydané faktury jednoho měsíce (podle data vystavení) jako XML pro import
// do POHODY. Jen ke stažení: nic se nezapisuje ani neodesílá.
// Popis: docs/accounting/pohoda-xml.md.

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const problem = (error: string, status: number, skipped?: PohodaSkipped[]) =>
  Response.json({ error, ...(skipped ? { skipped } : {}) }, { headers, status });

const PAGE = 500;
const LIMIT = 5000;
type Row = {
  id: string;
  invoice_number: string;
  status: string;
  amount: number;
  money_evidence: unknown;
};

export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity) return problem("Přihlaste se znovu.", 401);
  if (identity.support || !canManageInvoices(identity.membership.role))
    return problem("Export je dostupný účetní a správci firmy.", 403);
  const org = identity.membership.organization_id;
  const month = new URL(request.url).searchParams.get("month") ?? "";
  const range = accountingMonth(month);
  if (!range) return problem("Zvolte měsíc ve formátu RRRR-MM.", 400);
  try {
    const company = await identity.service
      .from("organizations")
      .select("ico")
      .eq("id", org)
      .single();
    if (company.error || !company.data) throw Error();
    const ico = (company.data as { ico: string | null }).ico ?? "";
    if (!/^\d{8}$/.test(ico))
      return problem("Pro export do POHODY doplňte IČO firmy v Nastavení.", 409);

    const rows: Row[] = [];
    let expected: number | undefined;
    while (true) {
      const { data, count, error } = await identity.service
        .from("invoices")
        .select("id,invoice_number,status,amount,money_evidence", { count: "exact" })
        .eq("organization_id", org)
        .gte("issue_date", range.start)
        .lt("issue_date", range.end)
        .order("issue_date")
        .order("id")
        .range(rows.length, rows.length + PAGE - 1);
      if (error || !data || count === null) throw Error();
      expected ??= count;
      const page = data as unknown as Row[];
      if (count !== expected || rows.length + page.length > count || (!page.length && rows.length < count))
        return problem("Evidence se změnila. Stáhněte export znovu.", 409);
      if (count > LIMIT) return problem("Měsíc přesahuje limit exportu. Soubor nebyl vytvořen.", 413);
      rows.push(...page);
      if (rows.length === count) break;
    }

    const documents: IssuedInvoiceDocument[] = [];
    const skipped: PohodaSkipped[] = [];
    for (const row of rows) {
      const document = issuedDocument(row);
      // Faktury nahrané z PDF vznikly jinde (typicky přímo v účetnictví).
      if (!document) continue;
      if (row.status === "cancelled")
        skipped.push({ invoice_number: row.invoice_number, reason: "Faktura je stornovaná." });
      else if (document.invoice_number !== row.invoice_number || Math.round(document.totals.gross * 100) !== Math.round(row.amount * 100))
        skipped.push({ invoice_number: row.invoice_number, reason: "Faktura se po vystavení změnila. Zaúčtujte ručně." });
      else documents.push(document);
    }
    const draft = pohodaInvoicesXml(ico, documents, `splatno-${month}`);
    const digest = createHash("sha256").update(org).update("\0").update(draft.xml).digest("hex").slice(0, 32);
    const packId = `splatno-${month}-${digest}`;
    const result = pohodaInvoicesXml(ico, documents, packId);
    const allSkipped = [...skipped, ...result.skipped];
    if (!result.exported.length)
      return problem("V tomto měsíci nejsou žádné faktury vystavené ve Splatnu, které jde exportovat.", 404, allSkipped);
    // Jeden snímek dat pro XML i kompletní seznam výjimek. Dlouhé seznamy
    // se nevejdou do HTTP hlaviček a druhý dotaz by mohl vrátit jiné doklady.
    if (new URL(request.url).searchParams.get("report") === "full") {
      const body = new FormData();
      body.set("xml", new Blob([result.xml as BlobPart], { type: "application/xml" }), "faktury.xml");
      body.set("exported", String(result.exported.length));
      body.set("skipped", JSON.stringify(allSkipped));
      body.set("manifest", JSON.stringify({
        id: packId,
        items: result.exported.map((number, index) => ({ id: `fa${index + 1}`, number })),
      }));
      return new Response(body, { headers });
    }
    const preview = allSkipped.slice(0, 50);
    while (encodeURIComponent(JSON.stringify(preview)).length > 4096) preview.pop();
    return new Response(result.xml as BodyInit, {
      headers: {
        ...headers,
        "Content-Type": "application/xml; charset=windows-1250",
        "Content-Disposition": `attachment; filename="splatno-pohoda-faktury-${month}.xml"`,
        "X-Splatno-Exported": String(result.exported.length),
        "X-Splatno-Skipped": encodeURIComponent(JSON.stringify(preview)),
        "X-Splatno-Skipped-Count": String(allSkipped.length),
      },
    });
  } catch {
    return problem("Úplnost exportu nelze ověřit. Zkuste to znovu.", 503);
  }
}
