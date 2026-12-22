import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Invoice } from "@/types/invoice";

vi.mock("server-only", () => ({}));

// email.ts posílá upomínky skutečným zákazníkům a neměl jediný test.
// Ověřuje se tu to, co může způsobit skutečnou škodu: odeslání z vývoje
// na cizí adresu, dvojí doručení, a odeslání bez konfigurace.

const suppression = vi.hoisted(() => ({ authorized: true as boolean | null, blocked: [] as string[], failed: false, org: "", payload: null as null | Record<string, unknown>, stageFailed: false }));

const sent: Array<{ payload: Record<string, unknown>; options: Record<string, unknown> }> = [];

vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (payload: Record<string, unknown>, options: Record<string, unknown>) => {
        sent.push({ payload, options });
        return { data: { id: "msg-1" }, error: null };
      },
    };
  },
}));

vi.mock("@/lib/supabase-server", () => ({
  createServiceClient: () => {
    return { rpc: async (name: string, args: { email_payload: Record<string, unknown> }) => {
      if (name === "authorize_reminder_dispatch") return { data: suppression.authorized, error: suppression.authorized === null ? {} : null };
      if (name !== "stage_invoice_email") throw new Error("Unexpected RPC");
      if (suppression.stageFailed) return { data: null, error: { message: "db down" } };
      suppression.payload ??= JSON.parse(JSON.stringify(args.email_payload));
      return { data: suppression.payload, error: null };
    }, from: (table: string) => {
      if (table !== "email_suppressions") throw new Error("Company must be supplied by caller");
      let recipients: string[] = [];
      const query = { select: () => query, eq: (_key: string, value: string) => { suppression.org = value; return query; },
        in: (_key: string, values: string[]) => { recipients = values; return query; },
        limit: async () => ({ data: suppression.blocked.filter(email => recipients.includes(email)).map(email => ({ email })), error: suppression.failed ? { message: "db down" } : null }) };
      return query;
    } };
  },
}));

const invoice = {
  id: "1", organization_id: "org-1", invoice_number: "FV-2026-001",
  counterparty_name: "Dvořák s.r.o.", counterparty_email: "odber@example.com",
  variable_symbol: "2026001", amount: 12100, amount_without_vat: 10000,
  vat_rate: 21, paid_amount: 0, currency: "CZK",
  issue_date: "2026-01-05", due_date: "2026-01-19", status: "pending",
} as unknown as Invoice;

const company = {
  name: "R. Hlavica s.r.o.", ico: "26296039", dic: "CZ26296039",
  registered_address: "Náměstí Svobody 12", operating_address: null,
  phone: "+420123456789", email: "info@example.cz",
  bank_account_czk: "6786420257/0100", bank_account_eur: null,
};

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  suppression.authorized = true;
  sent.length = 0;
  suppression.blocked = []; suppression.failed = false; suppression.org = ""; suppression.payload = null; suppression.stageFailed = false;
  process.env.RESEND_API_KEY = "re_test";
  process.env.REMINDER_EMAIL_FROM = "Splatno <test@example.cz>";
  delete process.env.LOCAL_EMAIL_RECIPIENT_ALLOWLIST;
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

const send = async (extra: Record<string, unknown> = {}) => {
  const { sendReminderEmail } = await import("./email");
  return sendReminderEmail({
    to: "odber@example.com",
    invoice,
    stage: "overdue",
    idempotencyKey: "reminder-abc",
    company,
    ...extra,
  });
};

