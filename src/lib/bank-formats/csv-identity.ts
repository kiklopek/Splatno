import { createHash } from "node:crypto";
import { canonicalAccount } from "../bank-accounts";

// Identita pohybu z CSV výpisu.
//
// CSV nenese číslo vlastního účtu a ID transakce je unikátní jen v rámci
// jedné banky/účtu. Dřív se ukládalo syrové ID, takže stejné „1“ ze dvou bank
// narazilo na unique(organization_id, external_id) a druhý, legitimní pohyb
// skončil jako possible_duplicate. Tady se ID váže na ověřený vlastní účet
// (kanonický IBAN) a měnu. Bez ověřeného účtu se nic neodhaduje.
//
// external_id = "csv1-" + sha256(JSON [verze, IBAN, měna, ID]) → 69 znaků,
// v limitu DB 120 a bez čitelného čísla účtu. Otisk = sha256("csv:" + id),
// stejný tvar jako v csv-statement-parser.ts (64 hex, kontrola v DB).

export const CSV_IDENTITY_PREFIX = "csv1-";
export const MAX_EXTERNAL_ID_LENGTH = 120;

export type CsvIdentityInput = {
  /** Vlastní účet výpisu, jak ho uživatel potvrdil (český zápis nebo IBAN). */
  account: string | null | undefined;
  /** true jen tehdy, když účet patří firmě a uživatel ho k výpisu výslovně vybral. */
  accountVerified: boolean;
  currency: string;
  rawId: string;
};

export type CsvIdentityFailure =
  | "unverified_account"
  | "invalid_account"
  | "invalid_currency"
  | "invalid_id";

export type CsvIdentity = {
  ok: true;
  externalId: string;
  fingerprint: string;
  /** ID, pod kterým tentýž pohyb uložily starší importy (před csv1-). */
  legacyExternalId: string;
  currency: string;
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function csvIdentity(
  input: CsvIdentityInput,
): CsvIdentity | { ok: false; reason: CsvIdentityFailure } {
  if (input.accountVerified !== true || !input.account?.trim())
    return { ok: false, reason: "unverified_account" };
  const iban = canonicalAccount(input.account);
  if (!iban) return { ok: false, reason: "invalid_account" };

  const currency = (input.currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, reason: "invalid_currency" };

  const rawId = (input.rawId ?? "").normalize("NFC").trim();
  if (
    !rawId ||
    rawId.length > MAX_EXTERNAL_ID_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(rawId)
  )
    return { ok: false, reason: "invalid_id" };

  const externalId =
    CSV_IDENTITY_PREFIX + sha256(JSON.stringify(["csv1", iban, currency, rawId]));
  return {
    ok: true,
    externalId,
    fingerprint: sha256(`csv:${externalId}`),
    legacyExternalId: rawId,
    currency,
  };
}

export type CsvHistoryRow = { external_id: string; currency: string | null };

/**
 * Porovná identitu s uloženými pohyby téže organizace.
 * - duplicate: stejný pohyb už je uložen pod novou identitou.
 * - legacy_review: starý import uložil stejné syrové ID ve stejné měně, ale
 *   bez účtu nejde dokázat, že jde o tentýž pohyb. Rozhodne člověk.
 * - new: nic neodpovídá.
 */
export function classifyCsvIdentity(
  identity: CsvIdentity,
  history: readonly CsvHistoryRow[],
):
  | { status: "new" }
  | { status: "duplicate" }
  | { status: "legacy_review"; legacyExternalId: string } {
  if (history.some((row) => row.external_id === identity.externalId))
    return { status: "duplicate" };
  const legacy = history.some(
    (row) =>
      row.external_id === identity.legacyExternalId &&
      (row.currency ?? "").trim().toUpperCase() === identity.currency,
  );
  return legacy
    ? { status: "legacy_review", legacyExternalId: identity.legacyExternalId }
    : { status: "new" };
}
