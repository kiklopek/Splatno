# Splatno — připravenost projektu a návrh dalšího rozvoje

Datum: 14. 11. 2026. Jde o analýzu, nikoliv změnu aplikace či nasazení.

## Závěr

Splatno má rozsáhlé a použitelné fakturační jádro. Z dostupných důkazů ale nelze potvrdit, že je celý produkt bez výhrad připravený pro širší komerční provoz. Nejvyšší prioritu mají vynucení MFA na všech datových cestách, sjednocení aplikace s produkční databází a úplný test přihlášených procesů na stagingu.

Přítomnost funkce v kódu, úspěšný unit test, úspěšný build a reálný produkční průchod jsou různé úrovně důkazu. Níže jsou odlišené. Nejsou zde odhadovaná procenta dokončení.

## Rozsah a výchozí stav

- Lokální větev `main`, HEAD `5ec6c642409fbc1104cb2c43b55434bba810077f`, s již existujícími necommitnutými úpravami. Tyto úpravy nebyly měněny.
- Vercel pro `www.splatno.com`: produkční deployment `dpl_7AYfsw9SbHdp6f7pVKdL5dkveXtf`, stav READY, commit `15ca0c1e37a2d1b06d6870b443c3e5415a1b3adb`.
- Supabase `liczsygjiuaobdzytyea`: ACTIVE_HEALTHY. Kontrolována metadata, oprávnění, advisory a agregované záznamy automatu. Nebyly načítány obsahy zákaznických faktur či dokumentů.
- Kontrola zdrojů zahrnovala fakturaci, OCR, platby, upomínky, autentizaci, tarify, CI a existující auditní podklady. Aplikace má 70 souborů API route handlerů.
- Build a unit testy byly odděleny do dočasné kopie sledovaných souborů se současnými lokálními úpravami. V kořeni leží další celé pracovní kopie `invoice-app-*`, které jinak zkreslují rozsah kontrol; běžný Vitest filtr podle názvu souboru může spustit i jejich testy.
- Nebyly odesílány e-maily, měněny faktury, spouštěny produkční crony, prováděny platby ani měněno schéma.

## Co už produkt obsahuje

| Oblast | Implementace | Co je a není aktuálně doložené |
|---|---|---|
| Registrace a přístup | Registrace firmy, onboarding, ARES, přihlášení, obnova hesla, e-mailové MFA, role, pozvánky a dočasná podpora | Veřejné stránky běží. Plný nový přihlášený browser průchod nebyl proveden; MFA má níže uvedené mezery. |
| Faktury | Vytvoření, položky a DPH, číslování, PDF, QR, odeslání, historie, archiv, úhrady a storno | Aktuální izolované DB testy vystavení, smíšených sazeb, neměnnosti snapshotu a číslování prošly. |
| Import a OCR | Upload, validace souborů, textová a skenovaná PDF, obrázky, Tesseract, volitelná Gemini větev, čtení vloženého ISDOC a QR | Implementováno; skutečné externí rozpoznání Gemini nebylo nyní voláno. |
| Bankovní platby | CSV/GPC, CAMT větev, kontrola importu, deduplikace, částečné úhrady, více faktur na platbu, ruční opravy a asistované párování | Rozsáhlá implementace. Zapnutí všech volitelných větví a průchod každou bankou nejsou potvrzené. Nebylo nalezeno hotové přímé bankovní API napojení. |
| Upomínky | Plánování, šablony, fronta, retry, pozastavení, suppression a podepsané Resend webhooky | DB testy rezervací, opakování, blokací, rolí a izolace prošly. Sedm posledních dnů má každý jeden úspěšný plánovaný běh; všechny měly `sent=0`, tedy nedokládají aktuální doručení zprávy. |
| Přehledy | Dashboard, reporty, PDF/CSV výstupy, zákazníci, vyhledávání, oznámení | Přítomné v aplikaci. Kompletní aktuální přihlášené UI ověření chybí. |
| Esko | Odpovědi z firemních dat, rozpoznání omezených záměrů a navigace | Existuje už nyní; jde o lokální logiku, nikoliv obecného jazykového agenta. Kód sám nezapisuje účetní změny. |
| Předplatné | Stripe, tarify, trial, limity, webhook a správa předplatného | Aktuální izolované DB testy prošly. Platba kartou, selhání inkasa a úplný webhook průchod nebyly nyní provedeny. |
| Blockchain | V hlavním zdrojovém stromu, závislostech a dokumentaci nenalezena implementace | Nový návrh níže; přesné dřívější zadání nebylo dohledáno. |

## Potvrzené problémy a mezery podle priority

