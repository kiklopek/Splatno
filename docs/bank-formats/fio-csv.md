# Fio banka (2010): CSV výpis

Zdroj: Fio banka, *API Bankovnictví*, verze 16. 10. 2025, kap. 5.3.1.4 CSV
(https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf). Stav: **neověřeno reálným
exportem**, otestováno na syntetickém souboru podle specifikace
(`src/lib/bank-formats/fio-csv.test.ts`).

## Tvar souboru

UTF-8, oddělovač `;`, text s `;` v uvozovkách, uvozovka uvnitř pole zdvojená.
Na začátku je blok `klíč;hodnota` (`accountId`, `bankId`, `currency`, `iban`,
`bic`, `openingBalance`, `closingBalance`, `dateStart`, `dateEnd`, `idFrom`,
`idTo`…), pak prázdný řádek a hlavička sloupců:

`ID pohybu;Datum;Objem;Měna;Protiúčet;Název protiúčtu;Kód banky;Název banky;KS;VS;SS;Uživatelská identifikace;Zpráva pro příjemce;Typ;Provedl;Upřesnění;Komentář;BIC;ID pokynu`

Datum je `dd.mm.rrrr`, částka s desetinnou čárkou a znaménkem (výdaj záporně).
**Protiúčet je bez kódu banky.** Kód banky je v samostatném sloupci `Kód banky`.

## Jak to aplikace čte (`src/lib/bank-formats/fio-csv.ts`)

- Hlavičku pozná podle `accountId;` na prvním řádku a `bankId;2010`.
  Sloupce najde sama na řádku začínajícím `ID pohybu;`.
- Účet z hlavičky musí projít mod-11 kontrolou a souhlasit s `iban`.
  Jinak import skončí chybou, nic se nehádá.
- Účet z hlavičky se **sám nepoužije** jako účet výpisu
  (`parsed.accountNumber` zůstává `null`), protože podle účtu se rozhoduje
  o automatickém zaúčtování. Uloží se jako `declaredAccount`. V ručním
  přiřazení sloupců se podle něj předvybere účet firmy, a když uživatel
  zvolí jiný účet, `scopeCsv` import zastaví.
- Protiúčet se spojí s `Kód banky` do tvaru `číslo/kód`.
