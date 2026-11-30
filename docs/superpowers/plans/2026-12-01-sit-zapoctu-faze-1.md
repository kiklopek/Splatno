# Síť zápočtů — fáze 1: dvoustranný zápočet — implementační plán

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dvě firmy ve Splatnu, které si navzájem fakturují, dostanou návrh zápočtu. Po potvrzení administrátorů obou firem se zápočet zaúčtuje v obou firmách, vznikne doklad a jde ho zrušit jen oboustranně.

**Architecture:** Data napříč firmami čtou a zapisují výhradně databázové funkce `security definer`, které smí volat jen `service_role`. Aplikace volá RPC přes `identity.service` stejně jako u `confirm_manual_payment`. Zaúčtování zapíše v každé firmě do `bank_payments` řádek se zdrojem `setoff` a potvrzenou alokaci. Faktura se aktualizuje stejně jako u ruční úhrady. Párování výpisů se nemění.

**Tech Stack:** Supabase Postgres (plpgsql, RLS), Next.js route handlers, React, pdf-lib, Vitest, PGlite harness (`scripts/*-db.mjs`).

**Spec:** [docs/superpowers/specs/2026-12-01-sit-zapoctu-design.md](../specs/2026-12-01-sit-zapoctu-design.md). Odkazy I1–I10 a V/D/U/F/K míří tam.

## Global Constraints

- Chráněné cesty podle `CLAUDE.md`: na `supabase/migrations/**`, `payment-*.ts` a autorizaci pracuje agent `risk`.
- Historická migrace se nikdy neupravuje. Změna existující funkce jde přes novou migraci s `create or replace` stejné signatury. Předtím se dohledá, která migrace drží aktuální tělo, a to včetně devíti migrací z produkce (Task 0).
- Pokud se migrace nasazuje přes Supabase MCP `apply_migration`, lokální soubor se hned přejmenuje na skutečně zapsanou verzi (`list_migrations`). Pokud se nasazuje skriptem v SQL Editoru, zapíše se pod verzí z repa (viz paměť o přestavbě DB).
- Bezpečnostní síť se píše **před** změnou: každý úkol začíná testem, který dnes selže.
- Nepřepisovat `save_bank_statement_allocations`, `reconcile_bank_statement` ani `saveRows`/`commit` v `gpc-import-panel.tsx`. Před každým commitem, který se dotkne plateb, musí projít `statement-proposals.golden.test.ts` a `node scripts/payment-matching-check.mjs`.
- Každá nová tabulka má zapnuté RLS a `revoke all ... from public, anon, authenticated`. Každá nová funkce má `revoke all ... from public, anon, authenticated` a `grant execute ... to service_role`.
- Akce, která mění peníze, se v UI potvrzuje dialogem s rozsahem dopadu, například: „Započíst 80 000,00 Kč s firmou Stavby Novák s.r.o.? Vaše pohledávka i závazek se sníží o 80 000,00 Kč.“
- Texty v UI jsou česky. Kódy chyb a stavů jsou anglicky a do češtiny se překládají jen v `src/lib/setoff/copy.ts`.
- Před psaním route handlerů si přečti příslušný návod v `node_modules/next/dist/docs/` (AGENTS.md).
- Pracuje se na nové větvi `feature/setoff-network-f1` z `main`, ne na `feature/public-api-v1-local`.
- Sdílené soubory (`app-shell.tsx`, `settings-client.tsx`, `payment-assistance-db-fixture.mjs`) se commitují technikou z paměti o souběžných session (`git update-index --cacheinfo`), nikdy `git add` celého souboru.
- Migrace v tomto plánu mají pracovní verze `20261201120000`–`20261201120600`. Před nasazením se ověří, že verze nejsou v produkci obsazené.

## Review Focus

1. **Chybné IČO na faktuře** ukáže návrh firmě, která s vystavitelem neobchoduje. Ta firma musí mít možnost návrh odmítnout s důvodem `not_our_liability` a nic se nezaúčtuje. Test v Task 5.
2. **Banka spáruje platbu mezi prvním a druhým potvrzením.** Návrh musí zastarat s důvodem `remaining_changed` a v žádné firmě se nesmí změnit `paid_amount`. Test v Task 5.
3. **Dvojí odeslání potvrzení** (dvojklik, retry sítě) po zaúčtování vrátí `idempotent: true` a v každé firmě zůstane přesně jeden řádek `setoff`. Test v Task 5.
4. **Vystoupení ze sítě s otevřeným návrhem** zneplatní návrh (`withdrawn`) a zaúčtované zápočty nechá být. Test v Task 2.
5. **Jednostranné odpárování zápočtu** v obrazovce plateb nebo storno faktury se zápočtem selže s `setoff_requires_bilateral_reversal` / `invoice_has_setoff` a UI ukáže srozumitelnou hlášku. Testy v Task 6 a Task 9.

