# Předání vývoje Splatna

## Aktuální předání pro Claude

Pracuj v [kiklopek/Splatno](https://github.com/kiklopek/Splatno/tree/integration/splatno-v1) na větvi `integration/splatno-v1`. Základ po P0 je `9b4bcf6`, P1 je hotové. Před změnami zkontroluj pracovní kopii, rozpracované změny a případné novější commity. Zachovej práci ostatních.

```sh
git status -sb
git log -3 --oneline
git diff --stat
git fetch origin integration/splatno-v1
git merge-base --is-ancestor 9b4bcf6 HEAD
```

Cílem je jednoduchý finanční přehled pro majitele malé firmy, vlastní fakturace, platby a upomínky. Vývoj probíhá interně s malým rozpočtem. Zachovej české rozhraní a zavedený design. U backendových změn stačí funkční kód a testy. POHODU odložit. Bez dalšího zadání nepublikovat web, nespouštět skutečné platby, rozesílky ani veřejný pilot.

### Co je hotové

- `5a18fc5` propojuje finance s konkrétním dokladem přes `/invoices/received?bill=<uuid>` a obnovuje data po zpracování výpisu.
- `9b4bcf6` doplnil poslední kontrolu upomínky v `src/lib/email.ts` pro cron i ruční opakování. Dvě souběžná spojení PostgreSQL ověřila čekání na zápis úhrady a následné zamítnutí odeslání. Po dokončení kontroly končí databázový zámek. Zprávu předanou poskytovateli už nelze odvolat.
- Přijaté faktury mají kontrolu IČO a čísla dokladu, záložní kontrolu podle názvu a ruční rozdělení celé odchozí platby mezi 1 až 50 dokladů ve stejné měně. Částečná úhrada faktury je povolená. Vrácení úhrady ponechá pohyb použitý. Viz `src/app/(workspace)/invoices/received/allocation.tsx`, `src/app/api/pilot/finance/route.ts` a `supabase/migrations/20261222170000_payment_safeguards.sql`.
- Hlavní Supabase má od 22. 12. 2026 91 migrací včetně tří z P1. **Není to jen zkušební databáze:** vedle cvičné firmy (IČO 99999994) v ní pracuje skutečná firma. Testovací zápisy vždy omezit na cvičnou firmu. Web této větve nebyl nasazen. Historické migrace neupravovat. Pro další ověření viz [INTEGRATION.md](INTEGRATION.md).

### Nástěnka na jednu obrazovku, 22. 12. 2026

Čtyři karty, úkoly, výhled na 30 dní a graf faktur. Koláč stavu faktur je zrušený. Celý panel Finance firmy (účty, scénáře, otevřené doklady, zadání závazku) je na `/reports/finance`, přístup má správce pilotní firmy. Výhled spočítá zůstatek jen z ověřených výpisů a bez nevyřešených plateb, jinak řekne, co chybí. Období mění pouze graf. Náhled bez přihlášení: `node scripts/responsive-mockups/preview.mjs`.

Texty, mezery a odkazy v celé aplikaci: věty opakující nadpis jsou pryč, karty mají společnou mezeru `--stack`, cíle odkazů a kotev hlídá `src/lib/internal-links.test.ts`. Věta „výsledek potvrdíte vy“ u nahrání výpisu musí zůstat vidět na všech šířkách.

Pravidla nástěnky po nezávislé revizi:

- Pořadí úkolů: hrozící záporný zůstatek (`shortfalls`, každá měna zvlášť), splatné závazky, chybějící výpis, pohledávky bez dohody, ostatní. „Dnes není co řešit“ se neukáže, když má podle výhledu chybět peníze.
- Karta Na účtech ukazuje poslední ověřený zůstatek (`lastMinor`) s datem výpisu, i když už není aktuální. Slouží jen k zobrazení. Výhled a upomínky dál vyžadují `current`, pravidlo čerstvosti v `accountHealth` se nezměnilo.
- Vysvětlení, co výhled nepočítá, je jen na stránce `/reports/finance`, na nástěnku nepatří. Křivka je schodová, začíná od nuly a pod nulou mění barvu.
- Nová firma vidí odkazy na první fakturu místo prázdného grafu. Hodnoty grafu se otevírají v dialogu.
- Známý rozdíl: karta Po splatnosti počítá podle uloženého stavu faktury (`dashboard_snapshot`), úkoly podle data splatnosti. Od půlnoci do ranního běhu `check-due` se počty mohou lišit. Oprava potřebuje novou migraci.

### Potvrzovací animace, 22. 12. 2026

Šest míst: vystavení faktury, zaúčtování výpisu, úhrada, hlavní ukládací tlačítka, spárování platby a uložení importu. Pravidla jsou v `docs/responsive/DESIGN_GUIDE.md` §9, společné části v `src/components/success-mark.tsx`, `src/components/save-button.tsx` a `src/lib/use-brief.ts`.

- Fajfka jen po odpovědi serveru a jen u celého výsledku. Vystavená, ale neodeslaná faktura, částečná úhrada a import s nenačteným dokumentem ji nemají.
- Uhrazený řádek ve filtru neuhrazených zůstává asi sekundu jen pro zobrazení (`withLeaving`). Data a počty se mění hned.
- Ukládání, párování ani zaúčtování se nezměnilo. `onCommitted` jen předává výsledek kartě.
- `overlay-check.mjs`: scénáře `dashboard-row-actions-last` a `detail-delete-confirm` jsou zastaralé (nástěnka už nemá tabulku faktur, smazat jde jen koncept).

### P1 hotové 22. 12. 2026

Tři migrace P1 (`20261222180000`, `20261222181000`, `20261222182000`) jsou na hlavní Supabase od 22. 12. 2026, verze souhlasí s názvy souborů. **Před nasazením webu** zbývá aplikovat `20261222183000_drop_legacy_net_amount_check.sql`. Hlavní databáze má navíc omezení `invoices_amount_without_vat_positive`, které žádná migrace nevytváří. Bez opravy nejde vystavit konečnou fakturu plně pokrytou zálohami. Vše je dostupné jen pilotní firmě.

1. **Co dnes vyřešit.** `financeTasks` v `src/app/(workspace)/dashboard/overview-model.ts`, karta `TasksCard` v `overview-cards.tsx`. Řádky: chybějící nebo neověřený výpis, splatné závazky (jeden vede na doklad, více se sloučí), pohledávky po splatnosti s počtem příslibů a sporů, nevyřešené platby, výpisy ke kontrole, opakované faktury k vystavení. Ostatní firmy mají úkoly ze souhrnu faktur (`summaryTasks`). „Není co řešit“ se ukáže jen při ověření všech zdrojů. Přehled nic nemění.
2. **Historie zákazníka.** `/customers/<uuid>`, odkaz ze seznamu zákazníků. Funkce `customer_timeline` skládá vystavení, storna, úhrady, upomínky, odeslání a dohody po 50 záznamech a podle měny. Role viewer nevidí interní poznámky k dohodám.
3. **Zálohy a vyúčtování.** Druh dokladu při vystavení faktury, vlastní řada `ZF-` a VS začínající 9. Po úhradě plátce DPH vystaví daňový doklad k platbě (`DP-` + číslo zálohy), pak konečnou fakturu s odečtem podle sazeb. Databáze hlídá, že zálohu započte nejvýš jedna platná faktura, a brání změně započtené zálohy. Storno vyúčtování zálohu uvolní. Doklad k platbě lze zrušit jen před započtením. Zcela pokrytá faktura má k úhradě 0 a je rovnou uhrazená.
4. **Opakování.** `/invoices/recurring`, nastavení z detailu vydané faktury. Splatno na termín upozorní, fakturu vystaví uživatel po potvrzení částky a odeslání řeší samostatně. ID faktury je odvozené z opakování a období, takže opakované spuštění vrátí stejný doklad. Cron záměrně není.

Známá omezení: importované zálohové faktury z PDF se stále berou jako běžné faktury. Export do POHODY zálohy a vyúčtování vynechá s uvedením důvodu. Daňovou správnost dokladů má před ostrým použitím potvrdit účetní. Průchod přihlášeným uživatelem proti Supabase po aplikaci migrací zbývá.

### Jednotný design 22. 12. 2026

Závazný je [DESIGN_GUIDE.md](../responsive/DESIGN_GUIDE.md): pět velikostí řešených společně, tokeny v `src/app/styles/tokens.css`, `PageHeader`, `ActionButton` (text, krátký text, ikona podle šířky řady) a menu, které se na desktopu dá ručně sbalit na ikony. Volba menu je v cookie `splatno-nav`. Starší pravidla responzivity návod nahrazuje.

Měření `layout-check.mjs` na všech stránkách v osmi oknech nehlásí přetečení ani uříznutou částku. Totéž platí pro dlouhé texty, prázdný stav, roli viewer a sbalené menu. Kontroly běží v Chromiu nad syntetickými daty. Zbývá WebKit, skutečný telefon a průchod přihlášeným účtem. Beze změny zůstal veřejný web, tisk, PDF, API a databáze.

### Spuštění a kontrola

Node.js 22+ a pnpm 10.12.4 přes Corepack. Přečti `AGENTS.md`, `CLAUDE.md` a příslušnou příručku v `node_modules/next/dist/docs/`. V čisté kopii spusť `corepack pnpm install --frozen-lockfile`. Přístupy do GitHubu, Supabase a testovací relace nejsou součástí předání.

Pro přihlášený pilot nastav lokálně podle `.env.example` odpovídající URL a klíče testovacího projektu. `SPLATNO_PILOT_ORGS` obsahuje UUID testovací firmy, `SPLATNO_PILOT_READY` zůstává prázdné, `PAYMENT_RECONCILIATION_MODE=shadow`. Nepoužívej živé klíče banky ani poštovní služby. Pilotní příznak sám ručnímu odeslání nezabrání. Tajné údaje, `.env.local` a stav přihlášení necommituj.

```sh
corepack pnpm dev
```

V druhém terminálu podle rozsahu změn a s připravenou testovací konfigurací spusť

```sh
corepack pnpm typecheck
corepack pnpm test --maxWorkers=3 --testTimeout=45000
corepack pnpm lint:responsive
corepack pnpm check:migrations
E2E_BASE_URL=http://127.0.0.1:3000 E2E_PILOT=1 corepack pnpm exec playwright test e2e/pilot-allocation.spec.ts --project=desktop --project=desktop-safari
```

Pro Playwright připrav prohlížeče a testovací účet podle `e2e/global-setup.ts`. Po zastavení vývojového serveru spusť `corepack pnpm build` s testovací konfigurací pro produkční sestavení. ESLint spusť nad změněnými soubory s `--max-warnings 0`.

Při dokončení P1 prošlo 2 822 testů, 47 SQL souborů v dočasném PostgreSQL (`node scripts/test-invoicing-p1-db.mjs $(ls supabase/tests)`, vyžaduje PGlite v `.cache/reconciliation-tools`), TypeScript, ESLint změněných souborů, kontrola responzivity, 91 migrací a build. Obrazovky P1 prošly v Chromiu na 320, 390 a 1 440 px se simulovaným API.

Při dokončení P0 prošlo 2 792 testů, 45 SQL souborů v dočasném PostgreSQL, TypeScript, ESLint změněných souborů, kontrola responzivity a build. Mobilní párování prošlo v Chromiu a WebKitu se simulovaným výpisem. Přes přihlášenou aplikaci a Supabase se ověřilo odmítnutí duplicity. Zbývá reálný výpis, kompletní cyklus s testovacím poštovním serverem, MFA a průchod dalšími rolemi.

## Historie

Následující záznamy platí k okamžiku jejich vzniku. Pro aktuální pořadí prací použij horní část dokumentu.

## Kontrola integrací 22. 12. 2026

- Před P0 měla hlavní Supabase nasazených 87 verzí. Dvě historické migrace ze zdrojového commitu `047bf0a` už na serveru byly. Těla čtyř funkcí se shodovala. CLI aplikovalo jen zbývajících 16 verzí a následný `supabase db push --linked --dry-run` nehlásil žádné změny. Web se tím nenasadil.
- Po nasazení prošel v izolované transakci zápis testovací firmy, výpisu a závazku, spárování, návrat úhrady a kontrola opakovaného použití pohybu. Testovací transakce se vrátila. Počty záznamů v kontrolovaných tabulkách zůstaly stejné. Prošlo osm kontrol peněžních údajů, šest kontrol přístupu a kontrola práv 15 funkcí.
- Ověřené služby zahrnují Auth health, osm čtecích RPC přes PostgREST včetně odmítnutí anonymního přístupu a oba soukromé buckety. Syntetické soubory prošly podepsaným nahráním, stažením, porovnáním obsahu, odmítnutím anonymního čtení a úklidem.
- Přehled větví Supabase stále vracel `MIGRATIONS_FAILED` s časem poslední změny 8. 8. 2026. Projekt hlásil `ACTIVE_HEALTHY`. Historie migrací a živé dotazy jsou ověřené přímo. Při dalším automatickém nasazení zkontrolovat stav integrace GitHubu. Bezpečnostní kontrola Supabase upozornila na vypnutou kontrolu uniklých hesel. Nastavení Auth zůstalo beze změny.
- Lokálně prošla kontrola dvou unikátních výpisů KB KM. Nulový VS nesmí vytvořit shodu. Testovací protějšky neprokazují správnost zaúčtování skutečných faktur.
- [Konektor POHODY](../accounting/pohoda-xml.md) má vlastní test `npm run test:pohoda`. Ověřen proti simulátoru. Před ostrým provozem potřebuje průchod v testovací účetní jednotce POHODY.

## Přijaté faktury

- Stránka `/invoices/received`, API `/api/pilot/finance`, migrace `20261222133000_received_bills.sql` a `20261222153000_received_outgoing.sql`. Vyžaduje pilotní firmu a roli admin nebo accounting. Podpora má pouze čtení.
- Samostatný ISDOC se čte v prohlížeči. PDF a skeny jdou přes ověřené dočasné nahrání a `/api/invoices/extract` s `receivedOrg`. Server čte vložený ISDOC, text nebo lokální Tesseract. Bez volání Gemini. Ukládají se potvrzená pole, originál se trvale nearchivuje.
- Nové importy CSV s účtem firmy a ověřené KB KM uchovávají debety jako záporné položky s prefixem `out:`. V seznamu příjmů zůstávají ignorované. Po potvrzení výpisu nabízí `outgoing_matches` nejvýše 50 jednoznačných shod najednou. Po souhlasu uživatele `confirm_outgoing` znovu ověří shodu a revizi, zapíše audit a uzavře doklad. Znovuotevření faktury neumožní opakovaně použít původní pohyb. Zůstatek účtu určuje výpis.
- Další krok je průchod webem v testovací firmě včetně přihlášení přes MFA, konfliktu dvou relací a návratu po přihlášení. Prověřit různé exporty bank, zkrácené názvy, storna a částečné platby. Produkční data ani rozesílání neměnit.

## Priorita uživatele

Pracovat uvnitř aplikace na každodenní práci účetní. Vynechat marketing, přesvědčování zákazníků a redesign webu. Pilot pro české B2B se 100–1 000 vydanými fakturami měsíčně. Reálné účtování a rozesílání nevypínat ani nezapínat na produkci. Žádné přístupové údaje ani klientské výpisy do chatu.

## Stav a fáze

1. Výchozí commit 0db8771 spojuje API a UI, návrhy, oddělený souhlas a stínový výpočet. Provozní omezení v decisions.md. Vercel Preview hlásil chybějící EMAIL_MFA_SECRET a AUTH_EMAIL_DELIVERY_ENABLED. Nikdy neobcházet ověření. Databáze nebyla nasazená.
2. Platby. Komponenta bank-csv v /invoices/payments, jistota dialektu GPC, mapování CSV a kontrola překryvu. Na syntetických datech 2 359 testů a Chromium/WebKit 320–2560. Nepovažovat za certifikaci exportů konkrétních bank. Neověřený GPC a mapované CSV pouze ke kontrole.
3. Dnes. Evidence příslibů, sporů, návazné kroky a historie. Při další práci ověřit souběh s bankovní úhradou, role, pozastavení připomínek a konflikty revizí. Nedovolit automatický návrat k upomínkám bez kontroly.
4. Banky. Pro každou kombinaci banka, produkt, verze a formát ověřit dokumentaci, anonymizovaný reálný výpis, očekávané účty, měnu, debety, storna, stabilní reference, součty a opakovaný import. Poté samostatný souhlas správce. Žádné automatické rozšíření souhlasu KB. Rozlišovat kódování znaků, pořadí číslic účtu, datový formát a skutečné šifrování. Vyžádat bezpečný export bez hesla. Nikdy nesbírat hesla k bance. Potřebujeme identifikaci banky a účetního systému první firmy pro přímou integraci.
5. Další fáze podle roadmap.md až po kontrole v oddělené DB. Překryvy jsou varování, ne důkaz duplicity. Před ostrým provozem otestovat paralelní importy, audit oprav, párování po částech, rozpočet, smluvní podmínky a tenantovou izolaci.

## Kontroly a koordinace

Použít node_modules/.bin/tsc --noEmit, node_modules/.bin/vitest run src --maxWorkers=4 --testTimeout=45000, node scripts/check-migrations.mjs a ESLint změněných souborů. Lokální testovací kopie Plateb používá .cache/bank-demo.mjs, .cache/bank-serve.mjs a .cache/bank-browser.cjs, tyto pomocné soubory nejsou součástí commitu. Syntetická data bez zápisu, port 4491. Next dev na 4488 je samostatný.

Codex integruje. Claude Desktop ve vlákně Splatno estimate() testy Vitest připravil testovací případy. Při předání vždy zapsat nejnovější výsledek, zbývající rizika a vlastníka dalšího kroku. Po výslovném převzetí nepokračovat souběžně ve stejných souborech.

## Kontrolní bod po třetí fázi

- d0c2cb9 je fáze importu. Navazující commit doplňuje editor na /reports/pilot a POST /api/work-items, stránkování po 50 a posledních 5 událostí. Příslib nebo spor zastaví upomínky, spor blokuje automatické přiřazení z bankovního importu. Vyřešení nezapne komunikaci. Před nasazením aplikovat také 20261215020000_pilot_invoice_followups.sql.
- Lokálně prošlo 2 363 testů, tsc, ESLint a kontrola 71 migrací. Izolovaný PGlite ověřil revize, zamítnutí cizího uživatele, aktivní odesílání a spor. Nový supabase/tests/pilot_followups.sql čeká na běh v úplné Supabase. Náhledy na portu 4491 jsou syntetické, bez ukládání. Pro aktuální obě stránky použít .cache/today-demo.mjs. Kontrola Chrome a WebKit prošla na šesti šířkách včetně otevřených ovládacích prvků.
- Další konkrétní práce pro Claude po převzetí je ověřit transakční testy v izolované Supabase, doplnit případy souběžných importů stejné platby, připravit profil další banky podle skutečného vzorku. Před aktivací řešit limit rozpočtu na serveru, více účtů a stav posledního úplného výpisu pro každý účet zvlášť. Neopírat automatické odesílání o jediný čas posledního importu.

## Čtvrtá fáze · kontrola účtů a souběh

- /reports/pilot rozlišuje účty a měny, ukazuje poslední ověřený den a problém s návazností. Zatím jde o denní KB KM, pouze když souhlasí účet, měna, datum, zůstatky i obraty. period_from označuje datum předchozího zůstatku. Neúplný přehled nad 1 000 záznamů vyžaduje kontrolu. Staré výpisy bez údajů se samy neověří. Ostatní formáty nejsou důkazem úplnosti. Nezapínat upomínky podle přehledu.
- 20261215030000 a 20261215031000 nasadit před novým UI. Zámek při konfliktu importů vrací possible_duplicate. Ruční kontrola může potvrdit odlišnou bankovní referenci. Nejde o globální zákaz podobných převodů.
- 2 369 testů v 271 souborech, kontrola typů, ESLint, 73 migrací, 35 SQL testů na izolovaném PostgreSQL s náhradou auth/storage a pgcrypto ve schématu extensions. Samostatně scripts/test-bank-concurrency.cjs se dvěma spojeními na minimálním schématu. Restartovat jen na prázdném dočasném clusteru. Prohlížeče Chromium a WebKit na obou syntetických stránkách v šířkách 320 až 2 560 px. Žádné produkční ověření.
- Další práce pro Codex nebo po převzetí pro Claude. Rozpoznat chráněné soubory před CSV a vysvětlit nápravu bez sběru hesel. Prověřit zdroje CAMT a CSV, testovat další banky jen podle podkladů. Dořešit limit simulace na serveru. Test souběhu zopakovat přes kompletní RPC. Nikdy nezveřejňovat údaje zákazníků.

## Pátá fáze · výběr bankovního souboru

- Čtvrtá fáze 50287f5 je na pilotní větvi. Nově sdílená kontrola souboru v prohlížeči a API zastavuje známé archivy, chráněné formáty, PDF, HTML a binární obsah před odhadem CSV. Nejde o univerzální detekci šifrování ani dešifrování. Zůstává rozlišení UTF-16 a českého CSV. Při vypnutém CAMT je nyní zřejmý důvod.
- 2 378 testů ve 272 souborech, tsc, ESLint. Na lokálním syntetickém náhledu prošla oprava výběru po hlášce o chráněném souboru v Chromium a WebKit, šířky 320–2560. Dočasný PostgreSQL je zastavený.
- Další priorita uvnitř aplikace je dohledatelnost nákladů v simulaci (limit na serveru, žádná aktivace účtování) a ověření souběhu na plné RPC. Ověřit podmínky v docs/product/decisions.md. Pro nové banky nejprve ověřit zdroje, vzorek a profil. Aktivaci automatického párování nepřenášet na nový profil.

## Šestá fáze · měsíční rozpočet

Dnes → Statistika automatického párování obsahuje upravitelný rozpočet pro správce, zobrazení pro účetní a náhled před uložením. Server i místní simulace sdílejí výpočet. Nasadit nejprve 20261215040000_pilot_budget.sql. Ukládají se pouze revize simulovaného měsíčního nastavení, nikoli rezervace skutečných poplatků. Podrobnosti jsou v decisions.md.

Prošlo 2 395 testů ve 274 souborech, tsc, ESLint, 74 migrací a 36 SQL testů na lokálním PostgreSQL s náhradou auth/storage. Testovací databáze je vypnutá. Chromium a WebKit na 320 až 2 560 px prošly přes syntetický přehled a simulované uložení i odstranění rozpočtu. Pomocný skript .cache/budget-browser.cjs.

Další práce pro Codex nebo po převzetí pro Claude je otestovat souběžné nahrání přes skutečnou reconcile_bank_statement na plném schématu. Využít existující scripts/payment-assistance-db-fixture.mjs a .cache/bank-postgres/full.mjs na izolovaném lokálním PostgreSQL. Zaměřit se na dva různé formáty stejného pohybu, novou revizi a na opakování po vrácení transakce. Nesahejte do produkce.

## Sedmá fáze · souběžné potvrzení výpisů

Podařilo se reprodukovat chybu při opačném pořadí importů. Pokud byl náhled CSV otevřený před dokončením GPC, jeho ruční potvrzení mohlo pod jiným ID zapsat stejný pohyb znovu. Migrace 20261215050000_stale_manual_bank_review.sql nově kontroluje překryv i při ručním zápisu. U různých referencí musí účetní potvrdit samostatný pohyb, shodné ID zůstává blokované. V rozhraní se ukazuje přesná výzva místo technického kódu.

Na jednorázovém PostgreSQL se všemi 75 migracemi prošel scripts/test-bank-rpc-concurrency.mjs se dvěma připojeními přes skutečné RPC. Kontroluje blokování druhé transakce pomocí pg_blocking_pids, opakovaný náhled a potvrzení stejného souboru, pořadí CSV/GPC i GPC/CSV, staré revize, výslovné potvrzení další platby, rollback a opakování. Běh pouze na izolovaném lokálním clusteru se socketem na portu 56441 a NODE_PATH ukazujícím na adresář s pg. Databáze testu se po doběhnutí odstraní. PostgreSQL vypnut. Prošlo všech 36 SQL testů, 2 396 aplikačních testů včetně 52 z plateb, tsc a ESLint. Produkční nasazení neproběhlo.

Další práce pro Codex nebo při převzetí pro Claude. Upozornění na překryv doplnit o bezpečné porovnání původního pohybu přímo v detailu platby (datum, měna, VS, ID, účet, stav, odkaz na fakturu, jen vlastní organizace). Prověřit přístupová práva, stavy načítání a ovládání na mobilu. Zkontrolovat, jestli zahozený nebo nesouvisející výpis nemůže v původním assistance_overlap_booking_guard blokovat budoucí zápisy.

## Ranní předání · osmá fáze

Noční automatizace ukončena po ověření času. Na pilotní větvi je připravena databázová část srovnání překryvů. Migrace 20261215060000_statement_overlap_details.sql omezuje blokaci na aktivní nevyřešené položky a přidává statement_overlap_details pro stejnou firmu, správce nebo účetní. Na dočasném PostgreSQL prošlo všech 76 migrací, 36 SQL testů i souběžné scénáře scripts/test-bank-rpc-concurrency.mjs. Testovací cluster vypnut.

Zbývá typ v src/types/database.ts, GET pro přihlášeného člena s kontrolou role a organizace odvozenou ze session a komponenta v PaymentDetails. Nevolat API při hoveru ani v neviditelném tooltipu. Zobrazit pět kandidátů a při šestém upozornit na zkrácení. Doplnit test zahozeného a nesouvisejícího řádku, mezifiremní izolace a kontrolu na telefonu. Žádné produkční migrace ani nasazení.

## Devátá fáze · identita CSV, export a připravenost upomínek (Claude, 15. 12. odpoledne)

Codex narazil na limit využití hned na začátku úkolu Fio + POHODA. Proběhlo jen vyhledávání v dokumentaci, žádný kód pro Fio ani POHODU nevznikl.

Hotovo a pokryto testy:
- src/lib/bank-formats/csv-identity.ts: external_id = csv1- + sha256(kanonický IBAN, měna, původní ID). Bez ověřeného účtu nic nespočítá. classifyCsvIdentity vrací new / duplicate / legacy_review a starý pohyb nikdy tiše nesloučí. Používá ho scope-csv.ts.
- Účetní export (payment-accounting.ts, api/payments/accounting-export): u scoped CSV ukazuje původní ID, na konci přibyly sloupce Interní reference a Účet výpisu. Původ se ověří přepočtem hashe, při nesouladu odpoví 503 a soubor nevznikne. Firma se filtruje v dotazu a znovu ověřuje u každého řádku i importu. Bez sloupce csv_original_id v DB (42703, PGRST200, PGRST204) se vrací starší formát, a to jen od první stránky. Nově se odmítá neznámý match_status, přiřazení u unmatched a stejná faktura dvakrát v jedné platbě.
- reminder-readiness.ts: neplatné „dnes“ a nenačtené počty (undefined, NaN, záporné, neceločíselné) blokují náhled upomínky.

Ověřeno: tsc, check-migrations (78), vitest 283 souborů / 2600 testů, ESLint změněných souborů. Embed sources (bank_statement_entries_bank_payment_id_fkey) ani migrace 20261215070000_csv_identity.sql a 20261215080000_pilot_corrections.sql zatím neprošly proti skutečné Supabase ani dočasnému PostgreSQL. SQL testy v supabase/tests nebyly spuštěny.

Rozpracováno Codexem a commitováno beze změny (testy, tsc i lint procházejí, věcně nekontrolováno): overlap-details.tsx a overlap/route.ts, customer-preview.tsx, accounting-export.tsx, navigace v app-shell, pilot_corrections.

Rizika z revize měn podle priority:
1. VYŘEŠENO (src/lib/bank-formats/review-policy.ts, importRequiresReview): import bez účtu výpisu jde vždy ke kontrole. Původně: běžné CSV bez vybraného účtu nebylo reviewOnly. U firmy mimo pilot s PAYMENT_RECONCILIATION_MODE=automatic by se mohlo automaticky zaúčtovat v měně, kterou účet nepřijal. Doporučení: neověřené CSV vždy jen ke kontrole.
2. VYŘEŠENO: s účtem výpisu se vrací ten, jinak hlavní účet měny. Původně: resolveConfiguredAccountForCurrencies ukazovala hlavní účet dané měny, ne účet výpisu.
3. VYŘEŠENO: při dvou měnách vrací null, takže pilot automatiku neschválí. Původně: statementCurrencyFor u jednoho IBAN ve dvou měnách tiše vrátí první měnu, správně by měla vrátit null.
4. ZÁMĚR, NEMĚNIT: accountHealth o víkendu neukáže zelenou, dokud nepřijde výpis s koncem období v ten den. Okamžité platby chodí i o víkendu, páteční výpis v neděli nemusí obsahovat sobotní úhrady. Uvolnění by riskovalo upomínku někomu, kdo už zaplatil.
5. VYŘEŠENO: měna se na vstupu faktur (invoice-validation.ts) a plateb (payment-import.ts) kontroluje proti ISO 4217 (isIsoCurrency v money.ts, Intl.supportedValuesOf). Překlep typu CZC už neprojde. Ostatní místa s /^[A-Z]{3}$/ jen filtrují nebo přebírají data z těchto vstupů.

Další kroky v tomto pořadí:
1. Hotovo: riziko 1. Test pokrývá jen čistou funkci, cestu POST až k automation_mode žádný test zatím neověřuje.
2. Osmá fáze (detail překryvu) je funkčně hotová. GET bere firmu i uživatele ze session, vrací nejvýš 5 kandidátů a příznak more. Komponenta se načítá až po otevření detailu a umí znovu načíst po chybě. CSV hash csv1- se v porovnání zobrazuje jako zkrácená interní reference (overlap-details.test.tsx). Neověřeno: vzhled na telefonu (ukázka na 4491 neumí nahrát soubor) a SQL test overlap_isolation.sql (na stroji není PostgreSQL). Dobrá návaznost pro DB: statement_overlap_details by mohla vracet i csv_original_id. Změna typu návratu ale vyžaduje drop a create s novým grantem, proto až s ověřením na DB.
3. Hotovo: SQL testy a migrace na dočasném PostgreSQL 16 (cloud). 78 migrací a 39 SQL testů prošlo, včetně csv_identity a pilot_corrections. Ověřeno jen na čisté databázi, ne na kopii produkce.
4. Hotovo (viz desátá fáze níže): Fio GPC, CSV, CAMT a export do POHODY.

## Desátá fáze · Fio a POHODA (Claude, 15. 12. večer)

Práce přešla na PC s Windows (klon `C:\Users\tedat\invoice-app`). Mac už slouží jen k Codexovi.

Hotovo a pokryto testy (vitest 291 souborů / 2652 testů, tsc a ESLint čisté):
- Fio GPC (docs/bank-formats/fio-gpc.md): parser ho četl správně už dřív (nepermutovaná čísla účtů). Nově: Fio pohyb s jiným kódem měny než 0203 na pozicích 119–122 skončí jako viditelná chyba, už se tiše nezaúčtuje jako koruny. Profil 2010 je v registry.ts záměrně NEOVĚŘENÝ, dokud nepřijde reálný anonymizovaný export.
- Fio CSV (docs/bank-formats/fio-csv.md, bank-formats/fio-csv.ts): rozpozná blok hlavičky, sám najde řádek se sloupci a spojí protiúčet s kódem banky. Účet z hlavičky musí projít mod-11 a souhlasit s IBAN. Nepoužije se sám (accountNumber zůstává null), jen předvybere účet v ručním přiřazení. Jiná volba uživatele import zastaví.
- Fio CAMT (docs/bank-formats/fio-camt.md): VS se čte i ve tvaru Fio „VS:…SS:…KS:…“ a starém „/VS/…“, z EndToEndId i CdtrRefInf/Ref. Dva různé VS znamenají žádný VS.
- POHODA XML (docs/accounting/pohoda-xml.md, lib/pohoda-xml.ts, GET /api/invoices/pohoda-export): jen faktury vystavené ve Splatnu, Windows-1250, rozpis DPH 21/12/0 %. Co nejde převést jednoznačně, vynechá s důvodem. Výstup prošel xmllint proti 73 oficiálním XSD od Stormware.
- Test OpenAPI kontraktu opraven pro Windows (oddělovač cest).

Neověřeno: reálné soubory z Fio (GPC, CSV, CAMT), import XML do skutečné POHODY, vzhled nového tlačítka a upozornění v UI (aplikace bez .env.local neběží).

Další kroky:
1. Získat anonymizované reálné exporty z Fio a ověřit je, potom přepnout profil 2010 na verified.
2. Zkušební import XML do POHODY (testovací účetní jednotka).
3. Vizuální kontrola UI (CSV přiřazení u Fio, panel pro účetní) na telefonu i desktopu.
4. Případně položky faktury a adresa odběratele v exportu POHODA (dnes jen souhrn podle sazeb, bez adresy).

## Jedenáctá fáze · kontrola měsíčního exportu
Panel účetní vyžádá report=full. Jeden multipart obsahuje XML, počet zahrnutých faktur a všechny výjimky pro vystavené faktury. Přímý export dál vrací XML, náhled výjimek v hlavičce do 4096 znaků a celkový počet X-Splatno-Skipped-Count. Test se 75 výjimkami porovnává i shodu bajtů XML. Zbývá ověřit v reálné POHODĚ a s výpisem pilotní firmy.

## Dvanáctá fáze · kontrola návrhů plateb
Přesný součet bez odkazu na doklad s odpovídajícím VS nemá přebít jeho částečnou úhradu ani přeplatek. Při změně výběru se ruší souhlas a skryté rozdělení částek. UI vypisuje doplatek či nepřiřazený přebytek. 186 cílených testů, lint a tsc prošly. Další kontrola v oddělené DB má ověřit souběh více úhrad téže faktury a vrácení přiřazení.

## Třináctá fáze · kontrola oprav a spolupráce přes terminál
Ověřeno přes Claude Code CLI. DELETE /api/payments má nově test úspěchu i konfliktu pro účetní, včetně ověření identity předané RPC. Nejde o ověření souběhu v databázi.

Pro další kontroly použij z kořene projektu `node scripts/claude-review.mjs logic src/app/api/payments/route.ts`. Profily design, react, testing a sql připojují vždy jen příslušný lokální podklad z Claude skills. Testing provádí statickou kontrolu. Skutečné testy spusť zvlášť. Před odesláním zkontroluj obsah, používej jen zdrojové soubory bez tajných údajů a dat zákazníků. Skript předává verzi z HEAD, nikoli necommitnuté úpravy. REVIEW_DRY_RUN=1 ověří vstup bez volání modelu. Limit 32 000 bajtů platí pro připravený vstup, ne pro celkovou spotřebu služby. Bez automatického spouštění při každém commitu.

## 13 · Archiv zrušených přiřazení
Archiv plateb čte potvrzená zrušení ze společné historie payment_allocation_events po 25 událostech. Migrace 20261215090000 zachovává měnu při odstranění přiřazení. Staré záznamy bez měny zůstávají označené. Testovací PostgreSQL prošel 39 SQL testy a čtyřmi scénáři souběhu. Migrace není nasazena do produkce. Zrušení přiřazení nevrací peníze plátci.

## 14 · Kontrola upomínek
Nedostupná historie není totéž co prázdná historie. Rozhoduje poslední jednoznačná revize. Neplatné termíny a zůstatky se označí k ruční kontrole. Pilot stále neumí z tohoto přehledu odeslat e-mail, automatické odesílání není povolené. K aktivaci je třeba znovu zkontrolovat stav přímo při odesílání a ověřit čerstvost výpisů v pilotní firmě.

## 15 · Fio pro jednu pilotní firmu
Načtení jednoho uzavřeného dne z banky iniciuje účetní. Server ověří firmu a účet, rezervuje interval v PostgreSQL a načítá CSV k ruční kontrole. Viz docs/bank-formats/fio-csv.md. Vypnuto bez konfigurace. Nejde o víceměnový automatický synchronizační proces. K ověření zbývá reálný výpis, bankovní spojení a kontrola telemetrie. Další fáze 16 má řešit odpověď POHODY na export a následnou synchronizaci.

## 16 · Čtení odpovědi POHODY
Pod měsíčním exportem účetní vybere XML odpověď POHODY. Prohlížeč zobrazí stav dávky, stavy položek a jejich poznámky. Soubor se nikam neposílá. Identifikátory lze ručně porovnat s původním exportem. Zbývá ověřit skutečnou odpověď pilotní účetní jednotky a svázat výsledky s konkrétním exportem před zavedením obousměrné synchronizace. Formát popisuje https://api.stormware.cz/pohoda/popis-struktury-xml/.

## 17 · Lokální integrační větev

Pro pokračování v tomto checkoutu používat větev integration/splatno-v1 a [stav integrace](INTEGRATION.md). Starší záznamy popisují původní pracovní kopii pilotu. Rozpracované porovnání exportu POHODY s odpovědí je převzaté. Vývoj pokračuje interně bez publicity a nasazení.
