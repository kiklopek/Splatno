# Splatno · Interní vydání 01

Větev `integration/splatno-v1` spojuje main 289dc4e s pilotem 1ed5a34 a rozpracovaným porovnáním odpovědí POHODY. Původní pracovní kopie zůstala beze změny. Databázové změny jsou nasazené na hlavní Supabase. Tato verze webu zůstává na vývojové větvi. Do plného interního ověření neoslovovat externí firmy ani investory.

## Co ověřit v uživatelském účtu

1. Hlavní Supabase má 88 z 91 migrací, naposledy payment_safeguards. Chybí `20261222180000_customer_timeline`, `20261222181000_invoice_deposits` a `20261222182000_invoice_recurrences`, které je nutné aplikovat před webem. Před nasazením webu znovu porovnat historii cílového projektu příkazem `supabase db push --linked --dry-run`. Opakovat kontrolu dostupnosti přes `node --env-file=.env.local scripts/check-pilot-supabase.mjs ID_PROJEKTU`. Skript vyžaduje serverové prostředí s NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY a SUPABASE_SERVICE_ROLE_KEY. Volá pouze čtecí funkce s náhodným ID firmy, kontroluje Auth a soukromí úložišť. Přihlašovací údaje nevkládat do repozitáře.
2. V odděleném prostředí použít fiktivní firmu, její ID v SPLATNO_PILOT_ORGS, prázdné SPLATNO_PILOT_READY, zakázané plánované úlohy, testovací schránku a testovací platební prostředí. Nezapínat automatické zaúčtování. Pilotní příznak sám neblokuje ruční odeslání.
3. Přihlásit správce a účetní. Na /dashboard ověřit karty, úkoly a výhled, přes Podrobnosti otevřít Finance firmy (/reports/finance). Porovnat hodnoty s evidencí po měnách. Vybrat den grafu, rozbalit podklady, zadat závazek a otevřít Spravovat. Na /invoices/received ověřit úpravu, částečnou úhradu, doplacení, opětovné otevření a vrácení úhrady. Porovnat výhled s nedoplatkem. Vyřadit neuhrazený doklad a obnovit ho po novém přihlášení. Zkusit PDF, sken, ISDOC jiné firmy a duplicitní číslo stejného dodavatele.
   - V Platbách potvrdit nový CSV výpis s určeným firemním účtem nebo ověřený KB KM bez storen. Předchozí výpisy postrádají data debetů. Zkontrolovat shodu dodavatele, měny, celé částky a VS (případně čistě číselného čísla dokladu). Shody uvidíte v Přijatých fakturách. Odmítnutí nesmí nic změnit. Po potvrzení ověřit historii, výhled a neměnný zůstatek podle výpisu. Zkusit také dvě potenciální shody a částečně uhrazený doklad. Ověřit i konflikt dvou oken a zákaz zápisu pro podporu. Čtenář zatím používá původní přehled.
4. Na /customers porovnat fakturaci, zbývající úhradu a Excel pro stejného odběratele s CZK a EUR. Interní API vrací balances po měnách, sešit používá jeden řádek na měnu. Veřejné /api/v1 se neměnilo.
5. Na /reports/pilot porovnat součet nejasných a nespárovaných plateb s odkazem Vyřešit platby. Vyhledat platbu na druhé straně a otevřenou fakturu mimo prvních 500. Rozšířený výběr používá oprávnění stávajícího vyhledávání GPC. Při neúplném výběru se automatická nápověda v archivu vypne.
6. V Upomínkách otevřít všech 27 syntetických selhání, ověřit druhou stranu a nedostupnost při chybě dotazu. V POHODĚ porovnat ID dávky a všechny položky, zopakovat s jinou dávkou, stornem a chybějící položkou.

## Přesnost výhledu

- Dnes plus 29 kalendářních dní v Praze. Pohledávky a ruční závazky obsahují i otevřené doklady mimo toto období. Příjmy a výdaje v grafu jsou omezené horizontem.
- Podle příslibů používá poslední platný příslib místo splatnosti, vyloučí spory a nezaplacené položky po termínu bez aktuálního příslibu. Podle splatnosti zahrne i sporné příjmy. Bez příjmů ponechá jen výdaje. Opožděné výdaje jsou zahrnuté dnes. Model nevyužívá predikci z platební historie.
- Zůstatek je odvozen z ověřených koncových stavů výpisů, může se lišit od živého bankovního účtu. Chybějící ověření některého účtu dané měny, nejasné platby nebo výpisy ke kontrole blokují konečný odhad. Chybějící ruční výdaje systém sám nezjistí.
- Závazek vzniká ručně nebo potvrzením údajů z ISDOC, PDF či skenu. Do výhledu vstupuje zbývající částka otevřeného dokladu. Historie uchovává stav po každé změně. Oprava údajů a vyřazení vyžadují nejprve vrátit úhrady. Znovuotevření obnoví stav před uzavřením. Banka ani POHODA se tím nemění.
- Finance a zákazníci mají ochranný limit 20 000 řádků na přehled. Překročení vyvolá chybu. Před velkými piloty měřit náklady dotazů, odezvu a stránkovat také zobrazení seznamu. Mezi dávkami mohou při souběžných změnách vzniknout rozdíly. Výhled není podklad k automatickému odeslání ani uzávěrce.

