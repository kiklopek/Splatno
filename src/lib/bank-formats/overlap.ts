import { minorUnits } from "../money";
import { normalizeVariableSymbol } from "../payment-import";

type Movement = {
  external_id: string;
  booked_on: string;
  amount: number;
  currency: string;
  variable_symbol?: string | null;
};
function signature(p: Movement) {
  return JSON.stringify([
    p.booked_on,
    p.currency,
    minorUnits(p.amount),
    normalizeVariableSymbol(p.variable_symbol),
  ]);
}
// Reference equality within an organisation is stronger than a matching
// amount, date and VS. Both are review signals, never delete either row.
export function overlapWarnings(incoming: Movement[], previous: Movement[]) {
  const seen = new Set(previous.map((p) => p.external_id));
  const existing = new Set(previous.map(signature));
  const counts = new Map<string, number>();
  const warnings = new Map<string, string>();
  for (const p of incoming) {
    const key = signature(p);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const p of incoming) {
    const key = signature(p);
    if (seen.has(p.external_id))
      warnings.set(
        p.external_id,
        "Toto ID platby už je v historii firmy. Zkontrolujte původní pohyb.",
      );
    else if (existing.has(key))
      warnings.set(
        p.external_id,
        "Možná duplicita v historii. Datum, částka, měna a VS se shodují. Ověřte pohyb v bance.",
      );
    else if (counts.get(key)! > 1)
      warnings.set(
        p.external_id,
        "Ve výpisu je více podobných plateb. Porovnejte jejich ID a účty.",
      );
  }
  return warnings;
}
