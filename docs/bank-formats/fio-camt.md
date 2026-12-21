# Fio banka (2010): ČBA XML (camt.053)

Zdroj: Fio banka, *API Bankovnictví*, verze 16. 10. 2025, kap. 5.3.1.9
(https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf). Stav: **neověřeno reálným
exportem**, otestováno na syntetických souborech (`src/lib/fio-camt.test.ts`).

Fio vydává český národní formát výpisu ČBA podle ISO 20022
camt.053.001.02. Ten aplikace čte stejným parserem jako ostatní CAMT
(`src/lib/camt-statement-parser.ts`). Slovenský formát SBA XML se stejným
jmenným prostorem se nezkoušel.

## Symboly platby

Od 6. 4. 2020 Fio odděluje symboly dvojtečkou: `VS:1234567890SS:1234567890KS:1234`.
Dřívější tvar s lomítky `/VS/1234567890/SS/1234567890/KS/1234` zanikl.

Funkce `camtVariableSymbol` přijímá z `Refs/EndToEndId` a
`RmtInf/Strd/CdtrRefInf/Ref` tyto tvary: `VS123`, `VS:123SS:…KS:…`
a `/VS/123/SS/…/KS/…`. Když obě pole nesou dva různé VS, platba zůstane bez VS
a nespáruje se automaticky. Volný text se jako symbol nečte.

**Neověřeno:** specifikace Fio neříká, ve kterém elementu CAMT symboly leží.
Proto se čtou oba výše uvedené. Potvrdí to až reálný export.
