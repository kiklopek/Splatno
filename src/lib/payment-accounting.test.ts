import { describe, it, expect } from "vitest";
import {
  accountingCsv,
  accountingMonth,
  type AccountingPayment,
} from "./payment-accounting";
import { csvIdentity } from "./bank-formats/csv-identity";
import { czechAccountToIban } from "./czech-payment";
const base: AccountingPayment = {
  id: "p",
  booked_on: "2026-12-01",
  amount: 110.15,
  currency: "CZK",
  external_id: "trx",
  variable_symbol: "00123",
  source: "bank_import",
  match_status: "unmatched",
  invoice_id: null,
  direct: null,
  allocations: [],
};
const invoice = { id: "1", currency: "CZK", invoice_number: "FV1" };
const allocation = { amount: 100.05, invoice };
describe("accounting handoff", () => {
  it("tracks month rollover and rejects arbitrary ranges", () => {
    expect(accountingMonth("2026-12")).toEqual({
      start: "2026-12-01",
      end: "2027-01-01",
    });
    for (const bad of ["2026-13", "2026-00", "26-01", "2026-02-01", ""])
      expect(accountingMonth(bad)).toBeNull();
  });
  it("counts split payments just once", () => {
    const csv = accountingCsv([
      {
        ...base,
        match_status: "split",
        allocations: [
          allocation,
          {
            amount: 10.1,
            invoice: { ...invoice, id: "2", invoice_number: "FV2" },
          },
        ],
      },
    ]);
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(csv.match(/110,15/g)).toHaveLength(1);
    expect(csv).toContain('"FV2";"2";"10,10";"";"Rozděleno"');
  });
  it("separates unmatched, partial and legacy payments", () => {
    expect(accountingCsv([base])).toContain('"0,00";"110,15";"Nepřiřazeno"');
    expect(
      accountingCsv([
        { ...base, match_status: "ambiguous", allocations: [allocation] },
      ]),
    ).toContain('"100,05";"10,10";"Částečně přiřazeno"');
    expect(
      accountingCsv([
        {
          ...base,
          source: "manual",
          match_status: "matched",
          invoice_id: "1",
          direct: invoice,
        },
      ]),
    ).toContain('"FV1";"1";"110,15";"0,00";"Přiřazeno"');
  });
  it("rejects duplicated, missing and overallocated rows", () => {
    expect(() => accountingCsv([base, base])).toThrow();
    expect(() =>
      accountingCsv([{ ...base, match_status: "matched" }]),
    ).toThrow();
    expect(() =>
      accountingCsv([{ ...base, allocations: [allocation, allocation] }]),
    ).toThrow();
    expect(() =>
      accountingCsv([
        { ...base, allocations: [{ amount: 10, invoice: null }] },
      ]),
    ).toThrow();
  });
  it("escapes quotes and formula prefixes hidden by whitespace", () => {
    const csv = accountingCsv([{ ...base, external_id: '\t =SUM(1);"\n' }]);
    expect(csv).toContain(`"'  =SUM(1);"" "`);
    expect(csv.split("\r\n")).toHaveLength(2);
  });
});

describe("accounting handoff – konzistence evidence", () => {
  const second = { ...invoice, id: "2", invoice_number: "FV2" };
  it("odmítne neznámý stav platby", () => {
    expect(() => accountingCsv([{ ...base, match_status: "paid" }])).toThrow();
  });
  it("nepřiřazená platba nesmí mít přiřazení", () => {
    expect(() =>
      accountingCsv([{ ...base, allocations: [allocation] }]),
    ).toThrow();
  });
  it("stejná faktura dvakrát v jedné platbě je chyba, ne „Rozděleno“", () => {
    expect(() =>
      accountingCsv([
        {
          ...base,
          amount: 200.1,
          match_status: "split",
          allocations: [allocation, allocation],
        },
      ]),
    ).toThrow();
  });
  it("odmítne přiřazení v jiné měně", () => {
    expect(() =>
      accountingCsv([
        {
          ...base,
          match_status: "ambiguous",
          allocations: [{ amount: 10, invoice: { ...invoice, currency: "EUR" } }],
        },
      ]),
    ).toThrow();
  });
  it.each([0, -10])("odmítne platbu s částkou %d", (amount) => {
    expect(() => accountingCsv([{ ...base, amount }])).toThrow();
  });
  it("invoice_id musí odpovídat jediné části", () => {
    expect(() =>
      accountingCsv([
        {
          ...base,
          match_status: "matched",
          invoice_id: "1",
          direct: invoice,
          allocations: [{ amount: base.amount, invoice: second }],
        },
      ]),
    ).toThrow();
  });
  it("split s jedinou částí je chyba", () => {
    expect(() =>
      accountingCsv([
        {
          ...base,
          match_status: "split",
          allocations: [{ amount: base.amount, invoice }],
        },
      ]),
    ).toThrow();
  });
  it("zneškodní vzorce ve VS i čísle faktury", () => {
    const csv = accountingCsv([
      {
        ...base,
        variable_symbol: "=1+1",
        match_status: "matched",
        allocations: [{ amount: base.amount, invoice: { ...invoice, invoice_number: "@SUM" } }],
      },
    ]);
    expect(csv).toContain(`"'=1+1"`);
    expect(csv).toContain(`"'@SUM"`);
  });
});

