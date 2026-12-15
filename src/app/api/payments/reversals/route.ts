import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { isIsoCurrency, money } from "@/lib/money";

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const size = 25;

export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity) return json({ error: "Přihlaste se znovu." }, 401);
  const { membership, service } = identity;
  if (identity.support || !canManageInvoices(membership.role))
    return json({ error: "Historie je dostupná účetní a správci." }, 403);
  const before = new URL(request.url).searchParams.get("before");
  if (
    before !== null &&
    (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))
  )
    return json({ error: "Neplatná stránka historie." }, 400);
  const org = membership.organization_id;
  try {
    let query = service
      .from("payment_allocation_events")
      .select(
        "id,recorded_at,invoice_id:snapshot->>invoice_id,amount:snapshot->>amount,currency:snapshot->>currency",
      )
      .eq("organization_id", org)
      .eq("operation", "DELETE")
      .eq("snapshot->>organization_id", org)
      .eq("snapshot->>is_committed", "true");
    if (before) query = query.lt("id", before);
    const events = await query
      .order("id", { ascending: false })
      .limit(size + 1);
    if (events.error || !events.data) throw Error();
    const page = events.data.slice(0, size);
    if (!page.length) return json({ items: [], next: null });
    const invoices = await service
      .from("invoices")
      .select("id,invoice_number")
      .eq("organization_id", org)
      .in("id", [...new Set(page.map((e) => e.invoice_id))]);
    if (invoices.error || !invoices.data) throw Error();
    const labels = new Map(invoices.data.map((i) => [i.id, i.invoice_number]));
    const items = page.map((e) => {
      if (!Number.isSafeInteger(e.id) || money(e.amount) <= 0) throw Error();
      const label = labels.get(e.invoice_id);
      return {
        id: e.id,
        at: e.recorded_at,
        amount: money(e.amount),
        currency: isIsoCurrency(e.currency) ? e.currency : null,
        invoice: label ? { id: e.invoice_id, number: label } : null,
      };
    });
    return json({
      items,
      next: events.data.length > size ? items.at(-1)?.id : null,
    });
  } catch {
    return json(
      { error: "Historii oprav nelze ověřit. Zkuste to znovu." },
      503,
    );
  }
}
