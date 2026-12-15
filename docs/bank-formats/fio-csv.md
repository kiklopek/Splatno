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

## Volitelný jednodenní import přes API

Ve výchozím stavu je vypnutý. Jde o vývojovou funkci pro jedinou pilotní firmu.
V přehledu plateb si účetní vybere uzavřený den podle času v Praze. Server
načte CSV pro tento den, porovná období, číslo účtu, měnu a pohyby a založí
běžný návrh ke kontrole. Nespouští automatické zaúčtování ani odesílání.
Nejde o plánovanou synchronizaci. Podporovaný formát vychází z
[oficiálního popisu Fio](https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf).

Před pilotem otestovat migraci 20261215100000_fio_read_interval.sql,
ověřit, že monitorování nesbírá cestu odchozího bankovního požadavku
(token je součástí cesty), a použít samostatný token pouze ke čtení.
Do serverových tajemství patří SPLATNO_FIO_READ_TOKEN. Konfigurace
SPLATNO_FIO_ORG se musí shodovat s přihlášenou organizací v SPLATNO_PILOT_ORGS.
SPLATNO_FIO_ACCOUNT a SPLATNO_FIO_CURRENCY musí odpovídat účtu firmy.
Nekopírovat tyto hodnoty do chatu, dokumentace ani klientských proměnných.
Před každým čtením PostgreSQL rezervuje interval 31 sekund podle otisku tokenu.
Výpadek ověření zastaví import. Pro vypnutí odebrat konfiguraci a podle potřeby
odvolat token v bance. Živý přenos ani provozní logování zatím nebyly ověřeny.
