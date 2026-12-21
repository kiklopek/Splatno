import { expect, test } from "@playwright/test";
import { requireWorkspaceSession } from "./session";

// Celá cesta importu výpisu Fio přes skutečné API a databázi: soubor →
// rozpoznání formátu → párování → uložený náhled ke kontrole. Jednotkové
// testy (src/lib/bank-formats/fio-*.test.ts) ověřují parsery samotné; tenhle
// spec hlídá, že se z nich v route nic neztratí.
//
// Potřebuje firmu s účtem 2100000007/2010 (syntetický účet, projde mod-11).
// Kde ho firma nemá, spec se přeskočí, protože jiný účet by import právem
// odmítl. Data jsou syntetická; spec nic neodesílá a nic nezaúčtuje: import
// končí jako náhled ke kontrole.

const OWN_ACCOUNT = "2100000007/2010";
const OWN_IBAN = "CZ3420100000002100000007";
const VS = "2026001234";

function fioCsv(accountId = "2100000007", iban = OWN_IBAN) {
  return [
    `accountId;${accountId}`,
    "bankId;2010",
    "currency;CZK",
    `iban;${iban}`,
    "bic;FIOBCZPPXXX",
    "openingBalance;1000,00",
    "closingBalance;1123,45",
    "dateStart;01.12.2026",
    "dateEnd;01.12.2026",
    "idFrom;10000000001",
    "idTo;10000000001",
    "",
    "ID pohybu;Datum;Objem;Měna;Protiúčet;Název protiúčtu;Kód banky;Název banky;KS;VS;SS;Uživatelská identifikace;Zpráva pro příjemce;Typ;Provedl;Upřesnění;Komentář;BIC;ID pokynu;",
    `10000000001;01.12.2026;123,45;CZK;117840513;"Zakaznik s.r.o.";0300;"ČSOB, a.s.";0308;${VS};;;"Faktura ${VS}";Bezhotovostní příjem;;;;;;`,
  ].join("\r\n");
}

// Sloupce Fio CSV, jak je uživatelské rozhraní předvyplní (bank-csv.tsx).
const FIO_MAP = { id: 0, date: 1, amount: 2, currency: 3, account: 4, name: 5, bankCode: 6, vs: 9, note: 12 };

function fioGpc() {
  const pad = (value: string | number, length: number) => String(value).padStart(length, "0");
  const header = [
    "074", pad("2100000007", 16), "Synteticka s.r.o.".padEnd(20, " "), "011226",
    "00000000010000", "+", "00000000022345", "+", "00000000000000", "0", "00000000012345", "0",
    "001", "011226", " ".repeat(14),
  ].join("");
  const line = (currency: string, amount: number, id: number) => [
    "075", pad("2100000007", 16), "0000000117840513", pad(id, 13), pad(amount, 12), "2", VS,
    "00", "0300", "0308", pad(0, 10), "000000", "Zakaznik s.r.o.".padEnd(20, " "), "0", currency, "011226",
  ].join("");
  // 0203 = Kč, 0978 = EUR. Eurový pohyb musí skončit jako chyba, ne jako 5 Kč.
  return [header, line("0203", 12345, 1), line("0978", 500, 2)].join("\r\n") + "\r\n";
}

type Entry = {
  disposition: string;
  reason: string | null;
  amount: number | null;
  currency: string | null;
  variable_symbol: string | null;
  counterparty_account: string | null;
  counterparty_account_verified: boolean;
};

test.describe("import výpisu Fio přes API", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // Stačí jeden projekt: API na šířce okna nezávisí.
    test.skip(testInfo.project.name !== "desktop", "API se ověřuje jen jednou");
    await page.goto("/invoices/payments");
    if (await requireWorkspaceSession(page, "import výpisu Fio přes API")) return;
    const accounts = await page.request.get("/api/payments/imports?accounts=1");
    test.skip(accounts.status() !== 200, "Uživatel nemůže importovat výpisy");
    const { accounts: list } = (await accounts.json()) as { accounts: string[] };
    test.skip(!list.includes(OWN_ACCOUNT), `Firma nemá syntetický účet ${OWN_ACCOUNT}`);
  });

  test("Fio CSV se zvoleným účtem skončí ke kontrole s rozpoznaným protiúčtem", async ({ page, baseURL }) => {
    const response = await page.request.post("/api/payments/imports", {
      headers: { Origin: baseURL! },
      multipart: {
        file: { name: "fio.csv", mimeType: "text/csv", buffer: Buffer.from(fioCsv()) },
        csvLayout: JSON.stringify({ headerLine: 13, map: FIO_MAP, account: OWN_IBAN }),
      },
    });
    const body = await response.json();
    expect([200, 201], body.error).toContain(response.status());
    expect(body.import.status).toBe("review");
    expect(body.totals).toMatchObject({ accepted: 1, errors: 0 });
    const [entry] = body.entries as Entry[];
    expect(entry).toMatchObject({
      disposition: "accepted",
      amount: 123.45,
      currency: "CZK",
      variable_symbol: VS,
      // Kód banky leží ve vlastním sloupci a musí se k účtu připojit.
      counterparty_account: "117840513/0300",
      // Ručně přiřazené sloupce: účet protistrany se nebere jako ověřený.
      counterparty_account_verified: false,
    });
  });

  test("Fio CSV na jiný účet firmy import odmítne", async ({ page, baseURL }) => {
    const response = await page.request.post("/api/payments/imports", {
      headers: { Origin: baseURL! },
      multipart: {
        file: { name: "fio-cizi.csv", mimeType: "text/csv", buffer: Buffer.from(fioCsv("2200000004", "CZ6220100000002200000004")) },
        csvLayout: JSON.stringify({ headerLine: 13, map: FIO_MAP, account: OWN_IBAN }),
      },
    });
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toMatch(/jiný účet/);
  });

  test("Fio GPC: korunový pohyb projde, eurový skončí chybou", async ({ page, baseURL }) => {
    const response = await page.request.post("/api/payments/imports", {
      headers: { Origin: baseURL! },
      multipart: { file: { name: "fio.gpc", mimeType: "application/octet-stream", buffer: Buffer.from(fioGpc(), "latin1") } },
    });
    const body = await response.json();
    expect([200, 201], body.error).toContain(response.status());
    expect(body.statement_bank).toMatchObject({ code: "2010", verified: false });
    expect(body.account_mismatch).toBe(false);
    expect(body.totals).toMatchObject({ accepted: 1, errors: 1 });
    const entries = body.entries as Entry[];
    expect(entries.find((row) => row.disposition === "accepted")).toMatchObject({
      amount: 123.45,
      variable_symbol: VS,
      counterparty_account: "117840513/0300",
    });
    expect(entries.find((row) => row.disposition === "error")?.reason).toMatch(/není v korunách/);
  });
});
