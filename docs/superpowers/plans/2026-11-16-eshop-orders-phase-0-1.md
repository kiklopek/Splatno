# E-shop objednávky – fáze 0 a 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dokončit PR #11 a přidat `/v1/orders`: e-shop pošle objednávku placenou kartou a Splatno z ní samo vystaví uhrazenou fakturu, idempotentně a bez možnosti dvojí faktury.

**Architecture:** Objednávka je nový objekt `api_orders` se stavy `awaiting_payment → paid → invoiced` (+ `cancelled` pro další fáze). Stav mění jen SQL funkce (`security invoker`, zámek členství a advisory lock jako `create_api_customer`). Fakturu vystavuje existující `issueCreation` s deterministickým ID odvozeným z ID objednávky, takže opakování po výpadku nikdy nevytvoří druhou fakturu.

**Tech Stack:** Next.js route handlers (`src/app/api/v1`), Supabase/PostgreSQL migrace, Vitest, PGlite SQL testy (`scripts/test-*-db.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-16-eshop-orders-api-design.md`

**Větev:** `feature/api-orders` založená z `origin/feature/public-api-v1` (po merge PR #11 rebase na `main`).

## Global Constraints

- Chráněné cesty (`supabase/migrations/**`, `src/lib/payment-*.ts`, `src/lib/auth*.ts`) → agent `risk`, test před změnou.
- Historické migrace se neupravují. Nová migrace; po `apply_migration` přejmenovat soubor na skutečnou verzi z `list_migrations`.
- Automatika nesmí tiše přepsat peněžní údaj: rozpor = chyba (409/422), nikdy oprava.
- Částky v odpovědích jsou řetězce se 2 desetinnými místy; vstup číslo nebo řetězec s ≤ 2 desetinnými místy (stávající `apiMoney`).
- Všechny chyby přes `PublicApiError(message, status, code)`; texty česky.
- Fáze 1 přijímá jen `payment_method: "card"`. Ostatní → `422 payment_method_unavailable` (převod = fáze 3, dobírka = fáze 4).
- Před commitem `git status --short` a stagovat jen vlastní soubory (souběžné session).
- Po změnách kódu `graphify update .`.

## Review Focus

1. **Timeout mezi vložením faktury a navázáním na objednávku** → opakovaný `POST /orders` dokončí navázání stejné faktury, druhá nevznikne. *(Task 4: `resumes a paid order without a second invoice`)*
2. **Stejné `external_id`, změněný obsah** (cena upravená v administraci e-shopu) → `409 idempotency_conflict`, původní objednávka beze změny. *(Task 1 SQL + Task 5 route)*
3. **Součet nesedí** (položky + doprava ≠ `total_gross`, např. 3 × 33,33 + 99,00 vs. 199,00) → `422 total_mismatch` **před** uložením objednávky. *(Task 3: `rejects total mismatch before saving`)*
4. **Dva souběžné požadavky na stejnou objednávku** → jedna objednávka, jedna faktura. *(Task 1 SQL advisory lock + Task 4 deterministické ID)*
5. **`paid` voláno dvakrát s jinou referencí platby** → `409 order_state_conflict`, žádná druhá úhrada. *(Task 1 SQL + Task 5 route)*

---

### Task 0: Dokončit PR #11 (bez kódu, rozhodnutí uživatele)

**Files:** žádné změny kódu.

- [ ] **Step 1:** `npx vercel inspect dpl_J5JZc6i9YLFX6JWnVZC4NDbGVFz7 --logs` (nebo Vercel MCP `get_deployment` + build logs). Zapsat příčinu. Očekávání podle paměti: chybějící env proměnné náhledu (`EMAIL_MFA_SECRET`, `AUTH_EMAIL_DELIVERY_ENABLED`), ne kód.
- [ ] **Step 2:** `mcp__claude_ai_Supabase__list_migrations` → ověřit, že `20261114181840`, `20261114181846`, `20261114181857` jsou v produkci a že produkce nemá verze chybějící v `main` (dříve hlášené `rank_invoice_candidates`, `fix_normalize_vs`). Rozdíly vypsat.
- [ ] **Step 3:** Shrnout uživateli (příčina preview, stav migrací) a **zeptat se na souhlas** s „Ready for review“ a merge PR #11. Bez souhlasu nemergovat.
- [ ] **Step 4:** Po merge: `git fetch && git rebase origin/main feature/api-orders`.

### Task 1: Migrace `api_orders` + SQL testy

**Files:**
- Create: `supabase/migrations/<ts>_api_orders.sql`
- Create: `supabase/tests/api_orders.sql`
- Create: `scripts/test-api-orders-db.mjs` (kopie vzoru `scripts/test-public-api-customers-db.mjs`, načte `supabase/tests/api_orders.sql`)
- Modify: `.github/workflows/public-api-db.yml` (přidat běh nového skriptu)

**Interfaces – Produces:**
- Tabulka `public.api_orders`: `id uuid pk default gen_random_uuid()`, `organization_id uuid not null`, `api_key_id uuid not null references organization_api_keys`, `external_id text not null check (external_id ~ '^[A-Za-z0-9_.:/-]{1,64}$')`, `payload_hash text not null check (~ '^[a-f0-9]{64}$')`, `payload jsonb not null`, `status text not null check (status in ('awaiting_payment','paid','invoiced','cancelled'))`, `payment_method text not null check (payment_method in ('card','bank_transfer','cod','cash'))`, `currency text not null`, `total_gross numeric(14,2) not null check (> 0)`, `paid_at timestamptz`, `payment_reference text check (length ≤ 100)`, `invoice_id uuid references invoices(id)`, `created_at`, `updated_at`; `unique (organization_id, external_id)`; `check ((status in ('paid','invoiced')) = (paid_at is not null))`; `check ((status = 'invoiced') = (invoice_id is not null))`.
- Tabulka `public.api_order_events` (append-only): `id bigint identity`, `organization_id`, `order_id`, `event_type text check in ('received','paid','invoiced')`, `created_at`. Grant jen `select, insert` pro `service_role`.
- Rozšíření check constraintu `organization_api_keys.scopes` o `'orders:read','orders:write'` (`alter table … drop constraint organization_api_keys_scopes_check, add constraint … ` — přesný název ověřit v `pg_constraint`).
- `public.accept_api_order(target_org uuid, actor_user uuid, api_key uuid, payload_hash text, order_payload jsonb) returns jsonb` → `{ replayed: boolean, order: ApiOrderRow }`. Zámek členství `for share` (vzor `create_api_customer`), advisory lock na `target_org||':'||external_id`. Existující `(org, external_id)`: jiný hash → `raise exception 'API_IDEMPOTENCY_CONFLICT'`; stejný → replay. Nová: `status = case when (order_payload->>'paid')::boolean then 'paid' else 'awaiting_payment' end`, události `received` (+ `paid`).
- `public.mark_api_order_paid(target_org uuid, actor_user uuid, order_id uuid, paid_at timestamptz, payment_reference text) returns jsonb` → `{ replayed, order }`. `awaiting_payment` → `paid`; už `paid`/`invoiced` se stejnou referencí → replay; jiná reference nebo `cancelled` → `API_ORDER_STATE_CONFLICT`.
- `public.link_api_order_invoice(target_org uuid, order_id uuid, invoice_id uuid) returns jsonb` → `{ order }`. Vyžaduje `status='paid'`, fakturu stejné firmy, `invoices.amount = total_gross` a `invoices.paid_amount = invoices.amount`; jinak `API_ORDER_INVOICE_MISMATCH`. Už navázaná stejná faktura → bez změny.
- `ApiOrderRow` (JSON z funkcí): `id, external_id, status, payment_method, currency, total_gross (text), paid_at, payment_reference, invoice_id, created_at, updated_at` — bez `organization_id`, `payload`, `payload_hash`.
- Všechny funkce: `revoke all … from public, anon, authenticated; grant execute … to service_role`.

- [ ] **Step 1: Napsat `supabase/tests/api_orders.sql`** podle vzoru `supabase/tests/public_api_customers.sql` (fixture firma, admin, účetní, druhá firma, API klíč). Kontroly (každá `raise exception` při selhání):
  - první `accept_api_order` → `replayed=false`, `status='paid'` pro `paid:true`, `awaiting_payment` pro `paid:false`;
  - stejný hash → `replayed=true`, počet řádků 1;
  - jiný hash, stejné `external_id` → `API_IDEMPOTENCY_CONFLICT`, `payload` beze změny;
  - stejné `external_id` v jiné firmě → nová objednávka (izolace);
  - účetní (role `accounting`) → `42501`;
  - `mark_api_order_paid` dvakrát se stejnou referencí → replay; s jinou → `API_ORDER_STATE_CONFLICT`;
  - `link_api_order_invoice` s fakturou jiné částky nebo neuhrazenou → `API_ORDER_INVOICE_MISMATCH`; se správnou → `status='invoiced'`; podruhé stejná → beze změny;
  - `service_role` nemůže `update`/`delete` na `api_order_events`;
  - API klíč se scope `orders:write` jde vytvořit přes `create_organization_api_key`.
- [ ] **Step 2:** `node scripts/test-api-orders-db.mjs` → FAIL (funkce neexistuje).
- [ ] **Step 3:** Napsat migraci podle Interfaces.
- [ ] **Step 4:** `node scripts/test-api-orders-db.mjs` → `PASS`; `node scripts/check-migrations.mjs` → OK; `corepack pnpm test:db` → vše PASS.
- [ ] **Step 5:** `src/types/database.ts` doplnit typy nových tabulek a funkcí (ručně podle vzoru existujících API tabulek, nebo `generate_typescript_types` po aplikaci na staging).
- [ ] **Step 6: Commit** `feat(api): add order records with idempotent acceptance and payment state`.

### Task 2: Nová oprávnění `orders:read`, `orders:write`

**Files:**
- Modify: `src/lib/api-key-policy.ts`
- Test: `src/app/(workspace)/settings/api-keys-section.test.tsx`, `src/app/api/settings/api-keys/route.test.ts`

**Interfaces – Produces:** `ApiKeyScope` obsahuje `"orders:read" | "orders:write"`; štítky `"Čtení objednávek"`, `"Přijímání objednávek z e-shopu"`.

- [ ] **Step 1:** Test v `route.test.ts`: `POST /api/settings/api-keys` se `scopes: ["orders:write"]` → 201 a `rpc` volané s `granted_scopes: ["orders:write"]`. Test v `api-keys-section.test.tsx`: zaškrtávátko s textem `Přijímání objednávek z e-shopu` je vidět.
- [ ] **Step 2:** `corepack pnpm vitest run src/app/api/settings src/app/\(workspace\)/settings/api-keys-section.test.tsx` → FAIL.
- [ ] **Step 3:** Přidat scopes a štítky do `API_KEY_SCOPES` / `API_KEY_SCOPE_LABELS`.
- [ ] **Step 4:** Stejný příkaz → PASS.
- [ ] **Step 5: Commit** `feat(api): add order scopes to API key policy`.

### Task 3: Validace těla objednávky

**Files:**
- Create: `src/lib/public-api-orders.ts`
- Test: `src/lib/public-api-orders.test.ts`

**Interfaces:**
- Consumes: `apiObject`, `apiText`, `apiMoney`, `customerApiBody`, `PublicApiError` z `src/lib/public-api-input.ts`; `minorUnits` z `src/lib/money.ts`.
- Produces:
  ```ts
  export type OrderApiBody = {
    external_id: string; order_date: string; currency: string;
    payment_method: "card"; paid: boolean; paid_at: string | null; payment_reference: string;
    customer: ReturnType<typeof customerApiBody>;
    items: { description: string; quantity: string; unit: string; unit_price_gross: string; vat_rate: number | null; sku: string }[];
    shipping: { description: string; price_gross: string; vat_rate: number | null } | null;
    total_gross: number; note: string;
  };
  export function orderApiBody(value: unknown): OrderApiBody;
  ```
  Povolená pole: `external_id, order_date, currency, payment_method, paid, paid_at, payment_reference, customer, items, shipping, total_gross, note`. Položka: `description, quantity, unit, unit_price_gross, vat_rate, sku` (limity jako `invoiceApiBody`, `sku` ≤ 64). Max 200 položek.

- [ ] **Step 1: Testy** (`describe("orderApiBody")`):
  - `accepts a paid card order` → vrací normalizovaný objekt, `paid_at` ISO;
  - `rejects total mismatch before saving`: položky `3 × "33.33"` + doprava `"99.00"`, `total_gross: "199.00"` → `PublicApiError` se `status 422`, `code "total_mismatch"`, `details.computed === "198.99"`;
  - `rejects unsupported payment methods in phase 1`: `bank_transfer` → `422 payment_method_unavailable`;
  - `requires paid_at when paid is true` → 400;
  - `rejects unknown fields` → 400;
  - `rejects external_id with spaces or > 64 chars` → 400.
- [ ] **Step 2:** `corepack pnpm vitest run src/lib/public-api-orders.test.ts` → FAIL.
- [ ] **Step 3:** Implementovat `orderApiBody`. Součet: `Σ minorUnits(quantity × unit_price_gross)` zaokrouhlený po řádcích na haléře + doprava, porovnat s `minorUnits(total_gross)`.
- [ ] **Step 4:** Stejný příkaz → PASS.
- [ ] **Step 5: Commit** `feat(api): validate e-shop order payloads`.

### Task 4: Služba objednávek (přijetí, vystavení faktury, navázání)

**Files:**
- Create: `src/lib/api-order-server.ts`
- Test: `src/lib/api-order-server.test.ts`

**Interfaces:**
- Consumes: `OrderApiBody`, `orderApiBody` (Task 3); `issueCreation` z `src/lib/invoice-issue-server.ts`; `apiOperationId`, `stableApiHash` z `public-api-input.ts`; `invoiceApiResponse` z `public-api-invoices.ts`; SQL funkce z Tasku 1.
- Produces:
  ```ts
  export type ApiOrder = { id: string; external_id: string; status: "awaiting_payment" | "paid" | "invoiced" | "cancelled"; payment_method: string; currency: string; total_gross: string; paid_at: string | null; payment_reference: string | null; invoice_id: string | null; created_at: string; updated_at: string };
  export type OrderResult = { order: ApiOrder; invoice: ReturnType<typeof invoiceApiResponse> | null; replayed: boolean };
  export async function acceptOrder(identity: ApiContext, body: OrderApiBody): Promise<OrderResult>;
  export async function confirmOrderPayment(identity: ApiContext, orderId: string, paidAt: string, reference: string): Promise<OrderResult>;
  export function orderInvoiceDraft(order: ApiOrder, body: OrderApiBody, invoiceId: string, today: string): CreationDraft;
  ```
- Chování:
  - `acceptOrder`: `rpc("accept_api_order", { target_org, actor_user, api_key: identity.keyId, payload_hash: stableApiHash(body), order_payload: body })`. Mapování chyb: `API_IDEMPOTENCY_CONFLICT` → `409 idempotency_conflict`; `42501` → `401 invalid_api_key`. Je-li `status === "paid"` a `invoice_id === null` → `issueOrderInvoice`. Je-li `invoiced` → načíst fakturu, vrátit.
  - `issueOrderInvoice` (interní): `invoiceId = apiOperationId(org, "order-invoice", order.id)`; `issueCreation(identity, orderInvoiceDraft(...), { autoNumber: true, defaultPaymentAccount: true, paidAmount: Number(order.total_gross), expectedTotal: Number(order.total_gross), requestHash: order-payload hash })`; pak `rpc("link_api_order_invoice", …)`. Selže-li navázání → `503 order_invoice_pending` (opakování stejného POST to dokončí).
  - `orderInvoiceDraft`: `issue_date = today` (`todayInTimeZone()`), `tax_date = paid_at` v Europe/Prague jako `YYYY-MM-DD`, `due_date = issue_date`, `payment_method: "bank"`, `variable_symbol = external_id`, pokud odpovídá `/^\d{1,10}$/`, jinak `""`; položky + doprava jako řádek `price_mode: "gross"`; `public_note`: `"Uhrazeno platební kartou, objednávka {external_id}."` + `note`; `internal_note`: `"API objednávka {order.id}, platba {payment_reference}"`.

- [ ] **Step 1: Testy** (mock `issueCreation` a `service.rpc` jako v `src/app/api/v1/customers/route.test.ts`):
  - `issues a paid invoice for a new paid card order`: `issueCreation` volané s `paidAmount === expectedTotal === 1210`, `request_id === apiOperationId(org,"order-invoice",orderId)`; `link_api_order_invoice` voláno; výsledek `order.status === "invoiced"`;
  - `resumes a paid order without a second invoice`: replay vrátí `status:"paid", invoice_id:null`, `issueCreation` vrátí `replayed:true` → navázání proběhne, `issueCreation` se stejným `request_id`;
  - `does not issue an invoice for an unpaid order` → `issueCreation` nevoláno, `invoice: null`;
  - `maps idempotency conflict to 409`;
  - `surfaces link failure as 503 order_invoice_pending`;
  - `orderInvoiceDraft uses the payment date as tax date` (`paid_at "2026-11-15T23:30:00Z"` → `tax_date "2026-11-16"`).
- [ ] **Step 2:** `corepack pnpm vitest run src/lib/api-order-server.test.ts` → FAIL.
- [ ] **Step 3:** Implementovat.
- [ ] **Step 4:** Stejný příkaz → PASS.
- [ ] **Step 5:** Ruční kontrola PDF uhrazené faktury (`src/lib/invoice-pdf.ts` je chráněná cesta, **neměnit**): vystavit v testu dokument s `paid_amount = amount` a ověřit, že PDF neukazuje výzvu k úhradě/QR jako u neuhrazené. Pokud ukazuje, zastavit a nahlásit uživateli (samostatné rozhodnutí o `payment_method: "card"`).
- [ ] **Step 6: Commit** `feat(api): issue paid invoices from card orders`.

### Task 5: Routy `/v1/orders`

**Files:**
- Create: `src/app/api/v1/orders/route.ts` (`GET`, `POST`)
- Create: `src/app/api/v1/orders/[id]/route.ts` (`GET`)
- Create: `src/app/api/v1/orders/[id]/paid/route.ts` (`POST`)
- Test: `src/app/api/v1/orders/route.test.ts`
- Modify: `src/lib/api-route-contract.test.ts` (pokud vyjmenovává v1 routy)

**Interfaces – Consumes:** `publicApi`, `readApiJson`, `apiRequireScope`, `apiResourceId`, `apiNotFound`, `apiPage`, `encodeApiCursor` (`src/lib/public-api*.ts`); `acceptOrder`, `confirmOrderPayment` (Task 4).

- `POST /orders`: scope `orders:write`; pokud `paid` → navíc `apiRequireScope(identity, "invoices:write")` a `"payments:write"`. Odpověď `201` (nová) / `200` (replay), tělo `OrderResult`.
- `GET /orders`: scope `orders:read`, filtry `status`, `external_id`, kurzor jako `/invoices`.
- `GET /orders/{id}`: `orders:read`, 404 pro cizí firmu.
- `POST /orders/{id}/paid`: `orders:write` + `invoices:write` + `payments:write`; tělo `{ paid_at, payment_reference }`; `API_ORDER_STATE_CONFLICT` → `409 order_state_conflict`.

- [ ] **Step 1: Testy:** `POST` bez `payments:write` u zaplacené → 403 `insufficient_scope`; `POST` nová → 201, replay → 200; změněný obsah → 409; `GET /orders/{id}` cizí firmy → 404 a dotaz obsahuje `eq("organization_id", org)`; `paid` s jinou referencí → 409; `GET /orders?status=bogus` → 400.
- [ ] **Step 2:** `corepack pnpm vitest run src/app/api/v1/orders` → FAIL.
- [ ] **Step 3:** Implementovat routy.
- [ ] **Step 4:** Stejný příkaz → PASS.
- [ ] **Step 5: Commit** `feat(api): expose order endpoints`.

### Task 6: OpenAPI a dokumentace

**Files:**
- Modify: `src/lib/public-api-openapi.ts`, `src/lib/public-api-openapi.test.ts`
- Modify: `docs/api-v1.md` (sekce „Objednávky z e-shopu“: příklad `curl` s kartou, tabulka stavů, chování při opakování, omezení fáze 1)

- [ ] **Step 1:** Test: OpenAPI obsahuje cesty `/orders`, `/orders/{id}`, `/orders/{id}/paid`, schéma `Order` a security scopes `orders:read`, `orders:write`.
- [ ] **Step 2:** `corepack pnpm vitest run src/lib/public-api-openapi.test.ts` → FAIL.
- [ ] **Step 3:** Doplnit OpenAPI a dokumentaci.
- [ ] **Step 4:** Stejný příkaz → PASS.
- [ ] **Step 5: Commit** `docs(api): document e-shop order endpoints`.

### Task 7: Celkové ověření a PR

- [ ] **Step 1:** `corepack pnpm typecheck && corepack pnpm lint && corepack pnpm test && corepack pnpm test:db && corepack pnpm build` → vše bez chyb. (Pozor: kopie `invoice-app-*` v kořeni repa nesmí do běhu vstoupit; spouštět ve worktree.)
- [ ] **Step 2:** Golden testy párování + `payment-matching-check` beze změny (objednávky párování nemění, ale ověřit).
- [ ] **Step 3:** `graphify update .`
- [ ] **Step 4:** Push větve a **draft** PR s popisem, co fáze 1 umí a neumí. Migraci na staging/produkci aplikovat jen po souhlasu uživatele; po `apply_migration` přejmenovat soubor podle `list_migrations`.

---

**Další plány (až po fázi 1):** fáze 2 webhooky + PDF/e-mail na pozadí, fáze 3 převod předem (výzva k platbě – potvrdit s účetní), fáze 4 dobírka/`fulfill`/`cancel`, fáze 5 nastavení napojení v UI + klient.
