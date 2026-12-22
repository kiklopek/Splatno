import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import QRCode from "qrcode";
import { Resend } from "resend";
import { invoiceSpayd } from "@/lib/czech-payment";
import type { Json } from "@/types/database";
import type { Invoice, ReminderStage } from "@/types/invoice";
import { interpolateReminderTemplate, reminderTemplateValues } from "@/lib/reminder-template";
import { defaultReminderTemplates } from "@/lib/reminder-defaults";
import { reminderEmailSubject } from "@/lib/reminder-subject";
import { reminderLogoUrl, renderReminderEmail, type ReminderEmailCompany } from "@/lib/reminder-email-template";
import { createServiceClient } from "@/lib/supabase-server";
import { assertLocalEmailRecipientsAllowed } from "@/lib/local-email-allowlist";
import { isBlockedReminderRecipient } from "@/lib/reminder-recipient-policy";
import { DEFAULT_EMAIL_LOGO, DEFAULT_EMAIL_LOGO_CID, safeCompanyLogoSource } from "@/lib/company-branding";

import { assertEmailRecipientsNotSuppressed } from "@/lib/email-suppression";

const QR_CONTENT_ID = "qr-platba";

function formatAmount(value: number) {
  return new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

function appBaseUrl() {
  const configuredBase = process.env.APP_BASE_URL?.trim();
  const vercelBase = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return configuredBase || (vercelBase ? `https://${vercelBase}` : "");
}

export class ReminderChangedError extends Error {}

export async function sendReminderEmail(params: {
  to: string;
  invoice: Invoice;
  stage: ReminderStage;
  purpose?: "issue";
  idempotencyKey: string;
  reminderClaim?: { id: string; leaseToken: string };
  delivery?: { id: string; leaseToken: string };
  template?: { subject: string; body: string; reply_to?: string | null; cc?: string[] | null } | null;
  company?: ReminderEmailCompany;
  attachment?: { filename: string; content: Uint8Array } | null;
}) {
  assertLocalEmailRecipientsAllowed([params.to, ...(params.template?.cc ?? [])]);
  const key = process.env.RESEND_API_KEY;
  const from = process.env.REMINDER_EMAIL_FROM;
  if (!key || !from) throw new Error("E-mailová služba není nakonfigurovaná.");

  const service = params.company ? null : createServiceClient();
  const { data: company, error: companyError } = params.company
    ? { data: params.company, error: null }
    : await service!.from("organizations")
      .select("name, ico, dic, registered_address, operating_address, phone, email, bank_account_czk, bank_account_eur, logo_path, bank_accounts:organization_bank_accounts(account, currency)")
      .eq("id", params.invoice.organization_id).single();
  if (companyError || !company) throw new Error("Firemní údaje pro e-mail se nepodařilo načíst.");
  if (isBlockedReminderRecipient(params.to, company)) {
    throw new Error("Upomínku nelze odeslat na e-mail vystavitele faktury.");
  }

  const template = params.template ?? defaultReminderTemplates[params.stage];
  // Předmět je pro všechny firmy a fáze stejný: „Firma – Faktura číslo“
  // (předmět ze šablony se už nepoužívá).
  const subject = reminderEmailSubject(company.name, params.invoice.invoice_number);
  const message = interpolateReminderTemplate(template.body, params.invoice);
  const replyTo = params.template?.reply_to ?? company.email ?? undefined;
  const inlineDefaultLogo = !safeCompanyLogoSource(company.logo_path);
  // Bundle the current fallback mark, independent of deployment/Gmail image caches.
  const logoAttachment = inlineDefaultLogo ? {
    filename: "splatno.png",
    content: await readFile(join(process.cwd(), "public", DEFAULT_EMAIL_LOGO)),
    contentId: DEFAULT_EMAIL_LOGO_CID,
    contentType: "image/png",
  } : null;
  // QR platba přímo v těle: dlužník ji načte v bance a VS se vyplní sám.
  // Inline příloha (cid:), protože data: URI Gmail blokuje. Bez platného
  // účtu QR není -- nejistý kód by poslal peníze jinam.
  const spayd = invoiceSpayd(params.invoice, company as ReminderEmailCompany);
  const qrPng = spayd
    ? await QRCode.toBuffer(spayd, { type: "png", errorCorrectionLevel: "M", margin: 1, width: 440 })
    : null;
  const paid = Number(params.invoice.paid_amount);
  const total = Number(params.invoice.amount);
  const payment = paid > 0 && paid < total
    ? { total: formatAmount(total), paid: formatAmount(paid), remaining: formatAmount(total - paid) }
    : null;
  const rendered = renderReminderEmail({
    company: company as ReminderEmailCompany,
    stage: params.stage,
    purpose: params.purpose,
    subject,
    message,
    values: reminderTemplateValues(params.invoice),
    logoUrl: reminderLogoUrl((company as ReminderEmailCompany).logo_path, appBaseUrl()),
    inlineDefaultLogo,
    replyTo,
    qrSrc: qrPng ? `cid:${QR_CONTENT_ID}` : null,
    payment,
    paymentAccount: params.invoice.payment_account ?? null,
  });

  const attachments: { filename: string; content: Buffer | string; contentId?: string; contentType?: string }[] = [
    ...(params.attachment ? [{ filename: params.attachment.filename, content: Buffer.from(params.attachment.content) }] : []),
    ...(qrPng ? [{ filename: "qr-platba.png", content: qrPng, contentId: QR_CONTENT_ID }] : []),
    ...(logoAttachment ? [logoAttachment] : []),
  ];
  let payload = {
    from: senderAs(company.name, from),
    to: params.to,
    cc: params.template?.cc?.length ? params.template.cc : undefined,
    replyTo,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    attachments: attachments.length ? attachments : undefined,
  };
  if (params.delivery) {
    // JSON-safe base64 preserves the exact attachment bytes for provider retry.
    const prepared = { ...payload, attachments: payload.attachments?.map(attachment => ({ ...attachment, content: typeof attachment.content === "string" ? attachment.content : attachment.content.toString("base64") })) };
    const { data, error } = await createServiceClient().rpc("stage_invoice_email", {
      target_org: params.invoice.organization_id, delivery_id: params.delivery.id,
      claim_token: params.delivery.leaseToken, email_payload: prepared as unknown as Json,
    });
    if (error || !data) throw new Error("Obsah e-mailu se nepodařilo připravit pro odeslání.");
    payload = data as unknown as typeof payload;
  }
  await assertEmailRecipientsNotSuppressed(params.invoice.organization_id, [payload.to, ...(payload.cc ?? [])]);
  if (params.reminderClaim) {
    const { data, error } = await createServiceClient().rpc("authorize_reminder_dispatch", {
      target_org: params.invoice.organization_id, target_invoice: params.invoice.id,
      target_log: params.reminderClaim.id, worker: params.reminderClaim.leaseToken,
      expected_update: params.invoice.updated_at, expected_paid: params.invoice.paid_amount,
      recipient: params.to,
    });
    if (error || typeof data !== "boolean") throw new Error("Před odesláním nelze ověřit úhradu.");
    if (!data) throw new ReminderChangedError("Stav faktury nebo upomínky se změnil.");
  }
  const resend = new Resend(key);
  return resend.emails.send(payload, { idempotencyKey: params.idempotencyKey });
}

/**
 * Odesílatel upomínky: „Firma X přes Splatno“ <naše adresa>. Dlužník vidí
 * věřitele (samotné „Splatno“ působilo jako phishing), adresa zůstává naše
 * kvůli SPF/DKIM. Jméno firmy se zbaví znaků, které by rozbily hlavičku From.
 */
export function senderAs(companyName: string | null | undefined, configuredFrom: string) {
  const address = /<([^<>]+)>\s*$/.exec(configuredFrom)?.[1]?.trim() ?? configuredFrom.trim();
  const name = (companyName ?? "").replace(/["<>\\\r\n]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  return name ? `"${name} přes Splatno" <${address}>` : configuredFrom;
}
