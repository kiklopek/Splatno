# Splatno · Co dokončit před firemním pilotem

21. 12. 2026 · [GitHub](https://github.com/kiklopek/invoice-app) · [main 289dc4e](https://github.com/kiklopek/invoice-app/tree/289dc4e) · [pilot 1ed5a34](https://github.com/kiklopek/invoice-app/tree/1ed5a34)

## Produktové rozhodnutí

Pro českou firmu s vlastní účetní a 100–1 000 vydanými fakturami měsíčně bych ověřil jednu hlavní hodnotu. Účetní ráno zjistí, komu se ozvat, komu už nepsat a které platby potřebují její rozhodnutí. Majitel vidí zbývající dluh po měnách a termíny slíbených úhrad. Oba se dostanou až ke konkrétnímu dokladu.

[Fakturoid](https://www.fakturoid.cz/podpora/automatizace/parovani-plateb-s-bankou) i [iDoklad](https://www.idoklad.cz/blog/novinky-prosinec-2-2024) nabízejí párování s bankou. [Fakturoid u částečné úhrady](https://www.fakturoid.cz/podpora/faktury/castecne-platby) popisuje ruční dořešení a zastavení upomínek. [Chaser](https://help.chaserhq.com/stop-or-pause-chasing) umí pozastavit připomínky do slíbeného termínu. Příležitost pro Splatno vidím v propojení těchto kroků s českým účetním systémem a dohledatelnou opravou. Výhodu musí potvrdit měření u firem.

## Co už existuje

- Main obsahuje vystavení, ruční evidenci, OCR, import výpisu, rozdělení platby mezi faktury, upomínky a reporty. Zachovat stávající ochrany proti duplicitám a změně dat po náhledu.
- Pilot zahrnuje úpravy rozhraní z větve workspace-relayout, denní kontrolu, přísliby, spory, kontrolu výpisů, Fio na vyžádání a čtení XML odpovědi POHODY. Oproti společnému základu má pilot 58 vlastních commitů a main 3. Sloučení připravit odděleně a zachovat novější veřejný web.
- Další lokální práce na porovnání původního exportu s odpovědí POHODY leží mimo GitHub v původní pracovní kopii. Před sloučením ji samostatně zkontrolovat. Stav nasazení nelze vyčíst z větve.

## První tři opravy v pořadí podle rizika

### 1 · Zákazníci s více měnami

V obou větvích chybí měna v dotazu na faktury. Výpočet sčítá částky za zákazníka a rozhraní předává hodnotu bez měny do komponenty s výchozí CZK. V izolovaném testu pilotní funkce vrátily dvě nezaplacené faktury 1 000 CZK a 100 EUR hodnotu 1 100. Chyba se týká přehledu, test neprokazuje chybný zápis faktur.

- Sčítat v databázi za firmu, zákazníka a měnu v přesné desetinné aritmetice. Počty dokladů vracet zvlášť. Odstranit závislost na načtení až 20 000 faktur do aplikace. Řadit podle vybrané měny.
- Hotovo, když po platbě 30 EUR ukáže přehled 1 000 Kč a 70 EUR a detail odpovídá. Otestovat i storno, haléře a dvě firmy se stejným IČO odběratele.
- Kód v main · src/lib/customers-page-data.ts, src/app/(workspace)/customers/customers-client.tsx, src/components/money-amount.tsx.

### 2 · Platby, které jdou skutečně dohledat

Pilotní Dnes počítá všechny nejasné i nespárované platby a odkazuje na nahrávání výpisu. Archiv filtruje standardně jen posledních 100 plateb, volba Nespárované zahrnuje jen stav unmatched. Ruční výběr v archivu vychází z až 500 otevřených faktur. Vyhledání konkrétní zvýrazněné platby má výjimku. Limit se netýká celého párovacího algoritmu.

- Oddělit odkazy „Vyřešit platby“ a „Zkontrolovat výpisy“. První otevře archiv s oběma stavy a možností jejich rozlišení. Sdílet definici filtru a počet mezi přehledem a archivem. Filtrovat před stránkováním na serveru, řadit podle data a ID. Pro výběr faktury využít existující vyhledávání invoice-candidates z importu.
- Hotovo, když při 150 platbách lze otevřít nejstarší nejasnou platbu přímo z fronty, najít 501. fakturu a po její úhradě vidět shodnou změnu počtu v obou obrazovkách. Návrat zachová filtr a pozici.
- Kód v pilotu · src/lib/pilot/today.ts, src/lib/payments-page-data.ts, src/app/(workspace)/invoices/payments/archive/payments-archive-client.tsx.

### 3 · Úplný počet problémů s upomínkami

Karta Vyžaduje kontrolu počítá délku seznamu omezeného na 20 problémů. Odeslání a doručení mohou hlásit stejnou zprávu. Načítat počet unikátních problémů nezávisle na náhledu a umožnit otevřít celý seznam. Při výpadku zobrazit „Stav se nepodařilo ověřit“.

- Hotovo, když 27 chybných zpráv znamená 27 na kartě a 27 dostupných detailů bez duplicit. Rozlišit chybu služby a odmítnutou adresu. Nabídnout odpovídající akci.
- Kód · src/lib/reminder-page-data.ts a src/app/(workspace)/reminders/reminders-client.tsx.

## Jak má vypadat každodenní práce

U pilotních účetních otevřít Dnes přímo na Nástěnce. Dnes je nyní odkaz v Reportech. Přesunout simulaci ceny do Předplatného a povolení automatiky do Nastavení. Zachovat oprávnění rolí. Příklad s fiktivními daty ukazuje pořadí a text tlačítek.

| Co vidí účetní | Proč se to zobrazuje | Hlavní akce |
| --- | --- | --- |
| Fio · ověřeno do 19. 12. | Chybí výpis za 20. 12. | Načíst výpis |
| 3 platby ke kontrole | U dvou chybí VS, jedna má více shod | Vyřešit platby |
| Novák s.r.o. · zbývá 8 000 Kč | Přijato 12 000 Kč z 20 000 Kč, příslib vypršel | Zapsat výsledek hovoru |
| 2 spory | Upomínky pozastaveny, jeden spor nemá řešitele | Přiřadit kolegovi |

- Detail platby na počítači otevřít vedle seznamu. Vedle sebe dát bankovní pohyb, návrh faktury a důvody shody i rozporu. Před potvrzením ukázat zůstatek obou stran. Na mobilu použít celou obrazovku a viditelné potvrzení. Nabídnout „Zrušit přiřazení“ s vysvětlením, že peníze zůstávají na účtu.
- V menu Faktury rozlišit „Vystavit novou“ a „Zařadit existující“. U druhé nabídnout dokument i ruční zadání. V OCR kontrole spojit problematické pole s místem v PDF a umožnit klávesnicí přejít na další nesrovnalost.
- Na detailu zákazníka spojit faktury, platby, doručení e-mailů, spory a přísliby do jedné časové osy. Přidat odpovědnou osobu a příští krok. Majiteli ukázat po měnách částky po splatnosti, sporné částky a přísliby na 7 dní. Příslib se může překrývat s dluhem, nelze je sčítat.
- Sjednotit tabulky, zarovnání částek, chybová hlášení a dialogy. Stav vyjádřit slovy i barvou. Po zavření vracet fokus, při chybě zachovat vyplněné hodnoty. Prověřit dlouhé názvy, prázdnou firmu, výpadek, ukládání a souběžnou změnu při šířkách 360, 768 a 1440 px, klávesnicí a při zvětšení na 200 %.

## Pořadí vývoje a podmínky spuštění

1. **Správnost dat.** Tři opravy výše dodat samostatně s regresními testy. Dočasně zobrazit rozsah výběru všude, kde seznam není úplný.
2. **Denní práce.** Propojit Dnes s frontou a detailem. Vyzkoušet s účetní bez nápovědy první import, rozdělení platby, opravu omylu a odložení kontaktu. Zaznamenat čas a místo, kde se zastavila.
3. **Fio a POHODA.** Ověřit jeden uzavřený den na skutečném výpisu se souhlasem firmy, včetně dne bez pohybu, návaznosti zůstatků a opakování. U POHODY spojit odpověď s konkrétní dávkou a položkami. Rozlišit přijato, odmítnuto, chybí odpověď a cizí dávka. Znovu nabízet jen potvrzené chyby. Zvlášť ověřit import v testovací účetní jednotce.
4. **Automatizace.** Před odesláním znovu ověřit aktuální dluh, platby, úplnost výpisu, příslib, spor, adresáta a oprávnění. Při nejistotě zastavit a ukázat důvod. V testovací databázi simulovat úhradu mezi návrhem a odesláním, dva pracovníky i opakování po výpadku. Použít testovací schránku. Zapnutí až po samostatném souhlasu správce.
5. **Provoz.** Porovnat skutečné verze migrací s cílovou databází, otestovat upgrade na oddělené kopii, izolaci firem a obnovu. Přidat sledování posledního úspěšného importu po účtech, stáří čekajících úloh a selhání exportů. Teprve podle výsledků rozšiřovat banky.

## Jak udržet vývoj levný

Zachovat Next.js a PostgreSQL. Sdílet výpočty zůstatků a pravidla front mezi API, obrazovkami a exporty. Při práci na konkrétní funkci oddělit výpočet, dotazy a vykreslení. Na main mají například reports-client.tsx 1 575 řádků a reminders-client.tsx 1 141. Začít oddělením seznamu problémů od editoru pravidel. Velikost souboru sama o sobě nedokazuje pomalost.

Měřit čas načtení a počet dotazů na firmě s 12 000 fakturami. V pilotu porovnat minuty na 100 plateb před a po zavedení, podíl ručních oprav, počet chybných upomínek a rozdíly proti účetnictví. Navržené podmínky rozšíření jsou nulové nevysvětlené rozdíly, nulové chybné upomínky při dostatečném počtu ověřených scénářů a alespoň 30% zkrácení práce. Jde o cíle k ověření.

## Rozsah kontroly

Revize zdrojů obou větví a vybraných uložených snímků rozhraní. Snímky mohou být starší. Kontrola struktury migrací prošla pro 66 souborů na main a 80 v pilotu. Rozdíl souborů neurčuje stav produkční databáze. Bez živého přihlášení do firmy, přístupu k bankovním datům, odeslání e-mailů nebo nasazení.

V izolované kopii pilotního commitu s místními závislostmi prošlo 2 747 testů ve 299 souborech pod src. Testovací prostředí hlásilo omezení navigace mezi dokumenty. Samostatný test s náhradou databáze potvrdil smíchání měn. Živý průchod rozhraním a skutečné bankovní i účetní propojení zůstávají k ověření.