---

### Task 0: Brány před implementací (bez kódu)

**Files:**
- Create: `docs/superpowers/specs/2026-12-01-sit-zapoctu-f0-brany.md` (záznam výsledků)

- [ ] **Step 1: Ověřit, že produkční migrace jsou v repozitáři**

Run: `ls supabase/migrations | grep -E "^202611(09|10|11)"`
Expected: všech devět verzí z revize připravenosti (`20261109212631` … `20261111090000`). Pokud chybí, **stop**. Doplnění patří do samostatné práce (P1 z revize ze 14. 11.), protože bez něj se nedá dohledat aktuální tělo funkcí plateb.

- [ ] **Step 2: Dohledat aktuální definice funkcí, na které plán navazuje**

Pro `confirm_manual_payment`, `unassign_bank_payment_allocations`, `reopen_paid_invoice` a constraint `bank_payments.source` zapsat do záznamu, která migrace drží poslední definici (`grep -ln "function public.<jméno>\|function <jméno>" supabase/migrations/*`, nejnovější soubor vyhrává). Ověřit i proti produkci přes `pg_get_functiondef`.

- [ ] **Step 3: Změřit hustotu sítě (vyžaduje souhlas uživatele s dotazem nad produkcí)**

Spustit jen tento souhrnný dotaz. Výsledkem jsou čtyři čísla, žádné názvy ani IČO.

```sql
with members as (select id, ico from public.organizations where ico ~ '^[0-9]{8}$'),
edges as (
  select i.organization_id as creditor, m.id as debtor, i.currency,
         sum(i.amount - i.paid_amount) as open_amount
  from public.invoices i join members m on m.ico = i.counterparty_ico and m.id <> i.organization_id
  where i.status in ('pending','overdue') group by 1,2,3)
select count(*) as edges,
       count(distinct creditor) as creditors,
       (select count(*) from edges a join edges b on a.creditor=b.debtor and a.debtor=b.creditor
          and a.currency=b.currency and a.creditor<b.creditor) as mutual_pairs,
       (select coalesce(sum(least(a.open_amount,b.open_amount)),0) from edges a join edges b
          on a.creditor=b.debtor and a.debtor=b.creditor and a.currency=b.currency
          and a.creditor<b.creditor) as nettable_amount
from edges;
```

- [ ] **Step 4: Zjistit, jak se dotazovat insolvenčního rejstříku**

Ověřit veřejné webové služby ISIR (isir.justice.cz) a zaznamenat endpoint, formát odpovědi pro dotaz podle IČO, limity a podmínky použití. Rozhodnout, co znamená výsledek `listed`: jakékoli řízení, které není pravomocně skončené. Bez tohoto záznamu nezačne Task 4.

- [ ] **Step 5: Právní posouzení**

Získat odpovědi na otázky 1, 2 a 5 z § 7 specu, včetně textu podmínek členství (`terms_version = '2026-12-v1'`) a vzoru dohody o zápočtu. Bez písemného souhlasu se nezačne Task 5.

- [ ] **Step 6: Commit záznamu**

```bash
git add docs/superpowers/specs/2026-12-01-sit-zapoctu-f0-brany.md
git commit -m "docs(setoff): record phase 0 gates"
```

---

### Task 1: Testovací harness pro síť zápočtů

**Files:**
- Create: `scripts/test-setoff-network-db.mjs`
- Create: `supabase/tests/setoff_network.sql`, `supabase/tests/setoff_booking.sql`, `supabase/tests/setoff_reversal.sql`

**Interfaces:**
- Consumes: `replayMigrations(exec, withoutPgcrypto)` ze `scripts/payment-assistance-db-fixture.mjs`.
- Produces: `node scripts/test-setoff-network-db.mjs` spustí tři SQL soubory v tomto pořadí a vypíše `Passed <soubor>`. Každý soubor začíná společnou fixturou: firmy `org_a` (IČO `11111111`), `org_b` (`22222222`), `org_c` (`33333333`, mimo síť); v každé admin a `accounting` člen; předplatné `billing_exempt`; faktury A→B `A-1` (100 000, splatnost před 10 dny) a `A-2` (30 000) a B→A `B-1` (80 000), vše CZK.

