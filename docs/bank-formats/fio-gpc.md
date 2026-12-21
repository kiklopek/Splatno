# Fio banka (2010): GPC výpis

Zdroj: Fio banka, *API Bankovnictví*, verze 16. 10. 2025, kap. 5.3.1.3 GPC
(https://www.fio.cz/docs/cz/API_Bankovnictvi.pdf). Stav v aplikaci:
**neověřeno reálným exportem.** Profil v `src/lib/bank-formats/registry.ts`
má `verified: false`, takže čísla protiúčtů se nepoužijí k automatickému
párování a výpis jde do ruční kontroly. Na `verified: true` ho přepni až po
kontrole proti anonymizovanému reálnému exportu z Fio.

## Rozdíly proti KB (docs/bank-formats/kb-gpc-km.md)

| | KB (klientský formát KM) | Fio |
|---|---|---|
| Čísla účtů | permutovaná (vnitřní formát) | prostá, „předčíslí + číslo účtu“ |
| Pozice 115–128 hlavičky | značky KB (IBAN prefix, kanál `MB`) | 14 mezer |
| Pozice 119–122 položky | kód banky | kód měny, `0203` = Kč |
| Kód banky protiúčtu | pozice 74–77 (pole KS) | pozice 74–77 (pole KS, tvar `00BBBBKSYM`) |
| Znaková sada | Windows-1250 | Windows-1250 |

Parser rozpozná KB podle značek v hlavičce. Fio je nemá, a proto se čte
v prostém tvaru (`edition`).

## Hlavička „074“ (128 znaků + CR LF)

| Pozice | Obsah |
|---|---|
| 1–3 | `074` |
| 4–19 | číslo účtu, 16 číslic s vodícími nulami |
| 20–39 | zkrácený název účtu, 20 znaků |
| 40–45 | datum starého zůstatku `DDMMRR` |
| 46–59, 60 | starý zůstatek v haléřích, znaménko |
| 61–74, 75 | nový zůstatek v haléřích, znaménko |
| 76–89, 90 | obraty debet, znaménko |
| 91–104, 105 | obraty kredit, znaménko |
| 106–108 | pořadové číslo výpisu |
| 109–114 | datum účtování `DDMMRR` |
| 115–128 | 14 mezer |

## Položka „075“ (128 znaků + CR LF)

| Pozice | Obsah |
|---|---|
| 1–3 | `075` |
| 4–19 | číslo vlastního účtu |
| 20–35 | číslo protiúčtu (předčíslí + číslo účtu) |
| 36–48 | číslo dokladu |
| 49–60 | částka v haléřích |
| 61 | kód účtování: 1 debet, 2 kredit, 4 storno debetu, 5 storno kreditu |
| 62–71 | variabilní symbol |
| 72–81 | `00BBBBKSYM`: BBBB kód banky protiúčtu, KSYM konstantní symbol |
| 82–91 | specifický symbol |
| 92–97 | valuta (`000000` pro platbu v ČR) |
| 98–117 | zkrácený název klienta |
| 118 | `0` |
| 119–122 | kód měny, `0203` = Kč |
| 123–128 | datum splatnosti `DDMMRR` |

## Ochrana proti chybné měně

Specifikace popisuje jen výpis v Kč. Když položka Fio nese na 119–122 jiný
kód než `0203`, parser ji nezaúčtuje jako koruny. Označí ji jako chybu
s výzvou nahrát výpis jako CSV nebo CAMT (`src/lib/gpc-core.ts`,
`GPC_CZK_CURRENCY_FIELD_BANKS`). Testy: `src/lib/bank-formats/fio-gpc.test.ts`.

## Poznámka ke zdroji

Ukázková čísla účtů v dokumentaci Fio (např. `2400222222`) neprojdou
váženou mod-11 kontrolou. Jsou ilustrační, proto testy používají vlastní
syntetická čísla, která kontrolou projdou.
