# Export vydaných faktur do POHODY (XML)

Zdroj formátu: Stormware, XML schéma `version_2` (`data.xsd`, `invoice.xsd`,
`type.xsd`, https://www.stormware.cz/xml/schema/version_2/) a oficiální ukázka
importu faktur `invoice_01_v2.0.xml`. Vygenerovaný soubor byl ověřen proti
všem 73 schématům příkazem `xmllint --schema data.xsd`. **Neověřeno importem
do skutečné POHODY.**

## Co export dělá

- Kód: `src/lib/pohoda-xml.ts`, endpoint `GET /api/invoices/pohoda-export?month=RRRR-MM`,
  tlačítko „XML pro POHODU“ v panelu „Měsíční přehled pro účetní“ u plateb.
- Jen soubor ke stažení. Nic se nezapisuje do POHODY ani neodesílá.
- Obsahuje jen faktury **vystavené ve Splatnu** (mají `issued_document`) s datem
  vystavení v daném měsíci. Faktury nahrané z PDF vznikly jinde, typicky přímo
  v účetnictví, a do exportu nepatří.
- Číslo dokladu jde do `numberRequested`. POHODA má ve výchozím stavu
  `checkDuplicity=true`, takže fakturu se stejným číslem podruhé nevloží.
  Opakovaný import je proto bezpečný.
- `dataPack ico` je IČO firmy. POHODA tím ověří, že soubor patří do správné
  účetní jednotky.
- Kódování Windows-1250 jako v ukázkách Stormware. Znaky mimo něj se zapíšou
  jako číselné entity XML.

## Rozpis DPH (`invoiceSummary/homeCurrency`)

| Sazba ve Splatnu | Pole v POHODĚ |
|---|---|
| 21 % | `priceHigh`, `priceHighVAT`, `priceHighSum` |
| 12 % | `priceLow`, `priceLowVAT`, `priceLowSum` |
| bez sazby / 0 % | `priceNone` |

Neplátce DPH má `classificationVATType` = `nonSubsume`, plátce `inland`.

## Co se vynechá (s důvodem v odpovědi i v UI)

Cizí měna (POHODA potřebuje kurz), jiná sazba než 21 %, 12 % nebo 0 %,
nesedící součty, jiné IČO dodavatele, duplicitní číslo, stornovaná faktura
a faktura změněná po vystavení (číslo nebo částka se liší od vystaveného
dokladu). Nic se nedopočítává.

## Známá omezení

- Adresa odběratele se neexportuje: ve Splatnu je jeden textový řádek a jeho
  rozdělení na ulici, město a PSČ by bylo hádání. Exportuje se název, IČO a DIČ.
- Bez položek faktury, jen souhrn podle sazeb (jako ukázka AD002 od Stormware).
- Předkontace, členění DPH a číselná řada se v POHODĚ doplní podle uživatelského
  nastavení.