- [ ] **Step 1: Napsat runner podle `scripts/test-payment-assistance-db.mjs`.** Místo `runSqlRegressions` čte tři nové soubory a odstraní řádky začínající `\`.
- [ ] **Step 2: Do `setoff_network.sql` dát fixturu a první aserci, která dnes selže**

```sql
if to_regclass('public.setoff_network_memberships') is null then raise exception 'setoff schema missing'; end if;
```

- [ ] **Step 3: Spustit** `node scripts/test-setoff-network-db.mjs`. Expected: FAIL `setoff schema missing`.
- [ ] **Step 4: Commit**

```bash
git add scripts/test-setoff-network-db.mjs supabase/tests/setoff_*.sql
git commit -m "test(setoff): add failing database harness for setoff network"
```

---

### Task 2: Schéma a členství v síti (I1, I10, F1)

**Files:**
- Create: `supabase/migrations/20261201120000_setoff_network_schema.sql`
- Test: `supabase/tests/setoff_network.sql`

**Interfaces:**
- Produces tabulky (všechny s RLS, bez grantů pro `anon` a `authenticated`):
  - `setoff_network_memberships(organization_id uuid pk → organizations, status text check in ('active','left'), terms_version text not null, joined_by uuid, joined_at timestamptz, left_by uuid, left_at timestamptz)`
  - `setoff_proposals(id uuid pk, kind text check ('bilateral'), status text check in ('open','booked','stale','rejected','withdrawn','reversal_requested','reversed'), org_low uuid, org_high uuid, currency char(3), amount numeric(14,2) check (amount>0), input_hash text, stale_reason text, agreement_number text unique, created_at, booked_at, reversed_at)` + unikátní index `(org_low, org_high, currency) where status='open'`
  - `setoff_proposal_items(proposal_id → setoff_proposals, invoice_id → invoices, creditor_org uuid, debtor_org uuid, amount numeric(14,2) check (amount>0), remaining_at_proposal numeric(14,2), primary key(proposal_id, invoice_id))`
  - `setoff_approvals(proposal_id, organization_id, actor_user, kind text check in ('approve','reject','reversal'), acknowledged_liability boolean not null default false, reason text, created_at, unique(proposal_id, organization_id, kind))`
  - `setoff_events(id bigint identity pk, proposal_id, organization_id, actor_user, event_type text, details jsonb, created_at)`
  - `setoff_insolvency_checks(ico text check (ico ~ '^[0-9]{8}$'), checked_at timestamptz, result text check in ('clear','listed','unavailable'), source_ref text, primary key(ico, checked_at))`
  - sekvence `setoff_agreement_seq`
  - constraint `bank_payments.source` rozšířený na `('bank_import','manual','setoff')` (název constraintu podle Task 0 Step 2)
- Produces funkci `public.set_setoff_network_membership(target_org uuid, actor_user uuid, join_network boolean, terms_version text) returns jsonb` → `{"status":"active"|"left"}`. Chyby: `insufficient_permission` (není admin), `organization_ico_missing`.

- [ ] **Step 1: Napsat testy do `setoff_network.sql`**
  - `authenticated` nemá `SELECT` na žádnou z šesti tabulek (`has_table_privilege`) ani `EXECUTE` na `set_setoff_network_membership`.
  - Člen `accounting` dostane `insufficient_permission`.
  - Admin A i admin B se připojí, `status='active'`.
  - Vložení `bank_payments` se `source='setoff'` projde a `source='bogus'` selže.
  - Vystoupení A: `status='left'`, `left_by` vyplněné. Ručně vložený návrh `open` mezi A a B přejde na `withdrawn` a událost `withdrawn_membership_left` existuje. Ručně vložený `booked` zůstane `booked` (Review Focus 4).
- [ ] **Step 2: Spustit**, Expected: FAIL.
- [ ] **Step 3: Napsat migraci.** Při vystoupení zneplatní otevřené návrhy firmy ve stejné transakci.
- [ ] **Step 4: Spustit** `node scripts/test-setoff-network-db.mjs`, Expected: `Passed setoff_network.sql`. Spustit i `node scripts/test-payment-assistance-db.mjs`, Expected: všechny stávající regrese projdou.
- [ ] **Step 5: Commit** `feat(setoff): add network membership schema`

---

### Task 3: Hledání dvojic a pohled pro firmu (I1, I3, I5, V2, V4)

**Files:**
- Create: `supabase/migrations/20261201120100_setoff_detection.sql`
- Test: `supabase/tests/setoff_network.sql`

**Interfaces:**
- Produces `public.refresh_setoff_proposals(target_org uuid) returns integer`: počet otevřených návrhů firmy po obnovení. Pro každého člena B páruje otevřené faktury A→B (`counterparty_ico = B.ico`) a B→A (`counterparty_ico = A.ico`) ve stejné měně. `amount = least(součet zbývajících A→B, součet zbývajících B→A)`. Částku rozdělí na každé straně od nejstarší splatnosti, při shodě podle `invoice_number`, pak `id`. `input_hash` je sha256 seřazených dvojic `(invoice_id, remaining)`. Existující otevřený návrh se stejným hashem zůstává. Jiný hash ho přepne na `stale` (`inputs_changed`) a vznikne nový. Nečlenové a firmy bez platného IČO se nikdy neúčastní.
- Produces `public.setoff_proposals_for_org(target_org uuid) returns jsonb` (pole). Každý prvek má **jen** tyto klíče:
  `id, status, currency, amount, stale_reason, agreement_number, counterparty_name` (z vlastní faktury firmy), `receivables` (vlastní faktury: `invoice_id, invoice_number, due_date, remaining, amount`), `payables` (faktury protistrany adresované této firmě: `invoice_number, issue_date, due_date, total, amount` **bez** `invoice_id`), `approved_by_me, approved_by_counterparty, can_approve`.

- [ ] **Step 1: Napsat testy**
  - Po připojení A a B vrátí `refresh_setoff_proposals(org_a)` hodnotu `1`. Návrh má `amount = 80000`. Položky A: `A-1` 80 000 (starší splatnost), `A-2` 0, tedy bez položky. Položky B: `B-1` 80 000.
  - Součet položek firmy A jako věřitele se rovná součtu položek firmy A jako dlužníka (I3).
  - Druhé volání bez změny vrátí `1` a `id` návrhu je stejné.
  - Po `confirm_manual_payment(org_b, B-1, admin_b, 10000, current_date)` je původní návrh `stale/inputs_changed` a nový má `amount = 70000`.
  - `org_c` (mimo síť) s fakturou na A: žádný návrh.
  - Faktura `cancelled` nebo jiná měna se neúčastní.
  - `setoff_proposals_for_org(org_a)`: prvky `payables` nemají klíč `invoice_id` a nemají `notes`, `counterparty_email` ani `created_by`.
  - `setoff_proposals_for_org(org_c)` vrátí `[]`.
- [ ] **Step 2: Spustit**, Expected: FAIL `function refresh_setoff_proposals does not exist`.
- [ ] **Step 3: Napsat migraci.** Uvnitř funkce zamknout `pg_advisory_xact_lock(hashtextextended(least(a,b)::text||greatest(a,b)::text,0))`.
- [ ] **Step 4: Spustit**, Expected: PASS.
- [ ] **Step 5: Commit** `feat(setoff): detect bilateral setoff proposals`

---

### Task 4: Kontrola insolvence (I6)

**Files:**
- Create: `supabase/migrations/20261201120200_setoff_insolvency.sql`
- Create: `src/lib/setoff/insolvency.ts`, `src/lib/setoff/insolvency.test.ts`
- Test: `supabase/tests/setoff_booking.sql`

**Interfaces:**
- Produces SQL `public.record_setoff_insolvency_check(target_ico text, check_result text, source_ref text) returns void`.
- Produces SQL `public.setoff_proposal_icos(target_org uuid, proposal_id uuid) returns text[]`: obě IČO, jen pokud je `target_org` stranou návrhu. Jinak `proposal_not_found`.
- Produces TS:
  ```ts
  export type InsolvencyResult = "clear" | "listed" | "unavailable";
  export interface InsolvencyRegistry { check(ico: string): Promise<{ result: InsolvencyResult; sourceRef: string }> }
  export function createIsirRegistry(fetchImpl?: typeof fetch): InsolvencyRegistry;
  export async function ensureFreshInsolvencyChecks(service: SupabaseClient, icos: string[], registry: InsolvencyRegistry, now?: Date): Promise<InsolvencyResult[]>;
  ```
  `ensureFreshInsolvencyChecks` nedotazuje IČO, které má záznam `clear` mladší než 24 h. Každý výsledek zapíše přes RPC. Výjimku, timeout (10 s) nebo neznámou odpověď převede na `unavailable`.

- [ ] **Step 1: Vitest** `insolvency.test.ts`:
  - falešný registr vrací `clear` → RPC volané s `clear`,
  - registr hodí chybu → `unavailable`,
  - čerstvý záznam (`checked_at` před 1 h) → registr se nevolá,
  - záznam starý 25 h → registr se volá,
  - `createIsirRegistry` s `fetch`, který vrátí HTTP 500 → `unavailable`.
- [ ] **Step 2: SQL test:** `setoff_proposal_icos(org_c, návrh A–B)` vyhodí `proposal_not_found`. `authenticated` nemá `EXECUTE` na obě funkce.
- [ ] **Step 3: Spustit** `corepack pnpm exec vitest run src/lib/setoff/insolvency.test.ts` a DB runner, Expected: FAIL.
- [ ] **Step 4: Implementovat** podle záznamu z Task 0 Step 4 (endpoint a parsování ISIR).
- [ ] **Step 5: Spustit oba testy**, Expected: PASS.
- [ ] **Step 6: Commit** `feat(setoff): add fail-closed insolvency check`

---

### Task 5: Potvrzení, odmítnutí a zaúčtování (I2–I7, I9, V3, F1, F2)

**Files:**
- Create: `supabase/migrations/20261201120300_setoff_booking.sql`
- Test: `supabase/tests/setoff_booking.sql`

**Interfaces:**
- Produces `public.approve_setoff_proposal(target_org uuid, actor_user uuid, proposal_id uuid, acknowledged_liability boolean) returns jsonb` → `{"status":"awaiting_counterparty"|"booked"|"stale","idempotent":boolean,"stale_reason":text|null,"agreement_number":text|null}`.
  Chyby: `insufficient_permission` (není admin `target_org`), `proposal_not_found`, `liability_not_acknowledged`, `proposal_not_open`.
- Produces `public.reject_setoff_proposal(target_org uuid, actor_user uuid, proposal_id uuid, reason text) returns jsonb` → `{"status":"rejected"}`. `reason` je jeden z `not_our_liability | disputed | prefer_payment | other`.
- Kódy `stale_reason`: `remaining_changed | invoice_closed | membership_inactive | insolvency_check_missing | insolvency_listed`.
- Zaúčtování probíhá v transakci posledního potvrzení. Pro každou položku vloží do firmy věřitele:
  - `bank_payments(external_id = 'setoff:'||proposal_id||':'||invoice_id, source='setoff', match_status='matched', booked_on = dnešek v Europe/Prague, amount, currency, invoice_id, imported_by = actor_user)`,
  - potvrzenou `bank_payment_allocations`,
  - aktualizaci faktury stejnými pravidly pro `paid_amount`, `status`, `paid_at` a `next_reminder_at` jako `confirm_manual_payment` (aktuální tělo podle Task 0 Step 2).
  
  `agreement_number = 'ZAP-' || rok || '-' || lpad(nextval('setoff_agreement_seq')::text, 6, '0')`.

- [ ] **Step 1: Napsat testy** (fixtura z Task 1, A a B v síti, návrh 80 000, čerstvé `clear` záznamy pro obě IČO):
  - `accounting` člen A → `insufficient_permission`.
  - Admin A s `acknowledged_liability=false` → `liability_not_acknowledged`.
  - Admin A potvrdí → `awaiting_counterparty`, `paid_amount` žádné faktury se nezměnil.
  - Admin B potvrdí → `booked` a `agreement_number` odpovídá `^ZAP-2026-\d{6}$`. Po zaúčtování: `A-1.paid_amount=80000`, `B-1.paid_amount=80000`, `B-1.status='paid'`, v každé firmě právě jeden `bank_payments` se `source='setoff'`, alokace `is_committed`.
  - Opakované potvrzení B vrátí `idempotent:true` a počet řádků `setoff` se nezmění (Review Focus 3).
  - Nový návrh, A potvrdí, pak se `B-1` zaplatí ručně přes `confirm_manual_payment` → potvrzení B vrátí `stale/remaining_changed` a `paid_amount` se jinak nezměnil (Review Focus 2).
  - Záznam IČO B `listed` → `stale/insolvency_listed`. Žádný záznam mladší 24 h → `stale/insolvency_check_missing`.
  - B odmítne s `not_our_liability` → `rejected`, žádné peníze (Review Focus 1).
  - Událost v `setoff_events` existuje pro každý krok.
  - `authenticated` nemá `EXECUTE` na obě funkce.
- [ ] **Step 2: Spustit**, Expected: FAIL.
- [ ] **Step 3: Napsat migraci.** Zámky `pg_advisory_xact_lock(hashtextextended(org::text,0))` vzít pro obě firmy v pořadí `org_low`, `org_high`. Klíč zámku je stejný jako v `confirm_manual_payment`, takže se zápočet nemůže potkat s ruční úhradou nebo importem výpisu. Před zápisem ověřit I3: součet položek každé firmy jako věřitele se rovná součtu jako dlužníka.
- [ ] **Step 4: Spustit** DB runner, `node scripts/test-payment-assistance-db.mjs`, `corepack pnpm exec vitest run src/lib/statement-proposals.golden.test.ts` a `node scripts/payment-matching-check.mjs`. Expected: vše projde.
- [ ] **Step 5: Commit** `feat(setoff): approve and book bilateral setoff`

---

### Task 6: Oboustranné zrušení a ochrany (I8)

**Files:**
- Create: `supabase/migrations/20261201120400_setoff_reversal.sql`
- Test: `supabase/tests/setoff_reversal.sql`

**Interfaces:**
- Produces `public.request_setoff_reversal(target_org uuid, actor_user uuid, proposal_id uuid, reason text) returns jsonb` → `{"status":"reversal_requested"|"reversed","idempotent":boolean}`. První strana stav přepne na `reversal_requested`, druhá strana zápočet zruší. Zrušení volá `unassign_bank_payment_allocations(org, payment_id, actor)` pro každý řádek `setoff`, vždy s adminem firmy, které platba patří (uložený v `setoff_approvals` druhu `reversal`). Pak nastaví `bank_payments.match_status` podle stavu, který po `unassign` platí u ruční úhrady.
- Produces trigger `private.guard_setoff_allocation()` (`before delete or update` na `bank_payment_allocations`): když alokace patří platbě se `source='setoff'` a `current_setting('splatno.setoff_reversal', true)` není `'on'`, vyhodí `setoff_requires_bilateral_reversal`. Funkce zrušení nastaví `set_config('splatno.setoff_reversal','on',true)`.
- Produces trigger `private.guard_setoff_invoice()` (`before update` na `invoices`): přechod na `cancelled` u faktury s potvrzenou `setoff` alokací vyhodí `invoice_has_setoff`.

- [ ] **Step 1: Napsat testy** (výchozí stav: zaúčtovaný zápočet z Task 5):
  - `unassign_bank_payment_allocations` na řádek `setoff` přímo → `setoff_requires_bilateral_reversal`,
  - `reopen_paid_invoice` na `B-1` → stejná chyba,
  - storno `A-1` → `invoice_has_setoff`,
  - A požádá → `reversal_requested` a peníze beze změny,
  - opakovaná žádost A → `idempotent:true`,
  - B potvrdí → `reversed`, `A-1.paid_amount=0`, `B-1.paid_amount=0`, `B-1.status` v (`pending`, `overdue`),
  - běžná ruční úhrada jde dál odpárovat (ochrana se týká jen `setoff`).
- [ ] **Step 2: Spustit**, Expected: FAIL.
- [ ] **Step 3: Napsat migraci.** Pokud aktuální tělo `reopen_paid_invoice` (Task 0 Step 2) nemaže ani nemění alokace, rozšířit `guard_setoff_invoice` i o přechod `paid` → `pending|overdue` u faktury s potvrzenou `setoff` alokací bez příznaku `splatno.setoff_reversal`.
- [ ] **Step 4: Spustit** DB runner a regrese z Task 5 Step 4, Expected: PASS.
- [ ] **Step 5: Commit** `feat(setoff): require bilateral reversal`

---

### Task 7: Oznámení

**Files:**
- Create: `supabase/migrations/20261201120500_setoff_notifications.sql`
- Modify: mapování typů oznámení v UI (soubor najít podle `payment_unmatched` v `src/`)
- Test: `supabase/tests/setoff_booking.sql`

**Interfaces:**
- Typy: `setoff_proposed`, `setoff_awaiting_you`, `setoff_booked`, `setoff_stale`, `setoff_rejected`, `setoff_reversal_requested`, `setoff_reversed`. Publikum je `array['accounting','admin']`. Pokud `notification_events.type` má check constraint, rozšířit ho v této migraci.
- Funkce z Task 3, 5 a 6 volají `private.emit_notification` s klíčem `'setoff:'||proposal_id||':'||typ||':'||org`. Funkce se mění přes `create or replace` v této migraci; těla se převezmou z Task 3–6.
- Text oznámení nesmí obsahovat nic, co firma nesmí vidět (I1): název protistrany jen z vlastní faktury, částka a číslo dohody.

- [ ] **Step 1: Testy:** po potvrzení A má B oznámení `setoff_awaiting_you`. Po zaúčtování mají obě `setoff_booked`. `org_c` nemá žádné.
- [ ] **Step 2: Spustit**, FAIL. **Step 3: Implementovat.** **Step 4: Spustit**, PASS.
- [ ] **Step 5: Commit** `feat(setoff): notify both parties`

---

### Task 8: Doklad: dohoda o zápočtu (U1, V3)

**Files:**
- Create: `src/lib/setoff/agreement-pdf.ts`, `src/lib/setoff/agreement-pdf.test.ts`
- Create: `supabase/migrations/20261201120600_setoff_agreement_data.sql` (`public.setoff_agreement_data`)

**Interfaces:**
- SQL `public.setoff_agreement_data(target_org uuid, proposal_id uuid) returns jsonb`: jen pro stranu návrhu a stav `booked` nebo `reversed`. Vrací `agreement_number, booked_at, currency, amount, parties[{name, ico, approved_at, approved_by_email}], items[{creditor_ico, debtor_ico, invoice_number, issue_date, amount}], reversed_at`.
- TS `buildSetoffAgreementPdf(input: SetoffAgreementData): Promise<Uint8Array>` přes `pdf-lib` se stejným načtením písma s diakritikou jako v `src/lib/invoice-pdf.ts`. Do `invoice-pdf.ts` se nezasahuje. Text dohody je vzor schválený v Task 0 Step 5.

- [ ] **Step 1: Vitest:** PDF má jednu nebo víc stran. Extrahovaný text obsahuje `ZAP-2026-000001`, obě IČO, `80 000,00 Kč` a čísla faktur. U `reversed_at` obsahuje „Zrušeno“.
- [ ] **Step 2: SQL test:** `org_c` → `proposal_not_found`. Stav `open` → `agreement_not_available`.
- [ ] **Step 3–4: Spustit (FAIL), implementovat, spustit (PASS).**
- [ ] **Step 5: Commit** `feat(setoff): generate setoff agreement document`

---

### Task 9: API

**Files:**
- Create: `src/app/api/setoff/route.ts` (+ `route.test.ts`)
- Create: `src/app/api/setoff/[id]/approve/route.ts`, `[id]/reject/route.ts`, `[id]/reversal/route.ts`, `[id]/agreement/route.ts` (+ testy)
- Create: `src/app/api/settings/setoff-network/route.ts` (+ test)
- Create: `src/lib/setoff/types.ts`, `src/lib/setoff/copy.ts`
- Modify: `src/app/api/payments/...` route, která volá `unassign_bank_payment_allocations`, aby mapovala chybu `setoff_requires_bilateral_reversal` na 409 s textem z `copy.ts`. Totéž platí pro storno faktury v `src/app/api/invoices/[id]/route.ts` a chybu `invoice_has_setoff`.

**Interfaces:**
- Vzor: `getRequestIdentity()`, `isSameOriginMutation()`, `apiError()`, `logError()` jako v `src/app/api/invoices/[id]/route.ts`.
- `GET /api/setoff` → `{ proposals: SetoffProposalView[] }`, role `accounting|admin`. `POST /api/setoff` → obnoví návrhy, vrátí totéž.
- `POST /api/setoff/[id]/approve` s tělem `{ acknowledged_liability: true }`, jen `admin`. Nejdřív `setoff_proposal_icos`, pak `ensureFreshInsolvencyChecks` s `createIsirRegistry()`, pak `approve_setoff_proposal`. Vrací výsledek RPC. Stav `stale` je HTTP 200 s důvodem, ne chyba.
- `POST /api/setoff/[id]/reject` `{ reason }`, `POST /api/setoff/[id]/reversal` `{ reason }`, jen `admin`.
- `GET /api/setoff/[id]/agreement` → `application/pdf`, `Content-Disposition: attachment; filename="<agreement_number>.pdf"`.
- `GET|PUT /api/settings/setoff-network` `{ joined: boolean }`, `PUT` jen `admin`, `terms_version='2026-12-v1'`.
- `copy.ts` exportuje `setoffStatusLabel(status)`, `setoffStaleReasonText(reason)`, `setoffErrorText(code)`. Texty:
  - `remaining_changed`: „Mezitím se změnila úhrada některé z faktur. Návrh jsme přepočítali.“
  - `insolvency_listed`: „Protistrana je vedená v insolvenčním rejstříku. Zápočet nelze provést.“
  - `insolvency_check_missing`: „Insolvenční rejstřík teď nejde ověřit. Zkuste to prosím později.“
  - `setoff_requires_bilateral_reversal`: „Tato úhrada je zápočet. Zrušit ho můžete jen se souhlasem protistrany v sekci Zápočty.“
  - `invoice_has_setoff`: „Faktura obsahuje zápočet. Nejdřív zápočet zrušte v sekci Zápočty.“

- [ ] **Step 1: Testy routes** (vzor `src/app/api/payments/route.test.ts` a `__test-helpers__.ts`):
  - `viewer` → 403 na GET,
  - `accounting` → 403 na approve,
  - cizí origin → 403,
  - approve bez `acknowledged_liability` → 400,
  - registr vrátí `unavailable` → RPC se volá a odpověď je `stale/insolvency_check_missing`,
  - agreement vrací `application/pdf`,
  - odpárování `setoff` platby → 409 s textem z `copy.ts`.
- [ ] **Step 2: Spustit** `corepack pnpm exec vitest run src/app/api/setoff src/app/api/settings/setoff-network`, FAIL.
- [ ] **Step 3: Implementovat.** **Step 4: Spustit**, PASS. Spustit i `corepack pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(setoff): add setoff API`

---

### Task 10: UI — sekce Zápočty, nastavení a historie úhrad (V4, F2, F3)

**Files:**
- Create: `src/app/(workspace)/zapocty/page.tsx`, `src/app/(workspace)/zapocty/zapocty-client.tsx` (+ test)
- Create: `src/app/(workspace)/settings/setoff-network-section.tsx`
- Modify: `src/components/layout/app-shell.tsx` (položka menu „Zápočty“ pro `accounting|admin`), `src/app/(workspace)/settings/settings-client.tsx` (vložit sekci), `src/lib/invoice-payment-history.ts` (zdroj `setoff` → „Zápočet ZAP-…“), `src/lib/role-access.ts` jen pokud `canAccessPage` pro `viewer` cestu `/zapocty` nepustí (ověřit testem)

**Interfaces:**
- Konzumuje API z Task 9 a `copy.ts`.
- Karta návrhu ukazuje protistranu, dva sloupce („Vaše pohledávky“ / „Vaše závazky“) s čísly faktur a částkami k zápočtu a řádek „Vaše pohledávky i závazky se sníží o X“ (V4, I3). Dál stav obou potvrzení.
- Tlačítko „Potvrdit zápočet“ vidí jen `admin`. Otevře dialog s rozsahem dopadu (Global Constraints) a povinným zaškrtnutím „Potvrzuji, že faktury č. … jsou náš závazek vůči …“ (F2). `accounting` vidí místo tlačítka text „Potvrdit může administrátor firmy.“ (F3).
- Odmítnutí má výběr důvodu (`not_our_liability`, `disputed`, `prefer_payment`, `other`).
- Prázdný stav bez členství vysvětlí síť a odkáže do Nastavení. Prázdný stav s členstvím: „Zatím nemáte s nikým v síti vzájemné pohledávky.“

- [ ] **Step 1: Komponentové testy:**
  - `accounting` nevidí tlačítko potvrzení,
  - dialog nejde odeslat bez zaškrtnutí,
  - stav `stale` ukáže text z `copy.ts`,
  - historie úhrad zobrazí „Zápočet ZAP-2026-000001“ místo „Platba“.
- [ ] **Step 2: FAIL. Step 3: Implementovat. Step 4: PASS + `corepack pnpm exec eslint src --max-warnings 0`.**
- [ ] **Step 5: Ověřit v prohlížeči** (skill `run`): dvě lokální firmy, připojení do sítě, návrh, potvrzení A, potvrzení B, stažení dohody, žádost o zrušení a zrušení. Pořídit snímky pro desktop 1440×1000 a mobil 390×844.
- [ ] **Step 6: Commit** `feat(setoff): add setoff workspace and settings`

---

### Task 11: Zařazení do regresí a release kontrola

**Files:**
- Modify: `scripts/payment-assistance-db-fixture.mjs` (přidat tři `setoff_*.sql` do `runSqlRegressions`)
- Modify: `.github/workflows/` job, který spouští DB regrese (najít podle `test-payment-assistance-db`), pokud spouští runner podle jména
- Create: `e2e/setoff.spec.ts` (dvě firmy, celý průchod z Task 10 Step 5)

- [ ] **Step 1: Přidat soubory do regresí a spustit** `node scripts/test-payment-assistance-db.mjs`, Expected: `Passed setoff_network.sql`, `Passed setoff_booking.sql`, `Passed setoff_reversal.sql` a všechny dosavadní.
- [ ] **Step 2: Celá sada:** `corepack pnpm typecheck`, `corepack pnpm exec eslint src e2e scripts --max-warnings 0`, `corepack pnpm exec vitest run`, `corepack pnpm check:migrations`, `node scripts/payment-matching-check.mjs`. Expected: vše projde.
- [ ] **Step 3: E2E** proti stagingu se skutečnými testovacími účty (ne `E2E_ALLOW_UNAUTHENTICATED`). Expected: `setoff.spec.ts` projde a není přeskočený.
- [ ] **Step 4: `graphify update .`**
- [ ] **Step 5: Commit** `test(setoff): include setoff in release regressions`
- [ ] **Step 6: Nasazení migrací** až po výslovném souhlasu uživatele, po ověření volných verzí a s přejmenováním souborů podle skutečně zapsané verze. Funkci zapnout jen pilotním firmám: členství v síti je opt-in, takže bez připojení se nic nezmění.
