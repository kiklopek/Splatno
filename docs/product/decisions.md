# Provozní rozhodnutí pro pilot

Veřejná /simulace zpracovává soubory v paměti stránky. Není potřeba serverové API pro simulaci ani úložiště dokumentů. Šablona ukládá jen hlavičku a mapování do sessionStorage na výslovný pokyn. Vymazání odstraní i šablony, stažené CSV zůstává u uživatele. Export výběru je ruční mezikrok před importem. Ověřit e-mail, sazbu DPH a případné dřívější úhrady.

## Zavedení v izolovaném prostředí

1. Ověřit základní migrace, zálohu, obnovu a přístupová práva. Použít oddělený Supabase a testovací e-mailový transport, žádné ostré Stripe klíče. Aplikovat migraci 20261215010000_pilot_consent.sql po migracích API. Ověřit, že anon ani authenticated nemohou měnit sloupce souhlasu nebo volat pilot_usage ani přes obecná tabulková oprávnění.
2. Vybrat novou testovací organizaci bez starých front, s auto_booking off. SPLATNO_PILOT_ORGS obsahuje čárkou oddělená ID na serveru aplikace i cronu. SPLATNO_PILOT_READY nechat prázdné. Denní check-due takovou firmu přeskočí. Ručně vyvolané zprávy a jiné systémy tím nejsou blokované.
3. Přehledy → Dnes v pilotu ukazuje nejvýše 50 nejstarších faktur po termínu. Účetní a správce mají přístup. Jen správce mimo podporu může změnit souhlas. GET /api/work-items čte stejnou frontu. GET /api/billing/estimate?closed=100&issued=200 slouží přihlášeným. GET /api/billing/usage a GET /api/impact přijímají volitelný month ve formátu YYYY-MM.
4. Až po testech povolit konkrétní ID v SPLATNO_PILOT_READY. Globální PAYMENT_RECONCILIATION_MODE=automatic ovlivňuje i jiné firmy, proto jej neměnit na sdíleném prostředí kvůli pilotu. Správce potvrdí přesné shody v /reports/pilot přes POST /api/automation. Nové ověřené KB GPC se shodou účtu, VS, částky a měny mohou využít existující párování. CSV a další banky ponechat k revizi.
5. Při chybě přepnout na návrhy, odebrat ID z READY, ponechat ho v ORGS a zkontrolovat aktivní úlohy, dříve zaúčtované položky a audit. Zastavení automatizace nevrací staré platby. Před návratem staré verze zastavit cron a ověřit frontu. Odstranění ID z ORGS obnoví původní režim včetně připomínek.

## Omezení

Výsledek pilot_usage je přepočtený snímek podle aktuálního stavu přidělení plateb. Oprava mění původní měsíc, nevytváří účetní dobropis. Chybí neměnný registr oprav a průběžný serverový finanční limit. Simulace používá datum bankovní platby, provozní snímek čas skutečného uzavření v Europe/Prague. U neúplných měsíců se účtuje v odhadu celý základ.

## Spolupráce

Codex vlastní implementaci, integraci a testování větve. Claude připravuje nezávislé testovací scénáře bez přístupu k zákaznickým datům. Žádné současné editace stejných souborů. Před větším úkolem ověřit dostupný limit v každém nástroji, nesrovnávat procenta různých období jako kredity. Za výběr banky, souhlas a rozhodnutí o ostrém provozu odpovídá provozovatel s pilotní firmou.

## Měsíční rozpočet v simulaci

Po migraci 20261215040000_pilot_budget.sql může správce pilotní firmy mimo podporu na stránce Dnes uložit limit pro aktuální kalendářní měsíc v Praze. Částka je celé číslo od 0 do 10 000 000 Kč bez DPH. Prázdné pole zruší limit. Nastavení se do dalšího měsíce nepřenáší. Každá změna přidá revizi, pokus přepsat změnu druhého správce vrátí 409. GET /api/billing/usage ukazuje vedle plné ceny i projekci s rozpočtem. Částka pod 490 Kč nepokryje základ. Do limitu vstupují jen celá uzavření. Projekce popisuje hypotetický počet ručních rozhodnutí, nic neúčtuje a neovlivní skutečný proces párování. Ostrý finanční limit a registr oprav zůstávají samostatným úkolem.
