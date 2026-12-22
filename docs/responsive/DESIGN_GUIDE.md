# Splatno: návod na design a responzivitu

Verze 2.0, 22. 12. 2026. **Jediný závazný zdroj** pro vzhled a rozložení aplikace. Nahrazuje `TRANSITION_RULES.md`, `handoff/01` a `handoff/02`. Podrobný soupis otevíracích prvků zůstává v `handoff/05` a `handoff/06`, ikony v `../ui-control-icons.md`.

Tři věty, které platí vždy:

1. **Jednoduchost má přednost.** Než prvek přizpůsobíš, zkus ho odebrat, sloučit nebo sbalit.
2. **Všechny velikosti se řeší najednou.** Úprava je hotová, až projde všech osm oken z kapitoly 1.
3. **Nic nepřeteče a žádná částka se nezkrátí.**

---

## 1. Hlavní velikosti

| Velikost | Šířka okna | Testovací okna | Navigace | Rozložení |
|---|---|---|---|---|
| **Mobil** | 320–767 | 320×740, 390×844 | lišta a vysouvací menu | jeden sloupec, tabulka jako karty |
| **Tablet** | 768–1023 | 768×1024, 820×1180 | lišta a vysouvací menu | jeden až dva sloupce, kompaktní tabulka |
| **Malý desktop** | 1024–1279 | 1024×768, 1180×820 | rail 84 px, od 1100 px panel 220 px | dva sloupce, filtry v jedné řadě |
| **Desktop** | 1280–1599 | 1470×830 | panel 244 px | plné rozložení |
| **Velký displej** | 1600 a víc | 1920×1080, 2560×1440 | panel 280 px, od 2200 px 320 px | víc sloupců a řádků, text roste do maxima |

Povinná sada pro kontrolu má osm oken: 320, 390, 768, 1024, 1180, 1470, 1920 a 2560. Okno 820×1180 a nízké okno 1366×768 se zkouší při změně navigace nebo výšky stránky.

### Hranice v CSS

- Šířka: `768`, `1024`, `1100`, `1280`, `1600`, `2200`. Dvojice pro `max-width` je o 1 px menší (`767px`, `1023px`…).
- Výška: `740` a `900`. Jen tam, kde se stránka musí vejít do nízkého okna.
- Jiná hodnota v `@media` nepatří do nového kódu. Hlídá to `pnpm lint:responsive`; starší výjimky smí jen ubývat.

### Kdo rozhoduje

| Co se mění | Podle čeho |
|---|---|
| Navigace, okraj stránky, tokeny mezer | šířka okna, `@media` |
| Tabulka, karta, filtry, řada tlačítek, formulář | šířka vlastního kontejneru, `@container` |
| Počet řádků, výška panelu | výška okna |

Proč kontejner: stejná tabulka má při okně 1100 px jinou šířku se sbaleným a s rozbaleným menu. Šířka okna to nepozná.

```css
.records { container: records / inline-size; }
@container records (max-width: 720px) { /* karty místo řádků */ }
```

---

## 2. Míry

Hodnoty jsou v `src/app/styles/tokens.css`. V komponentách se používá token, ne číslo.

### Mezery

| Token | Hodnota | Typické použití |
|---|---|---|
| `--space-1` | 4 px | popisek a hodnota pod ním |
| `--space-2` | 8 px | ikona a text, tlačítka v řadě |
| `--space-3` | 12 px | řádky v kartě, pole na mobilu |
| `--space-4` | 16 px | karty vedle sebe, pole ve formuláři |
| `--space-5` | 20 px | vnitřek karty na desktopu |
| `--space-6` | 24 px | oddíly stránky |
| `--space-7` | 32 px | hlavička a obsah na velkém displeji |

Mezery, které se mění s velikostí okna, mají vlastní jméno:

| Token | Mobil | Tablet | Malý desktop | Desktop | Velký |
|---|---|---|---|---|---|
| `--page-gutter` okraj stránky | 12 | 20 | 24 | 32 | 40 |
| `--stack` mezi kartami | 12 | 16 | 16 | 16 | 24 |
| `--card-pad` uvnitř karty | 16 | 16 | 20 | 20 | 24 |
| `--head-gap` hlavička a obsah | 16 | 20 | 24 | 24 | 32 |
| `--field-gap` pole ve formuláři | 12 | 16 | 16 | 16 | 20 |