### P1 — MFA není společnou hranicí přístupu k datům

Aktuální produkční metadata potvrzují SELECT pro roli `authenticated` na `invoices`. Její SELECT politika používá `private.is_org_member(organization_id)`. Živá definice helperu kontroluje uživatele, členství a platnost podpory; nekontroluje aplikační MFA ani úroveň `aal2`.

To znamená, že ochrana v aplikačním API nechrání tuto přímou databázovou cestu druhým faktorem. Dřívější audit tento scénář skutečně reprodukoval na izolované databázi; nyní byla znovu ověřena přetrvávající konfigurace, bez čtení produkčních faktur. Nejde o důkaz úniku mezi firmami.

Další potvrzená mezera: `src/lib/email-mfa-core.ts` obsahuje bezpodmínečnou výjimku pro pevný testovací e-mail. Výjimka není omezena na development/test.

Požadovaný výsledek: samotné heslo nesmí stačit k přístupu k finančním datům ani přes REST/RPC/Storage. Zvolit a otestovat ucelenou variantu: serverový přístup po MFA s uzavřením přímých cest, nebo databázově vynucené MFA. Změnu připravit s testy všech rolí a dvou firem, aby neodřízla legitimní čtení členství a další existující funkce.

### P1 — produkční databáze není reprodukovatelná z hlavního checkoutu

Lokální kontrola potvrzuje 59 validních migrací, živá historie obsahuje 68. Produkce má navíc:

1. `20261109212631_phase0_anon_hardening`
2. `20261109233000_f1a_fk_indexes_retention`
3. `20261110000000_f1b_audit_events`
4. `20261110010000_f2_payment_ledger_shadow`
5. `20261110020000_f3_invoice_customer_expand`
6. `20261110030000_f4_jobs_queue`
7. `20261110040000_f5_drop_dead_invoice_policies`
8. `20261110120000_rank_invoice_candidates`
9. `20261111090000_fix_normalize_vs`

Některé soubory existují v dalších místních pracovních kopiích nebo souhrnných SQL souborech. To nenahrazuje jejich verzování v kanonickém checkoutu. Nová databáze podle hlavní větve proto nevznikne ve stejném stavu jako produkce.

Požadovaný výsledek: dohledat přesné nasazené SQL a historii, sjednotit je do repozitáře a ověřit replay i kompatibilitu aplikace. Produkční migrace znovu slepě nespouštět. READY deployment sám tento nesoulad nevylučuje.

### P1 — zelené CI nepotvrzuje přihlášený produkt

