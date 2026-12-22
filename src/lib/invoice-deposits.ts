/** Czech explanations for the deposit rules enforced by the database. */
const messages: Record<string, string> = {
  deposit_settled: "Záloha už je odečtená na konečné faktuře. Nejdřív stornujte vyúčtování.",
  deposit_taxed: "K záloze je vystavený daňový doklad o přijaté platbě. Nejdřív ho v detailu zálohy zrušte.",
  deposit_unavailable: "Záloha se mezitím změnila nebo už je odečtená na jiné faktuře. Načtěte stránku znovu.",
  deposit_tax_missing: "Nejdřív vystavte daňový doklad k přijaté platbě zálohy.",
  deposit_total_mismatch: "Součet položek a záloh nesouhlasí. Načtěte zálohy znovu.",
  deposit_unpaid: "Záloha ještě není celá uhrazená.",
  deposit_tax_periods: "Záloha byla uhrazená ve více měsících. Daňové doklady k jednotlivým platbám vystavte ručně.",
};

export function depositError(error: { message?: string } | null | undefined) {
  const code = Object.keys(messages).find((key) => error?.message?.includes(key));
  return code ? { code, error: messages[code] } : null;
}