Pravidla:

- Mezeru mezi sourozenci tvoří `gap` rodiče. Komponenta nemá vlastní vnější okraj.
- Mezi kartami vždy `var(--stack)` (12 mobil, 16 desktop, 24 velký displej), ne vlastní číslo.
- Nejmenší mezera je 8 px: nadpis a popis, popisek a pole, tlačítka, štítky a filtry vedle sebe. 4 px smí mít jen přepínač ve společné liště a drobný řádek pod jménem v tabulce.
- Mezera uvnitř skupiny je menší než mezera mezi skupinami. Popisek patří blíž ke svému poli než k předchozímu.
- Sousední karty mají stejný vnitřní okraj a stejnou horní hranu.
- Levá hrana hlavičky, karet a tabulky je jedna svislá linie. Užší obsah, například formulář nastavení, se zarovnává vlevo, ne na střed.

### Zaoblení a okraje

`--radius-card` 16 px, `--radius-control` 10 px (pole, tlačítko, vnitřní panel), `--radius-tag` 6 px, kruh 50 %. Karta má okraj 1 px `--line` a nemá stín. Stín mají jen vrstvy nad stránkou.

Vnořený prvek má menší zaoblení než jeho rodič.

### Písmo

| Token | Velikost | Použití |
|---|---|---|
| `--text-xs` | 12 | vedlejší údaj, záhlaví tabulky, štítek |
| `--text-sm` | 13 | buňka tabulky, popisek pole, tlačítko |
| `--text-md` | 14 | běžný text, částka, číslo faktury |
| `--text-lg` | 16 | nadpis malé karty, pole na mobilu |
| `--text-xl` | 20 | nadpis karty |
| `--text-2xl` | 24 | souhrnná částka |
| `--text-title` | 28 mobil a tablet, 32 od 1024 px, na velkém displeji plynule do 36 | nadpis stránky |

- **Minimum je 12 px.** Jediná výjimka je popisek v úzké navigaci, 11 px.
- Pole na mobilu a tabletu má 16 px. Menší písmo způsobí, že iPhone při psaní přiblíží stránku.
- Čísla mají `font-variant-numeric: tabular-nums`.
- Na velkém displeji text roste po krocích do maxima role. Celá stránka se nezvětšuje lupou.

### Ovládací prvky

- Výška pole a tlačítka je `--control` 44 px, na velkém displeji 48 px. Prvky v jedné řadě mají stejnou výšku.
- Dotyková plocha je vždy aspoň 44×44 px. Když je kresba menší, zvětší se neviditelná plocha, ne ikona.
- Ikona má 18–20 px a svisle sedí na středu prvního řádku textu.

### Barvy

Barvy se berou jen z tokenů: text `--ink` a `--muted`, plochy `--paper` a `--canvas`, akce `--green`, stavy `--red`, `--amber`, `--blue` s měkkou variantou `-soft`. Stav nikdy nevyjadřuje jen barva, vždy má i text.

---

## 3. Nic nepřetéká

| Obsah | Co udělat, když se nevejde |
|---|---|
| Jméno, e-mail, popis | jeden řádek se třemi tečkami, celý text v `title` |
| Nadpis stránky a karty | zalomit |
| **Částka, číslo faktury, VS, datum, číslo účtu** | **celé na další řádek, nikdy tři tečky** |
| Štítek stavu | nezalamuje se, přesune se celý |
| Řada tlačítek | kapitola 4 |
| Tabulka | méně sloupců, pak karty |
| Dlouhý seznam v dialogu | posun uvnitř, akce zůstanou vidět |

Technicky:

