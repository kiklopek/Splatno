# Export vydaných faktur do POHODY (XML)

Zdroj formátu: Stormware, XML schéma `version_2` (`data.xsd`, `invoice.xsd`,
`type.xsd`, https://www.stormware.cz/xml/schema/version_2/) a oficiální ukázka
importu faktur `invoice_01_v2.0.xml`. Vygenerovaný soubor byl ověřen proti
všem 73 schématům příkazem `xmllint --schema data.xsd`. **Neověřeno importem
do skutečné POHODY.**

## Co export dělá

- Kód: `src/lib/pohoda-xml.ts`, endpoint `GET /api/invoices/pohoda-export?month=RRRR-MM`,
  tlačítko „XML pro POHODU“ v panelu „Měsíční přehled pro účetní“ u plateb.
- Web vytvoří soubor ke stažení. Volitelný lokální konektor níže umí po potvrzení poslat soubor do mServeru.
- Obsahuje jen faktury **vystavené ve Splatnu** (mají `issued_document`) s datem
  vystavení v daném měsíci. Faktury nahrané z PDF vznikly jinde, typicky přímo
  v účetnictví, a do exportu nepatří.
- Číslo dokladu jde do `numberRequested`. POHODA má ve výchozím stavu
  `checkDuplicity=true`, takže fakturu se stejným číslem podruhé nevloží.
  Před dalším importem zkontrolujte výsledek předchozího pokusu i nastavení duplicit v POHODĚ.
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

## Lokální konektor pro POHODA mServer

Konektor běží na stejném počítači jako mServer. Používá [protokol Stormware](https://www.stormware.cz/pohoda/xml/mserver/provyvojare/). Přenáší vydané faktury z exportu Splatna do POHODY. Odpověď je možné načíst ve Splatnu pro kontrolu. Přijaté faktury, banku ani stav úhrad nesynchronizuje.

1. Použijte testovací účetní jednotku s kalendářním účetním rokem. V lokální kopii projektu použijte Node 22.18+ s nainstalovanými závislostmi. Spusťte `npm run test:pohoda` pro test bez účetnictví.
2. V kořeni lokální kopie vytvořte soubor `.env.pohoda` přístupný pouze obsluze. Hodnoty níže nahraďte údaji své testovací firmy. UUID organizace odpovídá aktivní firmě ve Splatnu. Soubor s heslem nepatří na GitHub ani do webové aplikace.

```dotenv
POHODA_URL=http://127.0.0.1:444
POHODA_DATABASE=demo.mdb
POHODA_ICO=12345678
POHODA_USER=
POHODA_PASSWORD=
SPLATNO_ORG_ID=
```

3. Stáhněte aktuální XML ze Splatna a zkontrolujte vynechané doklady. Použijte původní soubor do 5 MB. Příkaz `npm run pohoda -- check "faktury.xml"` ověří obsah a firmu exportu, dostupnost mServeru, název databáze, rok i období. Při kontrole se faktury neposílají.
4. Pro skutečný zápis spusťte `npm run pohoda -- send "faktury.xml"`. Zkontrolujte IČO, rok, účetní jednotku a počet dokladů. Teprve potvrzení slovem ODESLAT spustí přenos.
5. Odpověď najdete v domovském adresáři v `.splatno/pohoda`. Zacházejte s ní jako s účetním dokladem. Nahrajte ji do kontroly odpovědí v Platbách společně s exportem. Kód ukončení 2 označuje nesrovnalost či varování. Při chybě nebo přerušení ověřte stav přímo v POHODĚ.

Soubor `.attempt` vzniká před přenosem a brání zopakování stejné dávky v rámci jednoho lokálního profilu i po výpadku. Jiný počítač nebo změněná dávka má samostatnou historii. Před opakováním ověřte každý doklad. Automatické opakování je vypnuté.
