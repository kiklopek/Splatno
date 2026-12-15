import { describe, it, expect } from "vitest";
import { reminderReadiness } from "./reminder-readiness";

// Nepřátelské kombinace pro náhled upomínky. Náhled (preview) smí vzniknout
// jen tehdy, když je všechno prokazatelně v pořádku. Každá nejistota — spor,
// chybějící nebo zastaralá data, hraniční datum, nesoulad měny — ho musí
// zablokovat. Fiktivní data, žádné reálné údaje.

type Bill = Parameters<typeof reminderReadiness>[0];
type Last = Parameters<typeof reminderReadiness>[1];
type Ctx = Parameters<typeof reminderReadiness>[2];

const bill: Bill = {
  invoice_number: "FV-1",
  amount: 1000,
  paid_amount: 0,
  due_date: "2026-12-10",
  counterparty_email: "odberatel@example.test",
  currency: "CZK",
  reminders_paused: false,
};
const ctx: Ctx = {
  day: "2026-12-15",
  payments: 0,
  review: 0,
  accounts: [{ currency: "CZK", current: true }],
};
const ev = (kind: string, follow_on: string | null, revision = 1): Last => ({
  kind,
  revision,
  follow_on,
  note: "interní poznámka",
  created_at: "2026-12-11T10:00:00Z",
});
const run = (b: Partial<Bill> = {}, last?: Last, c: Partial<Ctx> = {}) =>
  reminderReadiness({ ...bill, ...b }, last, { ...ctx, ...c });

describe("kontrolní vzorek", () => {
  it("čistý stav dává náhled (jinak by ostatní testy nic nedokazovaly)", () => {
    expect(run().reminder.preview).toMatch(/1\s000,00 CZK/);
  });
});

describe("vyřešený spor", () => {
  it("vyřešený spor sám neodblokuje náhled, když chybí ověření plateb", () => {
    const r = run({}, ev("resolved", "2026-12-14"), { payments: null });
    expect(r.reminder.preview).toBeNull();
    expect(r.reason).toBe("Ověřit úhradu");
  });
  it("vyřešený spor + nepřiřazená platba → bez náhledu", () => {
    expect(run({}, ev("resolved", null), { payments: 1 }).reminder.preview).toBeNull();
  });
  it("vyřešený spor + pozastavené upomínky → bez náhledu", () => {
    expect(run({ reminders_paused: true }, ev("resolved", null)).reminder.preview).toBeNull();
  });
  it("vyřešený spor + zaplaceno → bez náhledu", () => {
    expect(run({ paid_amount: 1000 }, ev("resolved", null)).reminder.preview).toBeNull();
  });
  it.each(["dispute", "promise", "note", "", "RESOLVED", "resolved "])(
    "neznámý nebo jen podobný druh „%s“ se nepovažuje za vyřešený",
    (kind) => {
      expect(run({}, ev(kind, null)).reminder.preview).toBeNull();
    },
  );
  it("náhled neobsahuje interní poznámku ani e-mail", () => {
    const p = run({}, ev("resolved", null)).reminder.preview!;
    expect(p).not.toMatch(/interní|example\.test/);
  });
});

describe("chybějící platba a zůstatek", () => {
  it.each([
    [1000, 1000],
    [1000, 999.996], // zaokrouhlí se na 1000,00 → nic nedluží
    [1000, 1000.01],
    [0, 0],
    [-500, 0], // dobropis
    [1000, -1],
  ])("amount %d, paid %d → bez náhledu", (amount, paid_amount) => {
    expect(run({ amount, paid_amount }).reminder.preview).toBeNull();
  });
  it("haléřový zůstatek je zobrazen přesně, ne zaokrouhlen na 0", () => {
    expect(run({ amount: 1000, paid_amount: 999.99 }).reminder.preview).toContain("0,01 CZK");
  });
  it("binární zlomky se nesčítají do chybného zůstatku", () => {
    const r = run({ amount: 0.3, paid_amount: 0.1 + 0.1 });
    expect(r.balance).toBe(0.1);
  });
});

describe("zastaralá nebo chybějící data", () => {
  it.each([
    [{ review: null }],
    [{ payments: null }],
    [{ review: 2 }],
    [{ payments: 3 }],
    [{ accounts: [] }],
    [{ accounts: [{ currency: "CZK", current: false }] }],
    [{ accounts: [{ currency: "CZK", current: true }, { currency: "EUR", current: false }] }],
  ] as Partial<Ctx>[][])("%j → bez náhledu a s kontrolou plateb", (c) => {
    const r = run({}, undefined, c);
    expect(r.reminder.preview).toBeNull();
    expect(r.reminder.checkPayments).toBe(true);
  });
  it.each([
    ["review undefined", { review: undefined }],
    ["payments undefined", { payments: undefined }],
    ["review NaN", { review: Number.NaN }],
    ["payments NaN", { payments: Number.NaN }],
    ["review záporné", { review: -1 }],
    ["payments neceločíselné", { payments: 0.5 }],
    ["review Infinity", { review: Number.POSITIVE_INFINITY }],
  ])("%s (nenačtený počet) se nesmí brát jako 0", (_label, c) => {
    expect(run({}, undefined, c as unknown as Partial<Ctx>).reminder.preview).toBeNull();
  });
});

describe("hraniční data", () => {
  it("splatnost dnes není po splatnosti", () => {
    expect(run({ due_date: ctx.day }).reminder.preview).toBeNull();
  });
  it("splatnost včera je po splatnosti", () => {
    expect(run({ due_date: "2026-12-14" }).reminder.preview).not.toBeNull();
  });
  it.each(["2026-02-30", "2026-12-1", "10.12.2026", "", "2026-12-10T00:00:00Z"])(
    "neplatná splatnost „%s“ blokuje",
    (due_date) => {
      expect(run({ due_date }).reminder.preview).toBeNull();
    },
  );
  it("přelom roku: splatnost 31. 12., dnes 1. 1.", () => {
    expect(
      run({ due_date: "2026-12-31" }, undefined, { day: "2027-01-01" }).reminder.preview,
    ).toContain("31. 12. 2026");
  });
  it("příslib na dnes i po termínu blokuje", () => {
    for (const f of [ctx.day, "2026-12-14", "2026-12-16"])
      expect(run({}, ev("promise", f)).reminder.preview).toBeNull();
  });
  it.each(["", "15.12.2026", "x", "2026-13-01", "9999-99-99"])(
    "neplatné „dnes“ (%s) nesmí udělat fakturu splatnou",
    (day) => {
      expect(run({}, undefined, { day }).reminder.preview).toBeNull();
    },
  );
});

describe("měny", () => {
  it("faktura v EUR bez eurového účtu → bez náhledu", () => {
    expect(run({ currency: "EUR" }).reminder.preview).toBeNull();
  });
  it("faktura v EUR, eurový účet zastaralý → bez náhledu", () => {
    const accounts = [
      { currency: "CZK", current: true },
      { currency: "EUR", current: false },
    ];
    expect(run({ currency: "EUR" }, undefined, { accounts }).reminder.preview).toBeNull();
  });
  it("faktura v EUR s aktuálním eurovým účtem ukáže EUR, ne CZK", () => {
    const accounts = [{ currency: "EUR", current: true }];
    const p = run({ currency: "EUR", amount: 250.5 }, undefined, { accounts }).reminder.preview;
    expect(p).toContain("250,50 EUR");
    expect(p).not.toContain("CZK");
  });
  it.each(["czk", " CZK", "Kč", ""])("měna faktury „%s“ se neshodne s účtem CZK", (currency) => {
    expect(run({ currency }).reminder.preview).toBeNull();
  });
});