Poslední načtený [CI běh](https://github.com/kiklopek/invoice-app/actions/runs/43278542049) patří commitu `911e1acb47f7197a5cbc8dcb68b24a6db3207420`, nikoliv lokálnímu HEAD nebo uvedenému produkčnímu deploymentu. Log uvádí:

- 256 unit test souborů a 2 227 úspěšných testů;
- E2E: 300 passed, **226 skipped**, **4 flaky**;
- `E2E_ALLOW_UNAUTHENTICATED: true` a neúspěšné vytvoření session;
- nestabilní scénáře v desktop Safari: změna breakpointů CZ/EN a chybové stavy české registrace.

Požadovaný výsledek: samostatný HTTPS staging, skutečné testovací účty, MFA scénář a povinný release audit bez přeskočených kritických testů. Repo už má přísnější ručně spouštěný workflow `release-audit.yml`; běžné CI není jeho náhrada. Ověřit konkrétní commit, který má jít do produkce.

### P2 — ochrana hesel, provozní důkazy a dokumentace

- Živý Supabase advisory hlásí vypnutou kontrolu uniklých hesel. [Vysvětlení a nastavení](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
- Advisory dále hlásí 27 INFO „RLS enabled no policy“. U kontrolovaných servisních tabulek `audit_events`, `jobs`, `customers`, `invoice_documents` zároveň chybí SELECT granty pro anon/authenticated. Tato hlášení proto nelze paušálně označit za 27 bezpečnostních chyb. Všechna oprávnění každého objektu tím nejsou certifikována.
- Kontrola neodhalila veřejně spustitelné `SECURITY DEFINER` funkce ve schématu public pro roli anon. Nejde o kompletní audit všech RPC a privilegovaných cest.
- Chybí nový důkaz úplné Stripe platby, skutečného produkčního e-mailového webhooku, obnovy databáze a souborů ze zálohy a chování při výpadku poskytovatele. Tyto části jsou neověřené, nikoliv automaticky rozbité.
- OCR review a keyword suggestions se zapisují; v aplikačním zdroji nebyl nalezen jejich čtecí průchod pro zlepšení dalšího OCR. Slib „učí se z oprav“ proto není doložený.
- README stále popisuje interní Hlavica aplikaci, omezenou registraci a pouze lokální OCR. Aktuální kód obsahuje veřejnou registraci více firem a volitelnou externí větev. Aktualizovat provozní dokumentaci a pravidla práce s dokumenty podle skutečně zapnuté konfigurace.
- Kořen pracovního adresáře obsahuje další celé kopie aplikace. Kontroly musí mít jasný rozsah; jinak se mohou spouštět testy nebo lint z jiných větví.

## Aktuální ověření

- Kompletní unit/regresní sada současné dočasné kopie: **249 souborů, 2 182 testů, vše prošlo**, 97,2 s. Rozdíl vůči 2 227 testům posledního vzdáleného CI odpovídá jinému commitu; výsledky se nesčítají.
- `corepack pnpm typecheck`: prošlo.
- `corepack pnpm exec eslint src e2e scripts --max-warnings 0`: prošlo. Jde o uvedený rozsah, ne tvrzení o čistotě všech dalších pracovních kopií v kořeni.
- `corepack pnpm check:migrations`: prošlo, 59 lokálních migrací. Tato kontrola neporovnává živou historii.
- Produkční build dočasné kopie s `APP_BASE_URL=https://www.splatno.com`: prošel. První pokus zastavila nedostupnost Google Fonts v sandboxu; opakování s povoleným přístupem k síti prošlo bez úpravy aplikace.
- Izolované PGlite DB testy: multi-tenant guards, billing exemption, auto booking policy, support sessions, reminder queue fairness, Stripe a měsíční limity, vystavení faktur a ochrana odesílání prošly. PGlite nenahrazuje reálný souběh spojení ani Supabase Auth E2E. Tyto sady přehrávají 59 místních migrací, ne devět dodatečných produkčních změn.
- Dodatečné DB ověření plateb a výstupů: robust reconciliation, integrity guards, payment assistance, CAMT evidence, release permissions, customer email, onboarding, financial report, invoice creation a dashboard snapshot prošly ve stejném izolovaném harnessu.
- Aktuální Chromium produkční smoke test: `/`, `/en`, `/login`, `/register` HTTP 200, bez zachycené JS výjimky a bez horizontálního přetečení při 1440×1000. Nepřihlášený `/dashboard` skončil na `/login`. Landing při 390×844 bez horizontálního přetečení. Formuláře se neodesílaly; další mobilní obrazovky ani Safari tím nejsou ověřené.
- Produkční automat: každý ze sedmi posledních dnů eviduje jeden `scheduled / succeeded` běh s nulovým počtem odeslaných zpráv. Poslední 14. 11. 2026 v 07:29:51 pražského času. Důkaz běhu, nikoliv doručitelnosti e-mailů.
- Čerstvý online audit závislostí byl blokován automatickou kontrolou schválení kvůli odesílání dependency metadata do npm. Poslední načtený CI log z 12. 11. uvádí dvě moderate zranitelnosti; to není aktuální bezpečnostní výsledek všech závislostí.

## Doporučené nové funkce

Pořadí je návrh podle přínosu pro současný produkt, nikoliv potvrzení dříve dohodnutého backlogu. Rozsah a odhady je potřeba upřesnit před implementací.

| Pořadí | Funkce | Přínos a vazba na existující stav | Náročnost |
|---|---|---|---|
| 1 | Přímé bankovní napojení | Pravidelné načtení transakcí bez ručních souborů; využije současný ledger a párování. Začít jedním poskytovatelem a obnovou souhlasu. | Vyšší |
| 2 | Účetní konektor | Vybrat první systém podle pilotních zákazníků, např. Pohoda nebo Money. Nejprve export a evidence synchronizace; parser ISDOC už existuje, kompletní konektor tím není hotový. | Střední až vyšší |
| 3 | Opakované faktury | Šablony, plán, přehled příštího vystavení, pozastavení a ochrana před duplicitou; vhodné pro pravidelné služby. | Střední |
| 4 | Zákaznický platební portál | Bezpečný omezený odkaz na PDF, stav platby, QR a možnost nahlásit problém; nemá zpřístupnit interní poznámky. | Střední |
| 5 | Schvalování a řešení sporů | Odpovědná osoba, interní komentáře, schválení a pozastavení vymáhání při reklamaci. | Střední |
| 6 | Řízené učení OCR | Využít potvrzené opravy ve stejné firmě se zdrojem, historií a možností odvolání; naváže na již sbíraná review data. | Střední až vyšší |
| 7 | Výhled inkasa a rizikové pohledávky | Kdy lze čekat peníze podle splatností a historie; uvádět předpoklady a oddělit měny. Přehledy už existují, predikce musí přidat novou hodnotu. | Střední |
| 8 | API a odchozí webhooky | Napojení CRM a dalších systémů, scope oprávnění, podpisy, retry a historie doručení. Interní HTTP API už existuje, veřejné integrační API vyžaduje vlastní smlouvu. | Vyšší |
| 9 | Blockchainový důkaz integrity | Nezávislé ověření konkrétního finálního PDF a případně exportu auditní historie. Diferenciace pro zákazníky, kteří to skutečně potřebují. | Střední |
| 10 | Rozšíření Eska | Nejprve konkrétní dotazy s odkazy na zdrojová data a vysvětlení nesrovnalostí. Až potom návrhy akcí se schválením a auditem. | Podle rozsahu |

## Blockchain: doporučený první rozsah

Původní konkrétní domluvu se nepodařilo dohledat. Toto je nový technický a produktový návrh.

První použití: **doložit, že určitá verze finálního PDF existovala nejpozději v čase potvrzeném blockchainem a že kontrolovaný soubor má stejný obsah**. Kandidátem je [OpenTimestamps](https://opentimestamps.org/), který podporuje časové důkazy ukotvené v Bitcoinu a nezávislé ověřování.

Navržený průchod:

1. Po vystavení uložit přesné finální bajty PDF do soukromého neměnného úložiště. Nestačí později PDF znovu vygenerovat; metadata generátoru mohou změnit otisk.
2. Vypočítat SHA-256 a zaznamenat verzi dokumentu, algoritmus a návaznost na fakturu. Výstup musí být stabilně dohledatelný i po změně šablony.
3. Zpracovat žádost mimo HTTP požadavek: fronta, idempotence, retry a sledování stavu.
4. Odeslat otisk poskytovateli časového důkazu, uchovat odpověď a následně dokončený ověřitelný důkaz. Do blockchainu nedávat obsah faktury ani identitu klienta; veřejná metadata omezit na minimum.
5. V UI rozlišit „čeká na potvrzení“, „ověřeno“ a „nepodařilo se“. Samotné přijetí požadavku není hotový blockchainový důkaz.
6. Umožnit stáhnout PDF i důkaz a ověřit je nezávisle na dostupnosti Splatna. Vlastní ověřovací stránka může počítat otisk lokálně v prohlížeči.

Akceptace: původní PDF a důkaz se ověří; změna jediného bajtu ověření odmítne; opakované zpracování nevytvoří duplicitní zakázku; výpadek poskytovatele nezablokuje vystavení; rozpracovaný důkaz se neoznačí za potvrzený; export lze ověřit mimo aplikaci.

Hranice tvrzení: tento důkaz nepotvrzuje pravdivost faktury, dodání služby, identitu vystavitele ani zaplacení. Úhrada zůstává doložena platební evidencí. Požadavky na právní účinek a případné kvalifikované časové razítko vyžadují samostatné posouzení. Kryptoplatby, peněženky, tokenizace a financování pohledávek jsou samostatné produkty a nejsou součástí doporučeného prvního rozsahu.

## Doporučený postup

1. **Uzavřít release mezery:** MFA hranice a výjimka, migrace v repozitáři, povinný staging audit a sjednocený release commit.
2. **Ověřit celý hlavní proces:** registrace → MFA → firma → faktura/PDF → odeslání → webhook → výpis → párování → zastavení upomínek → report. Dvě firmy a všechny role; také chyby, duplicity a retry.
3. **Ověřit provoz:** Stripe testovací platba a lifecycle, skutečné testovací doručení e-mailu, obnova DB i souborů, alert na neproběhlý cron a selhávající frontu, realistické zatížení a OCR limity.
4. **Pilot s omezeným počtem firem:** zaznamenat čas ušetřený importem a párováním, počet ručních oprav a důvody kontaktování podpory. Podle toho vybrat první bankovní a účetní integraci.
5. **Rozvíjet automatizaci:** banky → účetnictví → opakovaná fakturace/portál podle pilotu. Blockchain ověřit malým prototypem, pokud zákazník potřebuje nezávislý důkaz integrity.

Za „ready“ bych projekt označil až pro konkrétní release, jehož kritické scénáře projdou bez přeskočení, schéma bude reprodukovatelné, MFA nepůjde obejít přímým přístupem a bude doložená obnova i provoz integrací. Samotné přidání blockchainu tyto podmínky neřeší.
