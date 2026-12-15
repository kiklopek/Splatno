import { describe, it, expect } from "vitest";
import { today } from "./today";
import type { RequestIdentity } from "@/lib/auth";

const invoice = {
  id: "inv-1",
  invoice_number: "FV-1",
  due_date: "2026-12-01",
  counterparty_email: "customer@example.test",
  reminders_paused: false,
  updated_at: "2026-12-10T00:00:00Z",
  counterparty_name: "Odběratel",
  amount: 100,
  paid_amount: 0,
  currency: "CZK",
};

const tables: Record<string, { data: unknown; count: number | null }> = {
  organizations: {
    data: {
      auto_booking: "vs",
      name: "Firma",
      pilot_approved_at: "2026-11-01",
      bank_account_czk: null,
      bank_account_eur: null,
    },
    count: null,
  },
  organization_bank_accounts: { data: [], count: 0 },
  bank_statement_imports: { data: [], count: 0 },
  bank_payments: { data: null, count: 0 },
  invoices: { data: [invoice], count: 1 },
};

// Supabase builder: každý filtr vrací sebe, výsledek se čte await/then.
function builder(result: { data: unknown; count: number | null }) {
  const self: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ ...result, error: null }).then(resolve),
  };
  for (const method of [
    "select",
    "eq",
    "in",
    "lt",
    "neq",
    "not",
    "order",
    "limit",
    "range",
  ])
    self[method] = () => self;
  self.single = () => Promise.resolve({ ...result, error: null });
  return self;
}

function identity(history: unknown): RequestIdentity {
  let reviewed = false;
  return {
    membership: { organization_id: "org-1", role: "admin" },
    support: false,
    service: {
      from: (table: string) => {
        // bank_statement_imports se volá dvakrát: výpisy, pak počet v review.
        if (table === "bank_statement_imports" && reviewed)
          return builder({ data: null, count: 0 });
        if (table === "bank_statement_imports") reviewed = true;
        return builder(tables[table]);
      },
      rpc: () => Promise.resolve({ data: history, error: null }),
    },
  } as unknown as RequestIdentity;
}

const event = (revision: number, kind: string) => ({
  invoice_id: invoice.id,
  kind,
  revision,
  follow_on: "2026-12-14",
  note: "private",
  created_at: "2026-12-11",
});

describe("today() a historie jednání", () => {
  it("selže, když RPC nevrátí historii (null)", async () => {
    await expect(today(identity(null))).rejects.toThrow(
      "Historii nelze ověřit.",
    );
  });

  it("selže, když RPC vrátí objekt místo pole", async () => {
    await expect(today(identity({}))).rejects.toThrow("Historii nelze ověřit.");
  });

  it("ověřeně prázdnou historii bere jako žádné jednání", async () => {
    const result = await today(identity([]));
    expect(result.items[0].events).toEqual([]);
    expect(result.items[0].reason).not.toBe("Otevřený spor");
  });

  it("bere nejvyšší revizi bez ohledu na pořadí z RPC", async () => {
    const result = await today(
      identity([event(1, "resolved"), event(3, "dispute"), event(2, "promise")]),
    );
    expect(result.items[0].events.map((e) => e.revision)).toEqual([3, 2, 1]);
    expect(result.items[0].reason).toBe("Prověřit spor");
    expect(result.items[0].reminder.blockers).toContain(
      "Nejdřív prověřte a uzavřete spor v historii jednání.",
    );
  });

  it("neztratí spor, když dorazí jako první řádek uzavřený záznam", async () => {
    const result = await today(
      identity([event(1, "resolved"), event(2, "dispute")]),
    );
    expect(result.items[0].reminder.blockers).toContain(
      "Nejdřív prověřte a uzavřete spor v historii jednání.",
    );
    expect(result.items[0].reminder.preview).toBeNull();
  });

  it("selže u neúplné historie bez použitelné revize", async () => {
    await expect(
      today(identity([{ ...event(1, "dispute"), revision: null }])),
    ).rejects.toThrow("Historii jednání nelze ověřit.");
  });

  it("selže, když dva záznamy sdílejí nejvyšší revizi", async () => {
    await expect(
      today(identity([event(2, "resolved"), event(2, "dispute")])),
    ).rejects.toThrow("Historii jednání nelze ověřit.");
  });
});
