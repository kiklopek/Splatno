import { canonicalAccount } from "../bank-accounts";
import { isRealPaymentDate } from "../payment-import";
import { parseCsvStatement } from "../csv-statement-parser";
import { decodeStatement } from "./mapped-csv";
import { readFioCsvPreamble } from "./fio-csv";

// Kontrola, že nahraný Fio CSV výpis je opravdu ten, o který aplikace žádala:
// ten účet, ta měna a přesně to období. Fio uvádí období v hlavičce jako
// dateStart/dateEnd ve tvaru DD.MM.RRRR (docs/bank-formats/fio-csv.md); nesmí
// se jen „překrývat“ s požadovaným rozsahem, musí mu odpovídat přesně --
// jinak by v období tiše chyběly pohyby a párování by vypadalo úplné.
//
// Chyba je vždy stejná a obecná: hlášení nesmí prozradit obsah cizího souboru
// ani návod, co v něm upravit, aby kontrolou prošel.
const PROBLEM =
  "Výpis neodpovídá zvolenému účtu, měně nebo období. Stáhněte ho z internetového bankovnictví Fio znovu jako CSV za celé požadované období.";

function fail(): never {
  throw new Error(PROBLEM);
}

/** Datum z hlavičky Fio („01.12.2026“) jako ISO, null když není platné. */
function preambleDate(value: string | undefined): string | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec((value ?? "").trim());
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  return isRealPaymentDate(iso) ? iso : null;
}

/** Klíče hlavičky, na kterých kontrola stojí; druhý výskyt je rozpor, ne oprava. */
const UNIQUE_KEYS = ["accountId", "bankId", "iban", "currency", "dateStart", "dateEnd"];

export function validateFioPeriod(
  bytes: Uint8Array,
  expected: { account: string; currency: string; from: string; to: string },
): void {
  const account = canonicalAccount(expected.account);
  const currency = expected.currency.trim().toUpperCase();
  const { from, to } = expected;
  if (
    !account ||
    !/^[A-Z]{3}$/.test(currency) ||
    !isRealPaymentDate(from) ||
    !isRealPaymentDate(to) ||
    from > to
  )
    fail();

  let text: string;
  try {
    text = decodeStatement(bytes).text;
  } catch {
    fail();
  }

  let preamble: ReturnType<typeof readFioCsvPreamble>;
  try {
    preamble = readFioCsvPreamble(text);
  } catch {
    fail();
  }
  if (!preamble) fail();
  if (preamble.account !== account || preamble.currency !== currency) fail();

  const values = new Map<string, string>();
  for (const line of text
    .replace(/^﻿/, "")
    .split(/\r\n|\n|\r/)
    .slice(0, preamble.headerLine - 1)) {
    const match = /^([A-Za-z]+);(.*)$/.exec(line);
    if (!match || !UNIQUE_KEYS.includes(match[1])) continue;
    if (values.has(match[1])) fail();
    values.set(match[1], match[2]);
  }
  if (
    preambleDate(values.get("dateStart")) !== from ||
    preambleDate(values.get("dateEnd")) !== to
  )
    fail();

  let parsed: ReturnType<typeof parseCsvStatement>;
  try {
    parsed = parseCsvStatement(bytes);
  } catch {
    fail();
  }
  // Vadný řádek znamená, že část období se nepřečetla: neúplný výpis nesmí
  // projít jako výpis za celé období.
  if (parsed.totals.errors > 0) fail();
  for (const payment of parsed.payments)
    if (
      payment.currency !== currency || !isRealPaymentDate(payment.booked_on) ||
      payment.booked_on < from ||
      payment.booked_on > to
    )
      fail();
}
