import { canonicalAccount } from "../bank-accounts";

// CSV export Fio banky začíná blokem "klíč;hodnota" (accountId, bankId,
// currency, iban…), prázdným řádkem a teprve pak hlavičkou sloupců.
// Specifikace: docs/bank-formats/fio-csv.md.

export type FioCsvPreamble = {
  /** Účet, který soubor sám uvádí, jako IBAN. Jen pro kontrolu proti volbě uživatele. */
  account: string;
  currency: string;
  /** Řádek s názvy sloupců, číslováno od 1. */
  headerLine: number;
};

const MAX_PREAMBLE_LINES = 20;

/**
 * Přečte hlavičku Fio CSV. Vrací null, když soubor není Fio CSV. Když hlavička
 * je, ale účet neprojde kontrolou nebo nesouhlasí s IBAN, vyhodí chybu:
 * rozpor dvou zdrojů se nerozhoduje potichu.
 */
export function readFioCsvPreamble(text: string): FioCsvPreamble | null {
  const lines = text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  if (!/^accountId;/.test(lines[0] ?? "")) return null;
  const values = new Map<string, string>();
  let headerLine = 0;
  for (let index = 0; index < Math.min(lines.length, MAX_PREAMBLE_LINES); index += 1) {
    const line = lines[index];
    if (/^ID pohybu;/.test(line)) {
      headerLine = index + 1;
      break;
    }
    const match = /^([A-Za-z]+);(.*)$/.exec(line);
    if (match) values.set(match[1], match[2].trim());
  }
  if (values.get("bankId") !== "2010" || !headerLine) return null;

  const accountId = values.get("accountId") ?? "";
  if (!/^\d{1,16}$/.test(accountId))
    throw Error("Číslo účtu v hlavičce výpisu Fio je neplatné.");
  const digits = accountId.replace(/^0+(?=\d)/, "");
  const prefix = digits.length > 10 ? digits.slice(0, -10) : "";
  const account = canonicalAccount(`${prefix ? `${prefix}-` : ""}${digits.slice(-10)}/2010`);
  if (!account)
    throw Error("Číslo účtu v hlavičce výpisu Fio neprošlo kontrolou. Zkontrolujte, že jde o nezměněný export z banky.");
  const iban = values.get("iban");
  if (iban && canonicalAccount(iban) !== account)
    throw Error("Číslo účtu a IBAN v hlavičce výpisu Fio nesouhlasí. Zkontrolujte, že jde o nezměněný export z banky.");

  const currency = values.get("currency") ?? "";
  if (!/^[A-Z]{3}$/.test(currency))
    throw Error("Měna v hlavičce výpisu Fio je neplatná.");
  return { account, currency, headerLine };
}
