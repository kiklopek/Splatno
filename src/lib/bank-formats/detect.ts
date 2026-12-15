import { statementProblem } from "@/lib/bank-formats/preflight";
import { parseGpc, readHeaderAccount, type GpcDialect, type GpcParseResult } from "@/lib/gpc-parser";
import { czechIbanToAccount, parseCzechAccount } from "@/lib/czech-payment";
import type { OrganizationAccount } from "@/lib/bank-accounts";
import { gpcProfileFor } from "./registry";

export type StatementFormat = "gpc" | "csv" | "camt053";

/**
 * Formát výpisu podle obsahu, ne podle přípony (banky exportují GPC i jako
 * .txt a CAMT jako .dat). Null = nic, co umíme přečíst.
 */
export function detectStatementFormat(bytes: Uint8Array, fileName: string): StatementFormat | null {
  if (statementProblem(bytes)) return null;
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 4096)).replace(/^﻿|^ï»¿/, "").trimStart();
  if ((bytes[0]===255 && bytes[1]===254)||(bytes[0]===254&&bytes[1]===255)) return "csv";
  if (/^074\d{16}/.test(head)) return "gpc";
  if (/^<\?xml|^<Document/i.test(head) && /urn:iso:std:iso:20022:tech:xsd:camt\.053/i.test(head)) return "camt053";
  const firstLine = head.split(/\r?\n/, 1)[0] ?? "";
  if (/[;,|\t]/.test(firstLine) && !/^</.test(firstLine)) return "csv";
  return /\.(?:csv|tsv)$/i.test(fileName) ? "csv" : null;
}

export type ResolvedGpc = {
  parsed: GpcParseResult;
  bankCode: string | null;
  dialect: GpcDialect;
  verified: boolean;
};

/**
 * Účty firmy rozložené na „předčíslí-číslo“ a kód banky. Účet uložený v
 * Nastavení jako český IBAN se nejdřív převede na „předčíslí-číslo/kód“ --
 * jinak se hlavička výpisu s ním nespárovala (falešná neshoda účtu).
 */
function accountsByLocalNumber(accounts: OrganizationAccount[]) {
  const map = new Map<string, Set<string>>();
  for (const item of accounts) {
    const parsed = parseCzechAccount(item.account) ?? parseCzechAccount(czechIbanToAccount(item.account));
    if (!parsed) continue;
    const local = `${parsed.prefix.replace(/^0+/, "") ? `${parsed.prefix.replace(/^0+/, "")}-` : ""}${parsed.number.replace(/^0+/, "")}`;
    if (!map.has(local)) map.set(local, new Set());
    map.get(local)!.add(parsed.bank);
  }
  return map;
}

/**
 * Přečte GPC výpis „klíčem“ správné banky:
 * 1. soubor se sám označil jako KB (značky KM) → KB;
 * 2. jinak podle toho, ke kterému účtu firmy hlavička patří -- číslo se
 *    zkusí přečíst každým dialektem z registru a s kódem banky toho účtu;
 * 3. jinak banka neznámá: prostý tvar a žádné číslo účtu není ověřené.
 * Neověřená banka (bez specifikace a vzorku v registru) má čísla protiúčtů
 * vždy neověřená, takže párování jde jen podle VS a nic se neučí.
 */
export function resolveGpcStatement(bytes: Uint8Array, accounts: OrganizationAccount[]): ResolvedGpc {
  const auto = parseGpc(bytes);
  if (auto.dialect === "km") return finish(auto, "0100", "km");

  const raw = auto.headerAccountDigits ?? "";
  const ownAccounts = accountsByLocalNumber(accounts);
  const candidates = new Map<string, GpcDialect>();
  for (const dialect of ["edition", "km"] as const) {
    const local = readHeaderAccount(raw, dialect);
    if (!local) continue;
    for (const code of ownAccounts.get(local) ?? []) {
      if (auto.headerBankCode && auto.headerBankCode !== code) continue;
      if (gpcProfileFor(code).dialect === dialect) candidates.set(code, dialect);
    }
  }
  if (candidates.size > 1)
    throw Error("Číslo účtu odpovídá více bankám. Použijte CSV s jednoznačným účtem.");
  for (const [bankCode, dialect] of candidates)
    return finish(parseGpc(bytes, { dialect, bankCode }), bankCode, dialect);
  if (auto.headerBankCode) return finish(auto, auto.headerBankCode, "edition");
  return finish(auto, null, "edition");
}

function finish(parsed: GpcParseResult, bankCode: string | null, dialect: GpcDialect): ResolvedGpc {
  const verified = bankCode !== null && gpcProfileFor(bankCode).verified && gpcProfileFor(bankCode).dialect === dialect;
  if (!verified) {
    for (const entry of parsed.entries)
      if (entry.payment) entry.payment.counterparty_account_verified = false;
  }
  return { parsed, bankCode, dialect, verified };
}