- Sloupce gridu píš jako `minmax(0, 1fr)`. Samotné `1fr` se roztáhne podle nejdelšího slova.
- Potomek flexu, ve kterém je text, potřebuje `min-width: 0`.
- Pevná šířka patří vždy s pojistkou: `width: min(100%, 320px)`.
- `overflow-x: hidden` na stránce není oprava, jen schová chybu. Vodorovný posun smí mít pouze náhled dokumentu.
- Výšku okna měř jako `100dvh`. Lišta prohlížeče na telefonu ji mění.
- Pevně umístěné prvky počítají s `env(safe-area-inset-*)`.

---

## 4. Tlačítka a přechod na ikony

Řada tlačítek se zmenšuje ve třech krocích. Rozhoduje šířka řady, ne okna.

1. **Plný text:** „Importovat fakturu“.
2. **Krátký text:** „Importovat“.
3. **Ikona** 44×44 px s nápovědou a `aria-label` v plném znění.

Dělá to komponenta `ActionButton` v kontejneru s třídou `.actions-row`. Nevytváří se dvě tlačítka pro mobil a desktop.

| Smí být jen ikona | Text zůstává vždy |
|---|---|
| hledání, filtr, import, export, stažení PDF, tisk, úprava, zavření, oznámení, další akce | Vystavit, Odeslat, Potvrdit úhradu, Stornovat, Smazat, Uložit, Zrušit, Přihlásit |

Důvod pravého sloupce: chyba v těchto akcích stojí peníze nebo odešle zprávu zákazníkovi. Uživatel musí číst, co dělá.

- Na obrazovce je **jedna** plná zelená akce. Druhá má okraj, ostatní jsou v nabídce `⋯`.
- V dialogu stojí hlavní akce vpravo, na mobilu jsou tlačítka pod sebou přes celou šířku a hlavní je nahoře.
- Během odesílání se tlačítko uzamkne a řekne, co probíhá. Šířka se nezmění.
- Nevratná akce potřebuje potvrzení s rozsahem: komu, kolik, co se odešle.

---

## 5. Navigace

### Do 1023 px: vysouvací menu

Lišta 64 px obsahuje logo, hledání, oznámení a tlačítko menu. Otevřené menu:

- uzamkne posun pozadí a drží fokus uvnitř,
- zavře se křížkem, klávesou Escape, klepnutím mimo i přechodem na jinou stránku,
- vrátí fokus na tlačítko, které ho otevřelo,
- má položky vysoké aspoň 48 px a dole účet.

### 1024–1099 px: rail

Sloupec 84 px s ikonou a popiskem. Logo je jen značka, účet jen avatar. Podstránky aktivního oddílu zůstávají dostupné.

### Od 1100 px: panel, který jde sbalit

- Výchozí je plný panel.
- Tlačítko „Sbalit menu“ ho změní na stejný rail 84 px. Volba platí pro daný prohlížeč a načte se před vykreslením, takže stránka neposkočí.
- Oba stavy používají **jednu** sadu pravidel přes `data-nav="rail"`.
- Obsah uvolněné místo využije. Tabulky reagují na svůj kontejner.

V menu jsou místa, ne akce. Import a „Nová faktura“ (vystavit, nebo zapsat existující) jsou v horní liště, na mobilu na Nástěnce a v seznamu faktur. Komponenta `InvoiceActions`.

Rozbalený je vždy jen aktivní oddíl. Menu se samo neposouvá, když se vejde do okna.

---

## 6. Typy stránek

Každá stránka patří k jednomu typu. Nový typ se nezakládá kvůli jedné obrazovce.

### Společná hlavička

Text pod nadpisem jen tehdy, když říká něco, co nadpis, popisek ani tlačítko neříká. Zůstávají věty, které brání chybě v penězích, datech nebo odeslání (co se odešle, co nejde vrátit, limit souboru). Stejné sdělení se na stránce neopakuje.

Komponenta `PageHeader`: případný odkaz zpět, nadpis, nejvýš jedna věta, vpravo nejvýš dvě akce. Na mobilu jdou akce pod nadpis. Věta, která jen opakuje nadpis, se vynechá.

### Přehled: Nástěnka, Denní kontrola

