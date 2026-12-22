import { paymentMinor } from "@/lib/pilot/received";
import { getRequestIdentity } from "@/lib/auth";
import { isSameOriginMutation } from "@/lib/request-security";
import { canManageInvoices } from "@/lib/role-access";
import { pilotOrg } from "@/lib/pilot/policy";
import { today } from "@/lib/pilot/today";
import { todayInTimeZone } from "@/lib/reminders";
import {
  forecast,
  parseBill,
  type FinanceSnapshot,
  type CashItem,
} from "@/lib/pilot/forecast";

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const problem = (error: string, status: number) =>
  Response.json(
    { error },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
const success = (data: unknown) =>
  Response.json(data, { headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request) {
  const user = await getRequestIdentity();
  if (!user) return problem("Přihlaste se znovu.", 401);
  const org = user.membership.organization_id;
  if (
    !pilotOrg(org) ||
    !canManageInvoices(user.membership.role) ||
    new URL(request.url).searchParams.get("org") !== org
  )
    return problem("Přehled není dostupný.", 403);
  try {
    const params = new URL(request.url).searchParams;
    const view = params.get("view");
    if (view === "debits") {
      const page_number = Number(params.get("page") ?? 1);
      if (
        !Number.isInteger(page_number) ||
        page_number < 1 ||
        page_number > 100000
      )
        return problem("Zkontrolujte stránku.", 400);
      const { data, error } = await user.service.rpc("available_debits", {
        target_org: org,
        page_number,
      });
      if (error || !data) throw Error();
      return success(data);
    }
    if (view === "outgoing") {
      const { data, error } = await user.service.rpc("outgoing_matches", {
        target_org: org,
      });
      if (error || !data) throw Error();
      return success(data);
    }
    if (view !== null) {
      const page_number = Number(params.get("page") ?? 1);
      const scope = params.get("scope") ?? "open";
      const search_text = (params.get("q") ?? "").trim();
      const bill = params.get("id") ?? "";
      if (
        !Number.isInteger(page_number) ||
        page_number < 1 ||
        page_number > 100000 ||
        !["history", "bills"].includes(view) ||
        (view === "history" && !uuid.test(bill)) ||
        !["open", "overdue", "settled", "cancelled", "all"].includes(scope) ||
        search_text.length > 100
      )
        return problem("Zkontrolujte filtr a stránku.", 400);
      const { data, error } =
        view === "history"
          ? await user.service.rpc("pilot_bill_history", {
              target_org: org,
              bill,
              page_number,
            })
          : await user.service.rpc("list_pilot_bills", {
              target_org: org,
              scope,
              search_text,
              page_number,
            });
      if (error || !data) throw Error();
      return success(data);
    }
    const started = new Date();
    const day = todayInTimeZone(started);
    const items: CashItem[] = [];
    const seen = new Set<string>();
    let total: number | undefined;
    const pending = today(user).catch(() => null);
    // Not part of the balance: a failure is reported as unknown, never as zero.
    const recurring = Promise.resolve(
      user.service
        .from("invoice_recurrences")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org)
        .eq("active", true)
        .lte("next_on", day),
    ).then(
      ({ count, error }) => (error ? null : count),
      () => null,
    );
    do {
      const { data, count, error } = await user.service
        .rpc("pilot_cash_items", { target_org: org }, { count: "exact" })
        .order("direction")
        .order("id")
        .range(items.length, items.length + 499);
      if (
        error ||
        !data ||
        count === null ||
        count > 20000 ||
        (total !== undefined && count !== total) ||
        items.length + data.length > count ||
        (!data.length && count > items.length)
      )
        throw Error();
      total = count;
      for (const item of data) {
        const key = item.direction + item.id;
        if (seen.has(key)) throw Error();
        items.push(item);
        seen.add(key);
      }
    } while (items.length < total);
    const summary = await pending;
    if (
      !summary ||
      summary.review === null ||
      summary.payments === null ||
      day !== todayInTimeZone(new Date())
    )
      throw Error();
    const { accounts, review, payments } = summary;
    const openings: Record<string, number> = {};
    for (const account of accounts) {
      if (
        account.closingMinor === null ||
        accounts.some((a) => a.currency === account.currency && !a.current)
      )
        continue;
      openings[account.currency] =
        (openings[account.currency] ?? 0) + account.closingMinor;
    }
    forecast(day, items, openings, "expected");
    return success({
      org,
      day,
      checkedAt: started.toISOString(),
      items,
      openings,
      payments,
      review,
      recurring: await recurring,
      accounts,
      editable: !user.support,
    } satisfies FinanceSnapshot);
  } catch {
    return problem("Finanční přehled nelze ověřit. Zkuste to znovu.", 503);
  }
}

export async function POST(request: Request) {
  if (
    !isSameOriginMutation(request) ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return problem("Nepovolený požadavek.", 403);
  const user = await getRequestIdentity();
  if (!user) return problem("Přihlaste se znovu.", 401);
  const org = user.membership.organization_id;
  if (
    !pilotOrg(org) ||
    !canManageInvoices(user.membership.role) ||
    user.support
  )
    return problem("Nemáte oprávnění.", 403);
  const body = await request.json().catch(() => null);
  if (body?.state === "allocate" && body.org === org) {
    if (
      typeof body.entry !== "string" ||
      !uuid.test(body.entry) ||
      !Array.isArray(body.parts) ||
      !body.parts.length ||
      body.parts.length > 50
    )
      return problem("Zkontrolujte rozdělení platby.", 400);
    const parts = [];
    const seen = new Set<string>();
    try {
      for (const part of body.parts) {
        if (
          typeof part?.id !== "string" ||
          !uuid.test(part.id) ||
          seen.has(part.id.toLowerCase()) ||
          !Number.isSafeInteger(part.revision) ||
          part.revision < 1
        )
          throw Error();
        seen.add(part.id.toLowerCase());
        parts.push({
          id: part.id,
          revision: part.revision,
          minor: paymentMinor(part.amount),
        });
      }
    } catch {
      return problem("Zkontrolujte doklady a částky.", 400);
    }
    const { data, error } = await user.service.rpc("allocate_debit", {
      target_org: org,
      actor_user: user.user.id,
      entry: body.entry,
      parts,
    });
    if (error?.code === "22023")
      return problem("Zkontrolujte součet, měnu a zůstatky faktur.", 400);
    if (error?.code === "40001" || error?.code === "23505")
      return problem("Platba nebo faktura se změnila. Obnovte seznam.", 409);
    if (error || data !== parts.length)
      return problem("Rozdělení nelze potvrdit. Zkontrolujte historii.", 503);
    return success({ count: data });
  }
  if (
    !body ||
    body.org !== org ||
    typeof body.id !== "string" ||
    !uuid.test(body.id) ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    ![
      "open",
      "settled",
      "cancelled",
      "edit",
      "payment",
      "reverse",
      "bank",
    ].includes(body.state) ||
    (body.state === "bank" &&
      (typeof body.entry !== "string" || !uuid.test(body.entry))) ||
    (body.supplierIco !== undefined &&
      (typeof body.supplierIco !== "string" ||
        !/^(?:[0-9]{8})?$/.test(body.supplierIco))) ||
    (body.vs !== undefined &&
      (typeof body.vs !== "string" || !/^\d{0,10}$/.test(body.vs))) ||
    (!body.revision && body.state !== "open")
  )
    return problem("Zkontrolujte firmu a doklad.", 400);
  let fields;
  let payment;
  try {
    if (body.revision === 0 || body.state === "edit") fields = parseBill(body);
    if (body.state === "payment") payment = paymentMinor(body.amount);
  } catch {
    return problem(
      "Zkontrolujte číslo dokladu, dodavatele, částku, měnu a datum.",
      400,
    );
  }
  const args = {
    target_org: org,
    actor_user: user.user.id,
    bill: body.id,
    expected_revision: body.revision,
  };
  const { data, error } =
    body.state === "bank"
      ? await user.service.rpc("confirm_outgoing", {
          ...args,
          entry: body.entry,
        })
      : fields
        ? await user.service.rpc("save_received_bill", {
            ...args,
            ...fields,
            next_state: body.state,
            vendor_ico: body.supplierIco ?? "",
            symbol: body.vs ?? "",
          })
        : await user.service.rpc("record_pilot_bill", {
            ...args,
            next_state: body.state,
            ...(payment ? { minor: payment } : {}),
          });
  if (error) {
    if (error.code === "22023")
      return problem(
        "Ověřte stav dokladu a zbývající částku. U částečně uhrazené faktury nejprve vraťte úhrady.",
        400,
      );
    if (error.code === "23505")
      return problem(
        "Tento doklad už je v evidenci. Zkontrolujte IČO, dodavatele a číslo faktury.",
        409,
      );
    if (error.code === "40001")
      return problem("Závazek se změnil. Obnovte seznam.", 409);
    return problem("Závazek se nepodařilo uložit. Ověřte seznam.", 503);
  }
  return success({ revision: data });
}
