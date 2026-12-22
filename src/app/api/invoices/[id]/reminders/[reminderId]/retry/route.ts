import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
// Lokální proměnná v této routě se jmenuje logError, proto alias.
import { logError as logFailure } from "@/lib/structured-log";
import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { ReminderChangedError, sendReminderEmail } from "@/lib/email";
import { generateInvoicePdf, invoicePdfFilename } from "@/lib/invoice-pdf";
import { compareDate, evaluateReminderEligibility, hasReminderAttemptBudget, MAX_MANUAL_REMINDER_ATTEMPTS, todayInTimeZone, type ReminderIneligibleReason } from "@/lib/reminders";
import { isSameOriginMutation } from "@/lib/request-security";
import { nullableRpcString } from "@/lib/supabase-server";
import { INVOICE_REMINDER_POLICY_STATE_SELECT, reminderDatabaseError } from "@/lib/reminder-automation-query";
import type { Invoice, ReminderStage } from "@/types/invoice";

const atCronTime = (date: string) => `${date}T06:00:00.000Z`;
const REMINDER_INELIGIBLE_MESSAGES: Record<ReminderIneligibleReason, { error: string; status: number }> = {
  invoice_not_open: { error: "U zaplacené nebo stornované faktury nelze upomínku odeslat.", status: 409 },
  reminders_paused: { error: "Nejprve u této faktury znovu zapněte automatické upomínky.", status: 409 },
  policy_inactive: { error: "Automatické upomínky jsou pro celou firmu pozastavené.", status: 409 },
  suppressed: { error: "Na tuto adresu nelze odesílat. Opravte kontaktní e-mail odběratele a zkuste to znovu.", status: 409 },
  schedule_stale: { error: "Tato upomínka už neodpovídá aktuálnímu plánu. Vyčkejte na další naplánovaný krok.", status: 409 },
};
type Context = { params: Promise<{ id: string; reminderId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: "Požadavek pochází z nepovoleného webu." }, { status: 403 });
  }
  const { id, reminderId } = await params;
  const identity = await getRequestIdentity();
  if (!identity) return NextResponse.json({ error: "Nejste přihlášený uživatel." }, { status: 401 });
  if (!canManageInvoices(identity.membership.role)) {
    return NextResponse.json({ error: "Nemáte oprávnění upomínku odeslat." }, { status: 403 });
  }

  const organizationId = identity.membership.organization_id;
  const { data: log, error: logError } = await identity.service.from("reminder_log")
    .select("id, invoice_id, stage, scheduled_for, status, attempt_count, error_message")
    .eq("id", reminderId).eq("invoice_id", id).eq("organization_id", organizationId).maybeSingle();
  if (logError) {
    logFailure("Upomínku se nepodařilo načíst", logError, { invoice_id: id, reminder_id: reminderId });
    return apiError(request, "Upomínku se nepodařilo načíst.", 500, "reminder_read_failed");
  }
  if (!log) return NextResponse.json({ error: "Upomínka nebyla nalezena." }, { status: 404 });
  if (log.status !== "failed") {
    return NextResponse.json({ error: "Znovu lze odeslat pouze neúspěšnou upomínku." }, { status: 409 });
  }
  if (!hasReminderAttemptBudget({ ...log, status: "failed" }, MAX_MANUAL_REMINDER_ATTEMPTS)) {
    return NextResponse.json({ error: "Upomínka už vyčerpala bezpečný limit pokusů. Zkontrolujte adresu a kontaktujte odběratele jiným způsobem." }, { status: 409 });
  }

  const { data: invoice, error: invoiceError } = await identity.service.from("invoices").select("*")
    .eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (invoiceError) {
    logFailure("Fakturu pro opakování upomínky se nepodařilo načíst", invoiceError, { invoice_id: id });
    return apiError(request, "Fakturu se nepodařilo načíst.", 500, "invoice_read_failed");
  }
  if (!invoice) return NextResponse.json({ error: "Faktura nebyla nalezena." }, { status: 404 });

  const { data: suppression, error: suppressionError } = await identity.service.from("email_suppressions")
    .select("reason").eq("organization_id", organizationId)
    .eq("email", invoice.counterparty_email.toLowerCase()).maybeSingle();
  if (suppressionError) {
    logFailure("Stav e-mailové adresy se nepodařilo ověřit", suppressionError, { invoice_id: id });
    return apiError(request, "Stav e-mailové adresy se nepodařilo ověřit.", 500, "suppression_check_failed");
  }

  let policyQuery = identity.service.from("reminder_policies").select("is_active")
    .eq("organization_id", organizationId);
  policyQuery = invoice.reminder_policy_id
    ? policyQuery.eq("id", invoice.reminder_policy_id)
    : policyQuery.eq("is_default", true);
  const { data: policy, error: policyError } = await policyQuery.maybeSingle();
  if (policyError) {
    logFailure("Nastavení upomínek se nepodařilo ověřit", policyError, { invoice_id: id });
    return apiError(request, "Nastavení upomínek se nepodařilo ověřit.", 500, "reminder_policy_check_failed");
  }

  const today = todayInTimeZone();
  const eligibility = evaluateReminderEligibility({
    invoice: { ...invoice, reminder_policy: { is_active: policy?.is_active } },
    suppressed: Boolean(suppression),
    today,
    scheduledFor: log.scheduled_for,
    stage: log.stage as ReminderStage,
  });
  if (!eligibility.eligible) {
    const { error, status } = REMINDER_INELIGIBLE_MESSAGES[eligibility.reason];
    return NextResponse.json({ error }, { status });
  }
  const schedule = eligibility.schedule;
  const nextFuture = schedule.find(item => compareDate(item.scheduledFor, today) > 0) ?? null;
  const { data: template, error: templateError } = await identity.service.from("email_templates")
    .select("subject, body, reply_to, cc").eq("organization_id", organizationId)
    .eq("stage", log.stage).maybeSingle();
  if (templateError) {
    logFailure("E-mailovou šablonu se nepodařilo načíst", templateError, { invoice_id: id });
    return apiError(request, "E-mailovou šablonu se nepodařilo načíst.", 500, "email_template_read_failed");
  }

  const leaseToken = crypto.randomUUID();
  const claimedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await identity.service.from("reminder_log").update({
    status: "queued", lease_token: leaseToken, lease_expires_at: new Date(Date.now() + 300_000).toISOString(),
    attempt_count: (log.attempt_count ?? 0) + 1,
    sent_to: invoice.counterparty_email,
    error_message: null,
    updated_at: claimedAt,
  }).eq("id", reminderId).eq("status", "failed").select("id, attempt_count").maybeSingle();
  if (claimError) {
    logFailure("Nový pokus o upomínku se nepodařilo zařadit", claimError, { invoice_id: id, reminder_id: reminderId });
    return apiError(request, "Nový pokus se nepodařilo bezpečně zařadit.", 500, "reminder_claim_failed");
  }
  if (!claimed) return NextResponse.json({ error: "Upomínku už zpracovává jiný požadavek." }, { status: 409 });

  const { data: currentInvoice, error: currentInvoiceError } = await identity.service.from("invoices").select(INVOICE_REMINDER_POLICY_STATE_SELECT)
    .eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (currentInvoiceError) {
    const failure = reminderDatabaseError(`Opětovné ověření faktury ${invoice.invoice_number}`, currentInvoiceError);
    logFailure("Opětovné ověření faktury před opakováním upomínky selhalo", currentInvoiceError, { invoice_id: id, reminder_id: reminderId });
    await identity.service.from("reminder_log").update({ lease_token: null, lease_expires_at: null, status: "failed", error_message: failure, updated_at: new Date().toISOString() })
      .eq("id", reminderId).eq("lease_token", leaseToken).eq("status", "queued");
    return apiError(request, "Fakturu se nepodařilo znovu ověřit. Pokus zůstal připravený k opakování.", 500, "REMINDER_INVOICE_RECHECK_FAILED");
  }
  if (!currentInvoice || !["pending", "overdue"].includes(currentInvoice.status) || currentInvoice.due_date !== invoice.due_date || currentInvoice.reminder_policy_id !== invoice.reminder_policy_id || JSON.stringify(currentInvoice.reminder_days_snapshot) !== JSON.stringify(invoice.reminder_days_snapshot)) {
    await identity.service.from("reminder_log").update({ lease_token: null, lease_expires_at: null, status: "skipped", error_message: null, updated_at: new Date().toISOString() })
      .eq("id", reminderId).eq("lease_token", leaseToken).eq("status", "queued");
    return NextResponse.json({ error: "Faktura se mezitím změnila; upomínka nebyla odeslána." }, { status: 409 });
  }
  if (currentInvoice.reminders_paused || currentInvoice.reminder_policy?.is_active === false) {
    await identity.service.from("reminder_log").update({ lease_token: null, lease_expires_at: null, status: "failed", error_message: log.error_message, updated_at: new Date().toISOString() })
      .eq("id", reminderId).eq("lease_token", leaseToken).eq("status", "queued");
    return NextResponse.json({ error: "Upomínky byly mezitím pozastavené; e-mail nebyl odeslán." }, { status: 409 });
  }
  const { data: currentSuppression, error: currentSuppressionError } = await identity.service.from("email_suppressions")
    .select("reason").eq("organization_id", organizationId)
    .eq("email", currentInvoice.counterparty_email.toLowerCase()).maybeSingle();
  if (currentSuppressionError || currentSuppression) {
    await identity.service.from("reminder_log").update({ lease_token: null, lease_expires_at: null, status: "failed", error_message: log.error_message, updated_at: new Date().toISOString() })
      .eq("id", reminderId).eq("lease_token", leaseToken).eq("status", "queued");
    return NextResponse.json({ error: currentSuppressionError ? "Stav e-mailové adresy se mezitím nepodařilo ověřit." : "E-mailová adresa byla mezitím zablokována; zpráva nebyla odeslána." }, { status: currentSuppressionError ? 500 : 409 });
  }

  try {
    const { data: company, error: companyError } = await identity.service.from("organizations")
      .select("name, ico, dic, registered_address, operating_address, phone, email, bank_account_czk, bank_account_eur, vat_payer, logo_path, bank_accounts:organization_bank_accounts(account, currency)")
      .eq("id", organizationId).maybeSingle();
    if (companyError || !company) throw new Error("Firemní údaje pro e-mail se nepodařilo načíst.");
    const attachment = { filename: invoicePdfFilename(currentInvoice as Invoice), content: await generateInvoicePdf(currentInvoice as Invoice, company) };
    const result = await sendReminderEmail({
      reminderClaim: { id: reminderId, leaseToken },
      to: currentInvoice.counterparty_email,
      invoice: currentInvoice as Invoice,
      stage: log.stage as ReminderStage,
      idempotencyKey: `reminder-${reminderId}`,
      template,
      company,
      attachment,
    });
    if (result.error) throw new Error(result.error.message);
    const sentAt = new Date().toISOString();
    const { data: completed, error: completionError } = await identity.service.rpc("complete_claimed_reminder_send", {
      target_lease_token: leaseToken,
      target_log_id: reminderId,
      provider_id: result.data?.id ?? null,
      sent_time: sentAt,
      next_time: nullableRpcString(nextFuture ? atCronTime(nextFuture.scheduledFor) : null),
    });
    if (completionError || !completed) throw new Error("Odeslání se nepodařilo potvrdit v databázi.");
    return NextResponse.json({
      reminder: { id: reminderId, status: "sent", sent_at: sentAt, attempt_count: claimed.attempt_count, error_message: null },
      invoice: { id, reminders_sent: Number(currentInvoice.reminders_sent) + 1, last_reminder_at: sentAt, next_reminder_at: nextFuture ? atCronTime(nextFuture.scheduledFor) : null },
    });
  } catch (cause) {
    if (cause instanceof ReminderChangedError) {
      await identity.service.rpc("skip_claimed_reminder_job", { target_log_id: reminderId, target_lease_token: leaseToken, skipped_time: new Date().toISOString() });
      return NextResponse.json({ error: "Stav faktury nebo upomínky se změnil. Zpráva nebyla odeslána." }, { status: 409 });
    }
    const failedAt = new Date().toISOString();
    await identity.service.from("reminder_log").update({
      status: "failed", lease_token: null, lease_expires_at: null,
      error_message: cause instanceof Error ? cause.message.slice(0, 1000) : "Neznámá chyba",
      updated_at: failedAt,
    }).eq("id", reminderId).eq("lease_token", leaseToken).eq("status", "queued");
    logFailure("Opakované odeslání upomínky selhalo", cause, { invoice_id: id, reminder_id: reminderId });
    return apiError(request, "E-mail se nepodařilo odeslat. Pokus zůstal bezpečně uložený v historii.", 502, "reminder_retry_send_failed");
  }
}