| Mobil | Tablet | Malý desktop | Desktop | Velký |
|---|---|---|---|---|
| vše pod sebou | hodnoty 2×2 | hodnoty 4 v řadě, pak 2 sloupce | totéž | větší hodnoty, panely vyplní výšku |

Nahoře jsou čtyři hodnoty v jednom řádku, pod nimi vlevo to, co má uživatel udělat. Graf je až poslední.

Nástěnka se od 1024 px vejde na jednu obrazovku bez posouvání (1024×768, 1366×768, 1470×830, 1920×1080):

- Vlevo „Co dnes vyřešit“, vpravo nahoře „Výhled na 30 dní“, vpravo dole „Faktury v čase“. Na mobilu jdou pod sebe v pořadí úkoly, graf, výhled a úkoly ukážou nejvýš čtyři řádky.
- Firma bez finančního přehledu má místo výhledu nejbližší upomínky a od 1024 px pod úkoly poslední faktury.
- Úkol je jeden řádek: ikona, co udělat, důvod, částka. Stejné úkoly se slučují do jednoho řádku s počtem. Podrobnosti patří na cílovou stránku.
- Volné místo pod krátkým seznamem úkolů vyplní „Nejbližší příjmy a platby“: nejvýš tři řádky, dohromady s úkoly šest. Na mobilu se vynechají.
- Období mění jen graf. Hodnoty a úkoly platí vždy pro všechny faktury, aby kratší období neskrylo dluh.
- Když chybí data, karta to řekne a odkáže na nápravu. Nikdy neukáže odhad ani nulu.

Vzor: `dashboard/overview-cards.tsx` a `overview.module.css`.

### Seznam: Faktury, Přijaté faktury, Zákazníci, Platby, Archivy, Oznámení

| Mobil | Tablet | Malý desktop | Desktop | Velký |
|---|---|---|---|---|
| karty, filtry pod tlačítkem | kompaktní tabulka | jedna řada filtrů, další pod tlačítkem | plná tabulka | další sloupce, případně panel detailu |

- Karta má vlevo nahoře jméno nebo číslo, vpravo nahoře částku, dole stav a jednu akci.
- Sloupec má v záhlaví i ve všech řádcích stejnou hranu. Text vlevo, částky a data vpravo.
- Filtr pod tlačítkem ukazuje počet použitých filtrů a jde jedním klepnutím zrušit.

### Formulář: Vystavení faktury, Ruční zadání, Závazek, Opakování

| Mobil | Tablet | Malý desktop | Desktop | Velký |
|---|---|---|---|---|
| jeden sloupec, náhled na konci | dva sloupce polí | formulář a náhled vedle sebe | totéž | tři sloupce polí |

- Popisek je nad polem. Chyba je pod polem a říká, jak ji opravit.
- Krátké údaje (datum, měna) smí být vedle sebe i na mobilu, pokud má každé aspoň 140 px.
- Nepovinné a zřídka používané údaje jsou ve sbalené části.
- Hlavní akce je na konci formuláře. Na mobilu smí být přilepená dole, ale nezakrývá poslední pole.

### Detail: Faktura, Historie zákazníka

| Mobil | Tablet | Malý desktop | Desktop | Velký |
|---|---|---|---|---|
| souhrn, pak záložky nebo oddíly | jeden sloupec | hlavní sloupec a boční 320 px | totéž | širší boční sloupec |

Nejdřív částka a stav, potom další krok, nakonec historie.

### Nastavení: Nastavení, Upomínky, Předplatné

Záložky nahoře, na mobilu seznam oddílů. Obsah má šířku nejvýš 960 px, aby se řádky dobře četly.

---

## 7. Stavy

Každá stránka řeší všechny:

| Stav | Vzhled |
|---|---|
| Načítání | obrys budoucího obsahu ve stejné velikosti, nic neposkočí |
| Prázdno | jedna věta a jedna akce, která prázdno vyřeší |
| Prázdno po filtru | „Nic neodpovídá filtru“ a tlačítko Zrušit filtry |
| Chyba | co se nepovedlo, co zkusit, tlačítko Zkusit znovu; vyplněné údaje zůstanou |
| Neověřený údaj | řekne se, že není ověřený; nikdy se neukáže nula |
| Jen pro čtení | akce chybí, důvod je napsaný jednou nahoře |