describe("accounting handoff – původní ID scoped CSV", () => {
  const account = czechAccountToIban("6786420257/0100")!;
  const otherAccount = czechAccountToIban("19-2000145399/0800")!;
  const scoped = (rawId: string, currency = "CZK") => {
    const r = csvIdentity({ account, accountVerified: true, currency, rawId });
    if (!r.ok) throw Error(r.reason);
    return r.externalId;
  };
  const source = (original: string, statement_account: string | null = account) => ({
    csv_original_id: original,
    statement_account,
  });
  const header = (csv: string) => csv.replace(/^﻿/, "").split("\r\n")[0];

  it("bez zdrojových údajů zachová starší formát beze změny", () => {
    const legacy = accountingCsv([base]);
    expect(header(legacy)).not.toContain("Interní reference");
    expect(accountingCsv([base], { withSource: false })).toBe(legacy);
  });
  it("se zdrojem přidá sloupce Interní reference a Účet výpisu na konec", () => {
    const cols = header(accountingCsv([base], { withSource: true })).split(";");
    expect(cols.slice(-2)).toEqual(['"Interní reference"', '"Účet výpisu"']);
    expect(cols.slice(0, -2).join(";")).toBe(header(accountingCsv([base])));
  });
  it("scoped CSV ukáže původní ID, hash zůstane jako interní reference", () => {
    const id = scoped("1");
    const csv = accountingCsv(
      [{ ...base, external_id: id, sources: [source("1")] }],
      { withSource: true },
    );
    expect(csv).toContain(`"p";"1";"Banka"`);
    expect(csv).toContain(`"${id}";"${account}"`);
  });
  it("starší pohyb bez zdroje ukáže external_id v obou sloupcích, účet prázdný", () => {
    const csv = accountingCsv([{ ...base, sources: [] }], { withSource: true });
    expect(csv).toContain(`"p";"trx";"Banka"`);
    expect(csv).toContain(`"trx";""`);
  });
  it("odmítne původní ID, které nesedí s hashem (jiný účet, měna nebo ID)", () => {
    const id = scoped("1");
    for (const bad of [
      source("2"),
      source("1", otherAccount),
    ])
      expect(() =>
        accountingCsv([{ ...base, external_id: id, sources: [bad] }], { withSource: true }),
      ).toThrow(/původ/);
    expect(() =>
      accountingCsv([{ ...base, currency: "EUR", external_id: id, sources: [source("1")] }], {
        withSource: true,
      }),
    ).toThrow(/původ/);
  });
  it("odmítne původní ID bez účtu výpisu", () => {
    const id = scoped("1");
    expect(() =>
      accountingCsv([{ ...base, external_id: id, sources: [source("1", null)] }], {
        withSource: true,
      }),
    ).toThrow(/původ/);
  });
  it("odmítne dva různé zdroje pro jednu platbu", () => {
    const id = scoped("1");
    expect(() =>
      accountingCsv(
        [{ ...base, external_id: id, sources: [source("1"), source("1", otherAccount)] }],
        { withSource: true },
      ),
    ).toThrow(/původ/);
  });
  it("shodné opakované zdroje se sloučí", () => {
    const id = scoped("1");
    const csv = accountingCsv(
      [{ ...base, external_id: id, sources: [source("1"), source("1")] }],
      { withSource: true },
    );
    expect(csv.split("\r\n")).toHaveLength(2);
  });
  it("původní ID u ne-CSV pohybu se ignoruje (nepřepíše GPC/CAMT identitu)", () => {
    const csv = accountingCsv(
      [{ ...base, external_id: "gpc-abc", sources: [source("1")] }],
      { withSource: true },
    );
    expect(csv).toContain(`"p";"gpc-abc";"Banka"`);
  });
  it("původní ID je zneškodněné proti vzorcům", () => {
    const id = scoped("=HYPERLINK(1)");
    const csv = accountingCsv(
      [{ ...base, external_id: id, sources: [source("=HYPERLINK(1)")] }],
      { withSource: true },
    );
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
  });
});
