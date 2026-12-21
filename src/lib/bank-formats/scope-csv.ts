import { canonicalAccount, type OrganizationAccount } from "../bank-accounts";
import type { GpcParseResult } from "../gpc-parser";
import { csvIdentity } from "./csv-identity";

export function scopeCsv(
  parsed: GpcParseResult,
  choice: unknown,
  accounts: OrganizationAccount[],
) {
  const originalIds = new Map<string, string>();
  if (choice === undefined || choice === null || choice === "")
    return originalIds;
  const iban = typeof choice === "string" ? canonicalAccount(choice) : null;
  const own = iban
    ? accounts.filter((row) => canonicalAccount(row.account) === iban)
    : [];
  if (!iban || !own.length)
    throw Error(
      "Zvolený účet už není mezi účty firmy. Obnovte seznam a ověřte účet.",
    );
  // Soubor sám uvádí svůj účet (Fio). Rozpor s volbou se nerozhoduje potichu.
  if (parsed.declaredAccount && parsed.declaredAccount !== iban)
    throw Error(
      "Výpis patří na jiný účet, než jste zvolili. Vyberte účet podle výpisu.",
    );
  for (const entry of parsed.entries) {
    const payment = entry.payment;
    if (!payment) continue;
    if (!own.some((row) => row.currency === payment.currency))
      throw Error(
        "Měna pohybu na řádku " +
          entry.line +
          " nesouhlasí s vybraným účtem. Ověřte měnu a účet výpisu.",
      );
    const identity = csvIdentity({
      account: iban,
      accountVerified: true,
      currency: payment.currency,
      rawId: payment.external_id,
    });
    if (!identity.ok)
      throw Error("Neplatné ID nebo měna pohybu na řádku " + entry.line + ".");
    originalIds.set(identity.externalId, identity.legacyExternalId);
    entry.fingerprint = identity.fingerprint;
    payment.external_id = identity.externalId;
  }
  parsed.accountNumber = iban;
  return originalIds;
}
