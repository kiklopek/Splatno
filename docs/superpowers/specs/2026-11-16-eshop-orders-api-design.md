# Napojení e-shopu na Splatno: objednávky → faktury → platby

Datum: 16. 11. 2026 · Stav: **návrh k odsouhlasení** · Navazuje na PR #11 (Veřejné API v1)

## Proč a co má vzniknout

Řetězec ve Splatnu dnes začíná fakturou: vystavení → odeslání → upomínky →
spárování platby z bankovního výpisu. Cíl je prodloužit ho o krok dopředu:

**objednávka v e-shopu → Splatno ji přijme → samo z ní udělá správný doklad →
zbytek řetězce běží jako dnes → e-shop se okamžitě dozví, co se stalo.**

Má to fungovat pro nový e-shop uživatele a stejně tak pro e-shop libovolné jiné
firmy ve Splatnu (nic specifického pro jeden obchod v kódu).

## Co už je hotové (PR #11) a co chybí

Hotové a ověřené v CI: API klíče s oprávněními per firma, limit požadavků, audit,
idempotence (`Idempotency-Key`), `POST /invoices`, PDF, odeslání, zákazníci,
platby, upomínky, události (polling), reporty, OpenAPI.

Chybí pro „plné napojení“:

| Mezera | Dopad dnes |
|---|---|
| Neexistuje **objednávka** | E-shop musí sám poskládat hotovou fakturu včetně DPH u každé položky a variabilního symbolu. Logika fakturace tak žije v e-shopu, každý další e-shop ji musí napsat znovu. |
| Žádné **webhooky** | E-shop se o zaplacení dozví jen opakovaným dotazováním `GET /events`. Pomalé a zbytečná zátěž. |
| Žádná **politika dokladu podle způsobu platby** | Kartou zaplaceno ≠ převod předem ≠ dobírka. Dnes musí e-shop rozhodnout sám, kdy a jaký doklad vznikne. |
| Žádné **storno / vrácení** | Zrušená objednávka po vystavení faktury nemá cestu (ve Splatnu chybí opravný daňový doklad). |
| Pomalé kroky v požadavku | Generování PDF a odeslání e-mailu by zdržely odpověď e-shopu. |

## Cíle, ne-cíle, anti-cíle

**Cíle**
- `POST /v1/orders` přijme objednávku tak, jak ji e-shop má (čísla, položky s
  cenou vč. DPH, doprava, způsob platby). Splatno doplní DPH, VS, číselnou řadu.
- Odpověď do ~300 ms; PDF, e-mail a webhooky běží na pozadí.
- E-shop dostane podepsaný webhook při každé důležité změně.
- Nastavení napojení (sazby DPH, politika dokladů, URL webhooku) se dělá ve
  Splatnu v UI, ne v kódu → použitelné pro jakoukoli firmu.

**Ne-cíle (teď)**
- Hotové pluginy pro Shoptet / WooCommerce / Shopify (až po ověření na prvním e-shopu).
- OAuth „přihlásit přes Splatno“ — stačí API klíč per napojení.
- Skladové hospodářství, expedice, ceníky.

**Anti-cíle (to by bylo selhání, i kdyby to „fungovalo“)**
- Splatno tiše vystaví daňový doklad na objednávku, která nebyla zaplacena ani
  odeslána, a vznikne pohledávka, která neexistuje.
- Dvojí pohledávka na tytéž peníze (výzva k platbě + faktura obě jako dluh) —
  přesně riziko známé ze zálohových faktur.
- Opakovaný požadavek po timeoutu vytvoří druhou fakturu.
- Rozpor částky e-shop vs. Splatno se „opraví“ potichu. Musí skončit chybou 422
  nebo viditelným varováním.

## Přístupy

1. **Objednávka jako nový objekt ve Splatnu + politika dokladů (doporučuji).**
   Splatno drží objednávku, stav a rozhodnutí „kdy jaký doklad“. E-shop jen
   posílá události (`vytvořena`, `zaplacena kartou`, `odeslána`, `zrušena`).
   + Logika fakturace na jednom místě, každý další e-shop ji dostane zadarmo.
   + Splatno může párovat platbu převodem s objednávkou ještě před fakturou.
   − Nová tabulka, migrace a stavový automat (chráněná cesta, víc testů).

