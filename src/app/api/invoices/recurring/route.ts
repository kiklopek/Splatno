import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { apiError } from "@/lib/api-response";
import { InvoiceCreationError } from "@/lib/invoice-creation";
import { InvoiceIssueError } from "@/lib/invoice-issue-server";
import { RECURRENCE_INTERVALS } from "@/lib/invoice-recurrence";
import {
  issueRecurrence,
  listRecurrences,
  recurrenceSource,
  saveRecurrence,
  setRecurrenceActive,
  skipRecurrence,
} from "@/lib/invoice-recurrence-server";
import { isIsoDate } from "@/lib/invoice-validation";
import { pilotOrg } from "@/lib/pilot/policy";
import { isSameOriginMutation } from "@/lib/request-security";
import { logError, requestId } from "@/lib/structured-log";

const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-5][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

function failure(request: Request, cause: unknown) {
  if (cause instanceof InvoiceCreationError && cause.status < 500)
    return reply({ error: cause.message, ...(cause instanceof InvoiceIssueError ? { code: cause.code } : {}) }, cause.status);
  logError("Opakovanou fakturu se nepodařilo zpracovat", cause, { request_id: requestId(request) });
  return apiError(request, "Opakované faktury se nepodařilo zpracovat. Zkuste to znovu.", 503, "recurrence_failed");
}

export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity) return reply({ error: "Přihlaste se znovu." }, 401);
  if (!pilotOrg(identity.membership.organization_id) || !canManageInvoices(identity.membership.role))
    return reply({ error: "Opakované faktury nejsou dostupné." }, 403);
  const source = new URL(request.url).searchParams.get("source");
  if (source !== null && !uuid.test(source)) return reply({ error: "Neplatná faktura." }, 400);
  try {
    return reply(source ? { source: await recurrenceSource(identity, source) } : { recurrences: await listRecurrences(identity), editable: !identity.support });
  } catch (cause) {
    return failure(request, cause);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return reply({ error: "Požadavek pochází z nepovoleného webu." }, 403);
  const identity = await getRequestIdentity();
  if (!identity) return reply({ error: "Přihlaste se znovu." }, 401);
  if (!pilotOrg(identity.membership.organization_id) || !canManageInvoices(identity.membership.role) || identity.support)
    return reply({ error: "Nemáte oprávnění měnit opakované faktury." }, 403);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = body?.id;
  if (typeof id !== "string" || !uuid.test(id)) return reply({ error: "Neplatný požadavek." }, 400);
  const period = typeof body?.period === "string" && isIsoDate(body.period) ? body.period : null;
  try {
    switch (body?.action) {
      case "save": {
        const { interval_months, next_on, due_days } = body;
        if (
          !RECURRENCE_INTERVALS.some(([months]) => months === interval_months) ||
          typeof next_on !== "string" || !isIsoDate(next_on) ||
          !Number.isInteger(due_days) || Number(due_days) < 0 || Number(due_days) > 365
        )
          return reply({ error: "Zkontrolujte interval, datum a splatnost." }, 400);
        await saveRecurrence(identity, { source: id, interval_months: Number(interval_months), next_on, due_days: Number(due_days) });
        return reply({ ok: true });
      }
      case "pause":
      case "resume":
        await setRecurrenceActive(identity, id, body.action === "resume");
        return reply({ ok: true });
      case "skip":
        if (!period) return reply({ error: "Neplatné období." }, 400);
        await skipRecurrence(identity, id, period);
        return reply({ ok: true });
      case "issue":
        if (!period || typeof body.expected_total !== "number" || !Number.isFinite(body.expected_total))
          return reply({ error: "Neplatné období nebo částka." }, 400);
        return reply({ invoice: await issueRecurrence(identity, id, period, body.expected_total) }, 201);
      default:
        return reply({ error: "Neplatný požadavek." }, 400);
    }
  } catch (cause) {
    return failure(request, cause);
  }
}
