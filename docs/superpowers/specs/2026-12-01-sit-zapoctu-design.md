# Síť vzájemných pohledávek a zápočtů — návrh

Datum: 1. 12. 2026. Stav: návrh ke schválení. Implementační plán fáze 1:
[2026-12-01-sit-zapoctu-faze-1.md](../plans/2026-12-01-sit-zapoctu-faze-1.md).

## 1. Proč

Podle průzkumu EOS (European Payment Practices, 06/2026) se v Česku zhruba pětina
B2B faktur platí pozdě a sedm z deseti firem uvádí jako příčinu druhotnou platební
neschopnost: odběratel nezaplatí, protože sám nedostal zaplaceno. Upomínky tenhle
problém neřeší, protože dlužník peníze opravdu nemá.

Splatno vidí vydané faktury svých firem. Když dvě firmy ve Splatnu fakturují
jedna druhé, vidíme dluh v obou směrech. Část dluhů v řetězci se pak dá
**započíst**: zanikne bez toho, aby kdokoli platil.

**Hypotéza:** v hustém shluku firem (klienti jedné účetní kanceláře, jeden
dodavatelský řetězec) lze zápočtem vyrovnat významnou část pohledávek po
splatnosti. Hodnota roste s počtem propojených firem. Proto se náskok nedá
zkopírovat bez sítě, i kdyby konkurent měl stejný kód.

**Hypotéza zatím není ověřená.** Fáze 0 ji měří dřív, než se staví fáze 2 a dál.

## 2. Strany a jejich požadavky

Číslování požadavků (V = věřitel, D = dlužník, U = účetní, F = lidé ve firmě,
K = velká firma) používá plán k mapování úkolů.

### Věřitel: firma, která čeká na peníze (platí nám)

- **V1** Dostane návrh, který jí sníží pohledávky po splatnosti bez placení protistrany.
- **V2** Vztahy se svými odběrateli nesmí nikdy prozradit třetí straně; seznam odběratelů je obchodní tajemství.
- **V3** Zápočet nesmí zkomplikovat účetnictví: musí z něj vzniknout doklad a záznam v historii úhrad faktury.
- **V4** Vidí přesně, o kolik se mu sníží pohledávka a závazek, ještě než potvrdí.

### Dlužník: odběratel našeho zákazníka

- **D1** Zápočet mu sníží dluh, aniž by musel mít peníze.
- **D2** Nesmí se ocitnout na černé listině. Údaje o platebním chování (fáze 5) jsou jen vzájemné a souhrnné a dlužník vidí, co o něm vidí ostatní.
- **D3** Bez registrace má možnost reagovat: nahlásit problém s fakturou nebo navrhnout zápočet (fáze 2).

### Účetní: kancelář nebo účetní ve firmě

- **U1** Zápočet přijde jako hotový doklad (dohoda o zápočtu) s číslem a údaji pro zaúčtování.
- **U2** Účetnictví zůstává v účetním programu; Splatno připravuje podklady.
- **U3** Kancelář jedná jen na základě mandátu klienta a bez souhlasu klientů nepropojí data dvou klientů (fáze 3).

### Lidé uvnitř firmy

- **F1** Zápočet je právní úkon, potvrzuje ho jen administrátor firmy (role `admin`). Dvojí schválení nad limitem přijde ve fázi 4.
- **F2** Kdo potvrzuje, výslovně uznává protistranou vystavenou fakturu jako svůj závazek.
- **F3** Fakturantka (role `accounting`) návrhy vidí a připravuje, ale nepotvrzuje.

### Velká firma v řetězci

- **K1** Síť na ní nesmí stát. Zahušťuje se mezi malými firmami.
- **K2** Pro velkou firmu je hodnotou úspora hotovosti a méně odsouhlasování zůstatků (hromadné zápočty a API ve fázi 6).

## 3. Neměnná pravidla (invarianty)

Platí pro všechny fáze. Každé pravidlo musí mít test v databázi.

- **I1 Soukromí.** Firma vidí jen faktury, kde je sama vystavitelem nebo uvedeným odběratelem (shoda IČO). Kdo s kým obchoduje, se třetí straně nikdy neukáže. Data napříč firmami čtou jen databázové funkce (`security definer`), nikdy aplikační kód přímým dotazem.
- **I2 Jen návrh.** Automatika nic nezaúčtuje. Zápočet se provede, až ho potvrdí administrátor **každé** strany.
- **I3 Nikdo není na tom hůř.** Každé straně se sníží pohledávka i závazek o stejnou částku. Čisté postavení se nemění a databáze to při zaúčtování ověří.
- **I4 Čerstvý stav.** Při posledním potvrzení se v jedné transakci znovu ověří zbývající částky, stav faktur, měna, členství v síti a insolvence. Pokud se cokoli změnilo, návrh zastará a nezaúčtuje se nic.
- **I5 Způsobilé faktury.** Obě firmy jsou v síti a mají platné IČO. Faktury jsou otevřené (`pending` nebo `overdue`), ve stejné měně a nejsou stornované.
- **I6 Insolvence.** Kontrola obou IČO v insolvenčním rejstříku nesmí být starší než 24 hodin a musí vyjít čistě. Když kontrola není dostupná, zápočet nelze potvrdit.
- **I7 Odlišitelnost.** Zápočet je v evidenci úhrad zapsaný se zdrojem `setoff`. Nikdy se nevydává za platbu z banky.
- **I8 Jen oboustranné zrušení.** Zaúčtovaný zápočet nejde jednostranně odpárovat, znovu otevřít ani stornovat fakturu, která ho obsahuje. Zrušení musí potvrdit obě strany.
- **I9 Audit, idempotence, souběh.** Každý krok má záznam v `setoff_events`. Opakované potvrzení nic nezdvojí. Zámky obou firem se berou v pevném pořadí podle `organization_id`.
- **I10 Vystoupení.** Když firma ze sítě vystoupí, otevřené návrhy zaniknou a nové nevzniknou. Zaúčtované zápočty zůstávají.