2. **Jen „tenký adaptér“ nad dnešním `POST /invoices`.** Endpoint převede
   objednávku na fakturu hned a nic dalšího nedrží.
   + Rychle hotové (dny).
   − Nevyřeší převod předem bez dvojí pohledávky, storno ani dobírku. Každý
   e-shop si musí politiku řešit sám → není to generické.

3. **Integrace přes třetí stranu (Make/Zapier/n8n).** Splatno nic nového,
   e-shop se napojí přes skládačku.
   − Křehké, pomalé, peníze přes cizí automat. Neodpovídá „full napojení“.

**Volba: přístup 1.** Přístup 2 by šel použít jen pro e-shop placený výhradně
kartou; přístup 3 je v rozporu se zásadou „nic tichého v penězích“.

## Návrh

### Datový model (nová migrace, nic historického se neupravuje)

- `orders` — `organization_id`, `api_key_id` (napojení), `external_id`
  (číslo objednávky v e-shopu, unikátní per firma + napojení), `status`,
  `payment_method` (`card`, `bank_transfer`, `cod`, `cash`, `invoice`),
  `currency`, `total_gross`, `customer` (snapshot), `items` (snapshot),
  `variable_symbol`, `invoice_id` (nullable), `request_hash`, časy.
- `order_events` — append-only historie (přijata, zaplacena, vyfakturována,
  odeslána, zrušena, rozpor).
- `integration_settings` (per API klíč / napojení) — mapování daňových tříd
  na sazby DPH, výchozí sazba dopravy, politika dokladu per způsob platby,
  splatnost, zda posílat e-mail automaticky, webhook URL + tajemství.
- `jobs.type` se rozšíří o `order.issue`, `invoice.pdf`, `webhook.deliver`
  (stávající fronta F4 s dedupe, backoff a dead jobs).

### Stavový automat objednávky a kdy vzniká doklad

```
received ──(card: paid)──────────────► invoiced_paid
received ──(bank_transfer)──► awaiting_payment ──(platba spárována)──► invoiced_paid
received ──(cod / invoice)──► (POST /orders/{id}/fulfill) ──► invoiced ──► … upomínky … ──► paid
kdekoli před fakturou ──(cancel)──► cancelled
po faktuře ──(cancel)──► cancel_requested  (viditelný úkol, žádná automatika)
```

| Způsob platby | Doklad | Kdy |
|---|---|---|
| Karta (brána už potvrdila) | Faktura rovnou jako uhrazená | Hned při přijetí |
| Převod předem | **Výzva k platbě** (není daňový doklad, není pohledávka) s VS a QR; po spárování platby z výpisu **faktura jako uhrazená** | Výzva hned, faktura po platbě |
| Dobírka / na fakturu | Faktura se splatností | Při odeslání zboží (`fulfill`), ne při objednávce |

Výzva k platbě se **nezapočítává do pohledávek ani upomínek**. To řeší riziko
dvojí pohledávky, které je u zálohových faktur zatím otevřené.

### API (rozšíření `/v1`, zpětně kompatibilní)

| Metoda a cesta | Účel |
|---|---|
| `POST /orders` | Přijetí objednávky. Idempotentní podle `external_id`. Vrací `order`, případně `invoice` a `payment_request` (VS, QR, URL PDF). |
| `GET /orders`, `GET /orders/{id}` | Stav objednávky a navázaných dokladů |
| `POST /orders/{id}/paid` | E-shop potvrdí platbu kartou nebo hotově (oprávnění `payments:write`) |
| `POST /orders/{id}/fulfill` | Zboží odesláno → vystav fakturu (dobírka, na fakturu) |
| `POST /orders/{id}/cancel` | Před fakturou zruší; po faktuře založí úkol pro účetní |
| `GET /orders/{id}/payment-qr` | QR platba (SPAYD) pro stránku „děkujeme za objednávku“ |
| `GET /orders/{id}/document` | Odkaz na PDF výzvy / faktury pro e-mail e-shopu |
| `POST/GET/DELETE /webhooks` | Správa příjemců webhooků (nebo jen v UI) |

Nová oprávnění: `orders:read`, `orders:write`, `webhooks:manage`.

### Webhooky

- Události: `order.received`, `order.payment_requested`, `order.paid`,
  `order.invoiced`, `order.cancelled`, `invoice.sent`, `invoice.overdue`,
  `invoice.reminder_sent`, `invoice.paid`, `order.mismatch`.