---

## 8. Dialogy a nabídky

- Od kraje okna 12 px na mobilu, 24 px na desktopu.
- Potvrzení má šířku 400–480 px, formulář 560–720 px. Na mobilu zabere celou dostupnou šířku.
- Dlouhý obsah se posouvá uvnitř. Nadpis a akce zůstávají na místě.
- Nabídka se u dolního okraje otevře nahoru, u pravého se posune dovnitř.
- Escape zavře jen nejvrchnější vrstvu. Fokus se vrátí tam, odkud se otevřela.

---

## 9. Pohyb a přístupnost

- Přechod trvá 120–200 ms a mění jen `opacity` nebo `transform`. Při `prefers-reduced-motion` se vypne.
- Delší pohyb, nejvýš asi 1 s, má jen potvrzení po dokončené akci: vystavení faktury, zaúčtování výpisu, úhrada, spárování platby, uložení importu. Fajfka je `SuccessMark`, hlavní ukládací tlačítko `SaveButton`.
- Fajfka se ukáže až po odpovědi serveru a jen u celého výsledku. Částečná úhrada, nedokončený import, chyba, mazání ani storno ji nemají. Částky se nenačítají od nuly.
- Základní styl prvku je konečný stav, animace jen říká, odkud přichází. Další krok na ni nikdy nečeká.
- Každý prvek jde ovládat klávesnicí a má viditelný obrys fokusu.
- Kontrast běžného textu je aspoň 4,5 : 1.
- Při zoomu 200 % se stránka chová jako menší okno, nic se neztratí.
- Význam nesmí být dostupný jen po najetí myší.

---

## 10. Než řekneš hotovo

- [ ] osm oken: 320, 390, 768, 1024, 1180, 1470, 1920, 2560
- [ ] sbalené i rozbalené menu od 1100 px
- [ ] dlouhý název firmy, částka v milionech, tři řádky i sto řádků
- [ ] prázdno, chyba, načítání, jen pro čtení
- [ ] klávesnice, dotyk, zoom 200 %
- [ ] jedna hlavní akce, žádná zbytečná věta
- [ ] `node scripts/responsive-mockups/layout-check.mjs` bez nových nálezů
- [ ] `pnpm lint:responsive`, typy a testy
- [ ] tisk faktury a reportu beze změny

---

## 11. Co se nesmí rozbít

- Tisk A4 má vlastní pravidla v `@media print`. Pravidla rozložení proto patří do `@media screen`.
- Ukládání, párování a zaúčtování plateb se kvůli vzhledu nemění.
- Pozadí aplikace, logo a Esko zůstávají. Plochá barva místo pozadí je chyba.
- Seznam faktur nechává výchozích 25 řádků na stránku.

---

## Jak se návod hlídá

| Příkaz | Co ověří |
|---|---|
| `node scripts/responsive-mockups/layout-check.mjs` | všechny stránky v osmi oknech: přetečení, uříznuté částky a texty, malé písmo, dotyk, mezery, zaoblení, levou hranu. Horší výsledek než uložený skončí chybou. |
| `… --scenario=stress`, `empty`, `viewer` | dlouhé texty a velké částky, prázdný stav, role pouze pro čtení |
| `… --nav=rail` | ručně sbalené menu |
| `corepack pnpm lint:responsive` | nové hranice `@media` a hodnoty mezer, zaoblení a písma mimo řadu |
| `node scripts/responsive-mockups/preview.mjs` | celá aplikace na `http://localhost:4310/dashboard` s ukázkovými daty, bez přihlášení a databáze; zápisy odmítne |
| `node scripts/responsive-mockups/shot.mjs out.png /trasa 390,1470` | snímek jedné stránky |

Po záměrném zlepšení ulož nový stav přepínačem `--update`. Přepínač zapíše cokoli, proto nejdřív porovnej čísla se starým stavem. Cestu k prohlížeči lze zadat v proměnné `PLAYWRIGHT_CHROMIUM`.