## 4. Architektura

- **Členství v síti** (`setoff_network_memberships`): firmu do sítě přihlašuje jen administrátor a souhlasí s podmínkami. Bez členství firma neexistuje pro nikoho jiného.
- **Hledání návrhů** (`refresh_setoff_proposals`): databázová funkce páruje otevřené faktury A→B a B→A podle IČO mezi členy sítě. Fáze 1 najde dvojice, fáze 4 kruhy.
- **Návrh** (`setoff_proposals` + `setoff_proposal_items`): každá položka je jedna faktura a částka, která se z ní započte. Součet za každou firmu na straně pohledávek se rovná součtu na straně závazků (I3).
- **Potvrzení** (`setoff_approvals`): jedno za firmu, s uznáním závazku (F2).
- **Zaúčtování**: v každé firmě vznikne v evidenci úhrad řádek se zdrojem `setoff` a potvrzené přiřazení. Faktura se aktualizuje stejně jako u ruční úhrady (`confirm_manual_payment`). Párování výpisů se nemění.
- **Doklad**: PDF dohody o zápočtu s číslem, oběma stranami, fakturami, částkami a časy potvrzení. Stáhnout ho můžou obě strany.
- **Insolvence** (`setoff_insolvency_checks`): aplikace dotáže insolvenční rejstřík a výsledek zapíše. Databáze bez čerstvého čistého výsledku zápočet nepotvrdí.

## 5. Fáze

| Fáze | Obsah | Hotovo, když |
|---|---|---|
| **F0 Brány** | Devět migrací z produkce v repozitáři; právní posouzení (§ 7); ověřený přístup k insolvenčnímu rejstříku; souhrnné měření hustoty sítě nad produkcí (jen počty a součty) | Všechny čtyři body doložené |
| **F1 Dvoustranný zápočet** | Členství, hledání dvojic, návrh, oboustranné potvrzení, zaúčtování, doklad, oznámení, oboustranné zrušení | Pilot dvou skutečných firem zaúčtuje a zruší zápočet a všechny testy invariantů I1–I10 prošly |
| **F2 Stránka faktury pro dlužníka** | Odkaz z e-mailu s fakturou: stav, QR, nahlášení problému (pozastaví upomínky s důvodem), pozvánka do sítě a návrh zápočtu | Dlužník bez účtu nahlásí problém a věřitel ho uvidí |
| **F3 Mandát účetní kanceláře** | Účet kanceláře s přístupem k víc firmám na základě mandátu; přehled pohledávek klientů; každý klient se do sítě přihlašuje sám | Kancelář s pěti klienty vidí jejich návrhy a nemůže propojit klienta bez jeho souhlasu |
| **F4 Kruhy a dvojí schválení** | Hledání kruhů (3+ firem), potvrzení všemi, přepočet na menší kruh po odmítnutí, dvojí schválení nad limitem | Kruh tří firem se zaúčtuje atomicky, nebo vůbec |
| **F5 Platební chování** | Vzájemné, souhrnné údaje se souhlasem; dlužník vidí svůj obraz a může ho doplnit | Právní souhlas a test, že bez sdílení firma nic nevidí |
| **F6 Velké firmy** | Hromadné zápočty, API, export pro odsouhlasení zůstatků | Podle poptávky z pilotu |

Každá fáze od F2 dál dostane vlastní implementační plán. Začne se na ní pracovat až po vyhodnocení metrik předchozí fáze.

## 6. Metriky a kdy přestat

- **Hustota sítě:** podíl otevřených pohledávek (v Kč), jejichž dlužník je členem sítě.
- **Potenciál zápočtu:** objem otevřených pohledávek, které by šly započíst.
- **Přijetí návrhů:** podíl návrhů potvrzených oběma stranami a medián doby do potvrzení.
- **Vyrovnáno zápočtem:** Kč za měsíc.

**Kdy přestat:** pokud po třech měsících pilotu na jednom shluku (cíl alespoň
15 firem) potenciál zápočtu nepřesáhne 2 % objemu pohledávek po splatnosti,
nebo méně než třetina návrhů dostane potvrzení obou stran, fáze 4 a 5 se
nestaví. Prahy jsou výchozí odhad a upraví se podle měření ve fázi 0.

## 7. Otázky pro právníka (brána F0)

1. Smluvní podoba dohody o zápočtu uzavírané potvrzením v aplikaci: forma, podpis, kdo smí jednat za firmu (role `admin` vs. statutární orgán).
2. Zápočet s firmou v insolvenci nebo těsně před ní (omezení insolvenčního zákona a riziko odporovatelnosti).
3. Zpracování údajů o protistraně napříč firmami: podmínky členství a dopad na obchodní tajemství.
4. Údaje o platebním chování (F5): GDPR u fyzických osob podnikajících a ochrana hospodářské soutěže.
5. Daňové a účetní dopady: doklad o zápočtu, DPH (základ daně se nemění), okamžik zániku pohledávky.

## 8. Mimo rozsah

- Platby kartou nebo z banky přes Splatno, financování pohledávek a kryptoměny.
- Jednostranný zápočet (prohlášení jedné strany); Splatno dělá jen dohodu.
- Zápočet mezi různými měnami.
- Přijaté faktury jako samostatná evidence. Závazek firmy A je vždy vydaná faktura firmy B ve Splatnu.
- Povinná e-fakturace pro Slovensko: samostatný program, který může síť zahušťovat.