- Doručuje fronta `jobs` (`webhook.deliver`), podpis
  `Splatno-Signature: t=…,v1=HMAC-SHA256`, opakování s backoffem, po vyčerpání
  `dead` + viditelné ve Splatnu. Polling `GET /events` zůstává jako záloha.
- Tělo nese jen ID a typ + krátký snapshot; pravda je vždy `GET` detailu.

### Rychlost

- `POST /orders` v jedné DB transakci: uloží objednávku, přidělí VS / číslo
  dokladu, zařadí joby. Žádné PDF ani e-mail v požadavku.
- PDF a e-mail generuje worker z fronty; e-shop dostane `invoice.sent` webhook.
- Cíl: p95 < 300 ms pro `POST /orders`, webhook do 10 s od změny.

### Generické pro jiné firmy

- Žádná konfigurace v kódu; vše v `integration_settings` editovatelné v
  Nastavení → API a napojení (průvodce: sazby, politika, webhook, test).
- Referenční TypeScript klient (`@splatno/client`) + příklad pro Next.js e-shop.
- Pluginy pro platformy (Shoptet, WooCommerce) až jako další krok.

### Bezpečnost a peníze (chráněné cesty)

- Částky: Splatno spočítá součet z položek a porovná s `total_gross` z e-shopu;
  rozdíl → 422, nic se nevystaví.
- Platba převodem se spáruje přes existující párování; nejednoznačná shoda →
  ruční potvrzení jako dnes, **ne** automatická faktura.
- Storno po faktuře nikdy automaticky; opravný doklad je samostatné téma.
- Testy píšu před změnou (SQL sady + route testy), golden + `payment-matching-check`
  musí projít beze změny.

## Postup po fázích

0. **Dokončit PR #11**: ověřit, proč padá Vercel preview, srovnat historii migrací
   s produkcí, zmergovat. Teprve na něm stavět dál.
1. **Objednávky + karta**: tabulky, `POST/GET /orders`, `paid`, faktura
   jako uhrazená, idempotence, rozpor částky. *(nejmenší užitečný krok)*
2. **Fronta + PDF/e-mail na pozadí + webhooky**.
3. **Převod předem**: výzva k platbě + QR, napojení na párování výpisů,
   faktura po spárování.
4. **Dobírka / na fakturu + `fulfill` + `cancel`**.
5. **Nastavení napojení v UI**, referenční klient, dokumentace, první
   reálné připojení e-shopu.

Každá fáze = samostatný PR, migrace přes Supabase s přejmenováním souboru na
skutečnou verzi.

## Rozhodnutí

Odpovědi uživatele (16. 11.):

- **Způsoby platby:** e-shop nabízí všechny (karta, převod, dobírka), poměr
  zatím není známý → všechny tři patří do rozsahu.
- **„Generativní schopnosti“** = Splatno pro e-shop **vytvoří fakturu** (a
  doklady kolem ní). Žádné AI funkce v rozsahu.

Volby autora návrhu (lze opravit):

- **Pořadí fází 1 → 3 → 4** (karta, převod, dobírka): karta je nejjednodušší a
  bez rizika dvojí pohledávky, takže ověří celý řetězec nejdřív; převod využívá
  silnou stránku Splatna (párování výpisů); dobírka potřebuje `fulfill`.
- **Výzva k platbě místo zálohové faktury** u převodu předem. Běžná praxe
  českých e-shopů a neplátce i plátce DPH; bez daňové povinnosti při přijetí
  platby je třeba DUZP = den přijetí platby. **Potvrdit s uživatelem / účetní
  před začátkem fáze 3**; fáze 0–2 na tom nezávisí.

- **Fáze 1 bere sazbu DPH od e-shopu** (`vat_rate` u položky, jako dnešní
  `POST /invoices`). Mapování daňových tříd ve Splatnu přijde s nastavením
  napojení ve fázi 5.
- **`external_id` je unikátní per firma**, ne per API klíč: rotace nebo druhý
  klíč pak nemůže stejnou objednávku vyfakturovat podruhé.

Zůstává otevřené:

- **Platforma e-shopu** (vlastní web / Shoptet / WooCommerce …) — ovlivní jen
  fázi 5 (klient/plugin). Do té doby se staví čisté REST API + webhooky.
