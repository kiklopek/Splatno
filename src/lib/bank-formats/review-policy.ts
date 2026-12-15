// Kdy import výpisu nesmí zaúčtovat automaticky.
//
// Výchozí odpověď je „ke kontrole“. Automatika smí jen tehdy, když výpis nese
// účet firmy a data jsou úplná. Běžné CSV účet nenese a měnu bere ze souboru.
// Dřív proto u firmy mimo pilot s PAYMENT_RECONCILIATION_MODE=automatic mohl
// pohyb v měně, kterou žádný účet nepřijal, uhradit fakturu bez kontroly.

export type ReviewInput = {
  sourceFormat: "gpc" | "csv" | "camt053";
  /** Účet výpisu: z GPC hlavičky, z CAMT, nebo vybraný a ověřený u CSV. */
  statementAccount: string | null | undefined;
  /** CSV s ručně přiřazenými sloupci. */
  customLayout: boolean;
  incompleteHistory: boolean;
  /** Jen GPC: ověřený zůstatek a období podle hlavičky KB. */
  gpcCoverageVerified: boolean;
  /** Storna (kód transakce 4 nebo 5). */
  hasReversals: boolean;
};

const FORMATS = new Set(["gpc", "csv", "camt053"]);

export function importRequiresReview(input: ReviewInput): boolean {
  if (!FORMATS.has(input.sourceFormat)) return true;
  if (!input.statementAccount?.trim()) return true;
  if (input.incompleteHistory || input.customLayout || input.hasReversals)
    return true;
  if (input.sourceFormat === "gpc" && !input.gpcCoverageVerified) return true;
  return false;
}