## Kontroly plateb P0

- V Přijatých fakturách otevřít „Ručně spárovat odchozí platbu“. Vybrat pohyb z potvrzeného výpisu a rozdělit celou částku mezi 1 až 50 otevřených faktur ve stejné měně. Například 100 Kč na dvě faktury po 80 Kč lze rozdělit na 40,01 Kč a 59,99 Kč. Zbývající závazky budou 39,99 Kč a 20,01 Kč. Žádný převod se neodesílá. Vrácení úhrady ponechá pohyb označený jako použitý.
- IČO dodavatele je nepovinné. U českých dokladů ho předvyplní ISDOC nebo jednoznačné OCR. Databáze porovná IČO a číslo bez mezer a rozdílů ve velikosti písmen. Zůstává i původní ochrana podle názvu a čísla. Staré doklady bez IČO se automaticky nedoplňují.
- Automatické i ručně opakované upomínky ověřují fakturu a rezervaci těsně před voláním poskytovatele. Pokud jiná transakce právě zapisuje úhradu, kontrola čeká na zámek faktury a vyhodnotí aktuální stav. Databázový zámek končí před síťovým požadavkem. Pozdější úhrada již předaný e-mail nezastaví.
- Mobilní regresní test `E2E_PILOT=1 npx playwright test e2e/pilot-allocation.spec.ts` vyžaduje přihlášeného správce nebo účetní pilotní firmy. Výpis, faktury a potvrzení párování jsou v tomto testu simulované.

## Stav ověření

- Lokálně prošel build Next.js 16.4.6 s testovací konfigurací, TypeScript, ESLint změněných TS/TSX, kontrola breakpointů, 2 822 testů ve 313 souborech a strukturální kontrola 91 migrací. Testovací DOM hlásí nepodporované přechody mezi dokumenty.
- V dočasném PostgreSQL se simulovanými schématy auth a storage prošlo 45 SQL souborů včetně zkoušky 501. faktury a oddělení organizací. Ve spravované Supabase prošlo načtení pohybů a ověření duplicit přes aplikaci. Lokálně dvě souběžná spojení ověřila odmítnutí upomínky po dokončení úhrady.
- Izolovaný FinanceView s fiktivními daty a lokální simulací zápisu prošel v Chromiu, WebKitu a Firefoxu. Kontrola šířek 320 až 2 560 px, tří scénářů, klávesnice, EUR bez podkladů a přidání závazku.
- Lokální pilot s testovacím účtem správce a Supabase. Chromium načetlo 16 přihlášených stránek bez vodorovného přetečení při šířkách 320, 390 a 1 440 px. U přijaté faktury prošlo vytvoření, částečná úhrada, doplacení, opětovné otevření, vrácení úhrady, storno a historie. Mobilní WebKit prošel odkazy mezi detailem, platbami, přijatými fakturami a financemi i otevření vydané faktury. Testovací doklad a události odstraněny.
- Při další kontrole použít dvě faktury různých dodavatelů se stejným číslem. Odkaz z financí musí otevřít správné ID. Po uvolnění jedné platby nesmí aplikace hlásit dokončení celého výpisu. Zbývá ověřit další role, přihlášení heslem a MFA, reálný výpis a celý cyklus s testovacím poštovním serverem.
- Při návratu k předchozí verzi nejdřív zastavit plánovač a zápisy, ponechat pilotní ochrany, přepnout aplikaci na kompatibilní sestavení a zkontrolovat fronty i audit. Záznamy závazků a jejich historii zachovat.

## Další vývoj v pořadí

| Krok | Podmínka dokončení |
|---|---|
| 1. Přijaté faktury | Doplnit schvalování a bezpečnou opravu rozdělení již přiřazeného bankovního pohybu. |
| 2. Integrace | Na oprávněných interních datech Fio ověřit uzavřený den a opakování. V testovací POHODĚ ověřit skutečnou odpověď, doplnit import vydaných i přijatých dokladů, mapování původních ID a dohledání rozdílů oběma směry. |
| 3. Fakturace a kontakty | Zálohy, vyúčtování, opakování a časová osa odběratelů jsou hotové. Doplnit opravné doklady, uložené položky a časovou osu dodavatelů. |
| 4. Automatizace | Rozšířit testy souběhu na příslib, spor a neúplný výpis. Zkoušet jen testovací transport. |
| 5. UX a provoz | Dokončit hierarchii navigace, onboarding a oprávnění majitele. Ověřit klávesnici, zvětšení, dlouhé názvy, prázdné stavy, obnovu záloh, náročnou firmu, dvě uzávěrky a odbornou kontrolu. |
| 6. Obchod | Teprve po interním ověření soukromý pilot 3–5 firem. Měřit úsporu času, náklady, ochotu platit a opakované používání. Předplatné ověřit na skutečných nákladech. |
| 7. Investoři a expanze | Oddělit modely od doloženého MRR, retence a marže. Vybrat jeden druhý trh podle poptávky, integrací a nákladů lokalizace. Připravit investorům ověřitelné výsledky, vlastnictví kódu a plán využití peněz. |

[Interní kalkulace pilotu a rozpočtu](ekonomika.html) pracuje jen s lokálními hodnotami. Čísla jsou příklady.