describe("sendReminderEmail", () => {
  it("replays the exact persisted provider payload, including PDF bytes", async () => {
    const delivery = { id: "delivery", leaseToken: "lease" };
    await send({ delivery, attachment: { filename: "Faktura.pdf", content: new Uint8Array([1,2,3]) } });
    const first = structuredClone(sent[0].payload);
    await send({ delivery, attachment: { filename: "Faktura.pdf", content: new Uint8Array([4,5,6]) } });
    expect(sent[1].payload).toEqual(first);
    expect((sent[0].payload.attachments as Array<{content: string}>)[0].content).toBe("AQID");
  });
  it("does not contact Resend if the exact request cannot be persisted", async () => {
    suppression.stageFailed = true;
    await expect(send({ delivery: { id: "delivery", leaseToken: "lease" } })).rejects.toThrow("Obsah e-mailu");
    expect(sent).toHaveLength(0);
  });
  it.each([undefined, "issue"] as const)("blocks suppressed recipients for purpose %s before contacting the provider", async purpose => {
    suppression.blocked = ["odber@example.com"];
    await expect(send({ to: " ODBER@example.com ", purpose })).rejects.toThrow("blokovaná");
    expect(sent).toHaveLength(0);
    expect(suppression.org).toBe("org-1");
  });
  it("blocks a suppressed CC and fails closed when suppression lookup fails", async () => {
    suppression.blocked = ["copy@example.com"];
    await expect(send({ template: { body: "Test", subject: "Test", cc: ["copy@example.com"] } })).rejects.toThrow("blokovaná");
    suppression.failed = true;
    await expect(send()).rejects.toThrow("nepodařilo ověřit");
    expect(sent).toHaveLength(0);
  });
  it("brands password recovery with the same default PNG", async () => {
    process.env.APP_BASE_URL = "https://app.example.cz";
    process.env.AUTH_EMAIL_DELIVERY_ENABLED = "true";
    const { sendPasswordRecoveryEmail } = await import("./password-recovery-server");
    await sendPasswordRecoveryEmail({ email: "user@example.com", recoveryUrl: "https://app.example.cz/reset-password", userId: "fixture" });
    expect(sent[0].payload.html).toContain('src="https://app.example.cz/brand/splatno-auth-mark.png"');
    expect(sent[0].payload.html).toContain("https://app.example.cz/reset-password");
  });
  it("embeds the current Splatno fallback PNG in the outgoing email", async () => {
    process.env.APP_BASE_URL = "https://app.example.cz";
    await send();
    expect(sent[0].payload.html).toContain('src="cid:splatno-email-mark"');
    const logo = (sent[0].payload.attachments as Array<{ contentId?: string; content: Buffer }>).find(item => item.contentId === 'splatno-email-mark');
    expect(logo?.content.equals(await (await import('node:fs/promises')).readFile('public/brand/splatno-auth-mark.png'))).toBe(true);
    expect(sent[0].payload.html).toContain('alt="Splatno"');
    expect(sent[0].payload.subject).toContain(company.name);
  });

  it("preserves the organization's versioned logo in the outgoing email", async () => {
    process.env.APP_BASE_URL = "https://app.example.cz";
    await send({ company: { ...company, logo_path: "/logo/company?v=42" } });
    expect(sent[0].payload.html).toContain('src="https://app.example.cz/logo/company?v=42"');
    expect(sent[0].payload.html).not.toContain("splatno-auth-mark.png");
  });
  it("sends to the testing mailbox only when enabled, retaining other issuer blocks", async () => {
    const ownCompany = { ...company, email: "info@hlavica.cz" };
    delete process.env.REMINDER_TEST_RECIPIENTS;
    await expect(send({ to: "adam@hlavica.cz", company: ownCompany })).rejects.toThrow(/vystavitele/);
    process.env.REMINDER_TEST_RECIPIENTS = "adam@hlavica.cz";
    await send({ to: "adam@hlavica.cz", company: ownCompany });
    expect(sent[0].payload.to).toBe("adam@hlavica.cz");
    await expect(send({ to: "info@hlavica.cz", company: ownCompany })).rejects.toThrow(/vystavitele/);
    expect(sent).toHaveLength(1);
  });
  // Dlužník vidí, kdo mu píše: jméno věřitele, ne jen „Splatno“ (to
  // vypadalo jako phishing). Adresa zůstává naše (SPF/DKIM), odpovědi jdou
  // na e-mail firmy.
  it("sends as 'Company via Splatno' from our address", async () => {
    await send({ company: { ...company, name: "Dřevo \"Novák\" <s.r.o.>" } });
    expect(sent[0].payload.from).toBe('"Dřevo Novák s.r.o. přes Splatno" <test@example.cz>');
    expect(sent[0].payload.replyTo).toBe("info@example.cz");
  });

  it("passes an idempotency key, so a retry cannot deliver twice", async () => {
    await send();
    expect(sent[0].options.idempotencyKey).toBe("reminder-abc");
  });

  it("refuses to send when the service is not configured", async () => {
    // Tiché nedoručení upomínky je horší než hlasitá chyba -- pohledávka
    // by se tvářila jako připomenutá, a nebyla.
    delete process.env.RESEND_API_KEY;
    await expect(send()).rejects.toThrow(/nakonfigurovan/i);
    expect(sent).toHaveLength(0);
  });

  it("refuses when the sender address is missing", async () => {
    delete process.env.REMINDER_EMAIL_FROM;
    await expect(send()).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it("sends Czech subject and body with the invoice values filled in", async () => {
    await send();
    const payload = sent[0].payload as { subject: string; text: string; html: string };
    expect(payload.subject).toContain("FV-2026-001");
    expect(payload.text).toContain("FV-2026-001");
    // Diakritika musí projít až do e-mailu. Jméno odběratele ve výchozí
    // šabloně není, takže se kontroluje text, který tam skutečně je.
    expect(payload.html).toContain("Dobrý den");
    expect(payload.html).toContain("splatnosti");
  });

  it("attaches the invoice PDF when one is given", async () => {
    await send({ attachment: { filename: "Faktura-FV-2026-001.pdf", content: new Uint8Array([1, 2, 3]) } });
    const payload = sent[0].payload as { attachments?: Array<{ filename: string }> };
    expect(payload.attachments?.[0].filename).toBe("Faktura-FV-2026-001.pdf");
  });

  it("puts a payable QR code inline in the body, after the PDF", async () => {
    await send({ attachment: { filename: "Faktura-FV-2026-001.pdf", content: new Uint8Array([1, 2, 3]) } });
    const payload = sent[0].payload as { html: string; attachments: Array<{ filename: string; contentId?: string; content: Buffer }> };
    expect(payload.attachments[0].filename).toBe("Faktura-FV-2026-001.pdf");
    const qr = payload.attachments.find(item => item.contentId === "qr-platba");
    expect(qr?.filename).toBe("qr-platba.png");
    expect(qr?.content.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect(payload.html).toContain('src="cid:qr-platba"');
  });

  it("sends no QR code when the account would not pass the checksum", async () => {
    await send({ company: { ...company, bank_account_czk: "123456789/0800" } });
    const payload = sent[0].payload as { html: string; attachments?: unknown[] };
    expect(payload.attachments).toHaveLength(1);
    expect(payload.html).not.toContain("cid:qr-platba");
    expect(payload.html).toContain("cid:splatno-email-mark");
  });

  it("only sets cc when there is something to copy", async () => {
    await send();
    expect((sent[0].payload as { cc?: unknown }).cc).toBeUndefined();
    suppression.authorized = true;
  sent.length = 0;
  suppression.blocked = []; suppression.failed = false; suppression.org = ""; suppression.payload = null; suppression.stageFailed = false;
    await send({ template: { subject: "S", body: "B", cc: ["ucetni@example.cz"] } });
    expect((sent[0].payload as { cc?: string[] }).cc).toEqual(["ucetni@example.cz"]);
  });

  it("never sends a reminder to the issuer's own address or company domain", async () => {
    await expect(send({ to: "info@example.cz" })).rejects.toThrow(/vystavitele/);
    await expect(send({ to: "kostihova@example.cz" })).rejects.toThrow(/vystavitele/);
    expect(sent).toHaveLength(0);
  });
});

describe("pojistka proti odeslání z vývoje", () => {
  // Bez téhle pojistky by lokální běh nebo testovací prostředí poslaly
  // upomínku skutečnému odběrateli. To je nevratné.
  it("blocks a recipient outside the local allowlist", async () => {
    process.env.LOCAL_EMAIL_RECIPIENT_ALLOWLIST = "test-admin@hlavica.cz";
    await expect(send({ to: "skutecny-zakaznik@example.com" })).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });

  it("lets an allowlisted recipient through", async () => {
    process.env.LOCAL_EMAIL_RECIPIENT_ALLOWLIST = "test-admin@customer.cz";
    await send({ to: "test-admin@customer.cz" });
    expect(sent).toHaveLength(1);
  });

  it("checks copies too, not just the main recipient", async () => {
    process.env.LOCAL_EMAIL_RECIPIENT_ALLOWLIST = "test-admin@customer.cz";
    await expect(
      send({ to: "test-admin@customer.cz", template: { subject: "S", body: "B", cc: ["cizi@example.com"] } }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(0);
  });
});

it("never reaches the provider when a payment arrives during preparation or the guard fails", async () => {
  const reminderClaim = { id: "job", leaseToken: "worker" };
  suppression.authorized = false;
  await expect(send({ reminderClaim })).rejects.toThrow("Stav faktury");
  suppression.authorized = null;
  await expect(send({ reminderClaim })).rejects.toThrow("nelze ověřit");
  expect(sent).toHaveLength(0);
  suppression.authorized = true;
  await send({ reminderClaim });
  expect(sent).toHaveLength(1);
});
