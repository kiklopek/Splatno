"use client";
import { createCsv } from "@/lib/csv";
import Link from "next/link";
import { useState, useRef } from "react";
import {
  csv,
  fields,
  kb,
  labels,
  records,
  type Sheet,
  type Kind,
} from "@/lib/pilot/import";
import { simulate, estimate } from "@/lib/pilot/model";
import s from "./pilot.module.css";

const examples = {
  invoices: `Číslo faktury;VS;Částka;Měna;Vystaveno;Splatnost;Odběratel;Stav
FV-101;101;12000;CZK;1.3.2026;15.3.2026;Studio Lípa;open
FV-102;102;4200;CZK;2.3.2026;16.3.2026;Dílna;open
FV-103;103;8500;CZK;2.3.2026;16.3.2026;Ateliér;open
FV-104;104;250;EUR;5.3.2026;19.3.2026;Studio Lípa;open`,
  payments: `ID;VS;Částka;Měna;Datum
P1;101;12000;CZK;12.3.2026
P2;102;2000;CZK;14.3.2026
P3;103;8500;CZK;20.3.2026
P4;;250;EUR;20.3.2026`,
};
const kc = (value: number) =>
  value.toLocaleString("cs-CZ", { maximumFractionDigits: 2 }) + " Kč";
function Upload({
  kind,
  sheet,
  change,
}: {
  kind: Kind;
  sheet?: Sheet;
  change: (data?: Sheet) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const bank = kind === "payments";
  async function read(file?: File) {
    if (!file) return;
    change();
    setBusy(true);
    setError("");
    try {
      if (file.size > 5000000) throw Error("Soubor je větší než 5 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const data =
        bank && /\.gpc$/i.test(file.name)
          ? kb(bytes)
          : csv(new TextDecoder("utf-8", { fatal: true }).decode(bytes), kind);
      if (!data.blocked) {
        const stored = sessionStorage.getItem("pilot-" + kind);
        if (stored) {
          const preset = JSON.parse(stored);
          if (preset.headers === JSON.stringify(data.headers))
            data.map = preset.map;
        }
      }
      change(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Soubor nelze otevřít.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2>{bank ? "2. Příchozí platby" : "1. Vydané faktury"}</h2>
      <p>
        {bank
          ? "CSV s příjmy nebo KB GPC (KM, CZK)"
          : "CSV s původními částkami a splatností"}
      </p>
      <input
        disabled={busy}
        type="file"
        aria-label={bank ? "Výpis" : "Faktury"}
        accept={bank ? ".csv,.gpc" : ".csv"}
        onChange={(e) => {
          void read(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <a
        download={kind + ".csv"}
        href={
          "data:text/csv;charset=utf-8," +
          encodeURIComponent("\uFEFF" + examples[kind])
        }
      >
        Stáhnout vzor CSV
      </a>
      {error && <p role="alert">{error}</p>}
      <p role="status">
        {busy
          ? "Načítám…"
          : sheet
            ? sheet.rows.length +
              " řádků" +
              (sheet.ignored ? " · přeskočeno " + sheet.ignored : "")
            : ""}
      </p>
      {sheet && !sheet.blocked && (
        <details
          open={fields(kind).some(
            (k) => k !== "status" && sheet.map[k] === undefined,
          )}
        >
          <summary>Přiřazení sloupců</summary>
          {fields(kind).map((k) => (
            <label key={k}>
              {labels[k]}
              {k === "status" ? " (volitelné)" : ""}
              <select
                value={sheet.map[k] ?? ""}
                onChange={(e) =>
                  change({
                    ...sheet,
                    map: {
                      ...sheet.map,
                      [k]:
                        e.target.value === ""
                          ? undefined
                          : Number(e.target.value),
                    },
                  })
                }
              >
                <option value="">Vyberte sloupec</option>
                {sheet.headers.map((h, i) => (
                  <option key={h} value={i}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button
            onClick={() => {
              try {
                sessionStorage.setItem(
                  "pilot-" + kind,
                  JSON.stringify({
                    headers: JSON.stringify(sheet.headers),
                    map: sheet.map,
                  }),
                );
                setError("Šablona uložená pro tuto kartu.");
              } catch {
                setError("Prohlížeč nepovolil uložení šablony.");
              }
            }}
          >
            Zapamatovat sloupce v této kartě
          </button>
        </details>
      )}
    </section>
  );
}

function Results({
  result,
  demo,
}: {
  demo: boolean;
  result: ReturnType<typeof simulate>;
}) {
  const [selection, setSelection] = useState<string[]>([]);
  const [openLimit, setOpenLimit] = useState(20);
  function download() {
    const data = createCsv([
      [
        "Číslo faktury",
        "Odběratel",
        "E-mail",
        "Částka s DPH",
        "Sazba DPH",
        "Měna",
        "Vystavení",
        "Splatnost",
        "Variabilní symbol",
      ],
      ...result.open
        .filter((b) => selection.includes(b.id))
        .map((b) => [
          b.id,
          b.customer,
          b.email,
          b.amount,
          b.vat,
          b.currency,
          b.date,
          b.due,
          b.originalVs,
        ]),
    ]);
    const url = URL.createObjectURL(
      new Blob([data], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "splatno-ke-kontrole.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const [limit, setLimit] = useState(10);
  const [minutes, setMinutes] = useState(3);
  const [rate, setRate] = useState(450);
  const [cost, setCost] = useState(0);
  const [budget, setBudget] = useState(1500);
  const [approved, setApproved] = useState(false);
  const [only, setOnly] = useState(false);
  const visible = result.items.filter((x) => !only || !x.safe);
  return (
    <>
      <section>
        <h2>Dnes k prověření · {result.items.length - result.count} plateb</h2>
        <p>
          {result.count} přesných shod ·{" "}
          {result.items.filter((x) => x.late).length} po splatnosti ·{" "}
          {result.open.length} faktur bez potvrzené shody
        </p>
        <label>
          <input
            type="checkbox"
            checked={only}
            onChange={() => setOnly(!only)}
          />{" "}
          Pouze nejasné platby
        </label>
        {visible
          .slice(0, limit)
          .map(({ payment, bill, safe, reason, late }) => (
            <div key={payment.id} className={s.line}>
              <div>
                <strong>
                  {payment.id} · {payment.amount.toLocaleString("cs-CZ")}{" "}
                  {payment.currency}
                </strong>
                <br />
                {payment.date} · VS {payment.vs || "chybí"}
              </div>
              <div>
                <strong>
                  {bill ? bill.id + " · " + bill.customer : "Dohledat fakturu"}
                </strong>
                <br />
                {reason}
              </div>
              <b data-safe={safe}>
                {safe
                  ? late
                    ? "Shoda po splatnosti"
                    : "Přesná shoda"
                  : "Prověřit"}
              </b>
            </div>
          ))}
        {visible.length > limit && (
          <button onClick={() => setLimit(limit + 25)}>Další platby</button>
        )}
        <details>
          <summary>Faktury bez potvrzené shody ({result.open.length})</summary>
          <p>
            Před jakoukoli upomínkou ověřte aktuální výpis a stav v účetnictví.
          </p>
          {result.open.slice(0, openLimit).map((b) => (
            <label key={b.id}>
              {!demo && (
                <input
                  type="checkbox"
                  checked={selection.includes(b.id)}
                  onChange={(e) =>
                    setSelection(
                      e.target.checked
                        ? [...selection, b.id]
                        : selection.filter((x) => x !== b.id),
                    )
                  }
                />
              )}{" "}
              {b.id} · {b.customer} · splatnost {b.due}
            </label>
          ))}
          {openLimit < result.open.length && (
            <button onClick={() => setOpenLimit(openLimit + 20)}>
              Další faktury
            </button>
          )}
          {!demo && selection.length > 0 && (
            <div>
              <p>
                Vyberte jen ověřené, dosud neuhrazené faktury. Před importem
                zkontrolujte e-mail a sazbu DPH v souboru. Prázdná sazba se při
                importu bere jako 0 %.
              </p>
              <button onClick={download}>
                Stáhnout výběr ({selection.length})
              </button>{" "}
              <Link prefetch={false} href="/invoices/import">
                Otevřít samostatný import CSV →
              </Link>
            </div>
          )}
        </details>
        <label>
          <input
            type="checkbox"
            checked={approved}
            onChange={() => setApproved(!approved)}
          />{" "}
          V simulaci schválit automatické uzavření přesných shod
        </label>
        <p role="status">
          {approved
            ? "Model automatizace je aktivní pouze v tomto náhledu."
            : "Režim návrhů. Všechny položky čekají na kontrolu."}
        </p>
      </section>
      <section>
        <h2>Vyplatilo by se vám Splatno?</h2>
        <p>
          Model za firmu a kalendářní měsíc bez DPH. 490 Kč zahrnuje 50
          uzavření, dalších 200 stojí 4 Kč za kus, dalších 750 po 2 Kč a nad 1
          000 po 1 Kč. Každý započatý měsíc počítáme celý.
        </p>
        <div className={s.grid}>
          {(
            [
              ["Minuty ušetřené na shodu", minutes, setMinutes],
              ["Hodnota hodiny (Kč)", rate, setRate],
              ["Další měsíční náklady (Kč)", cost, setCost],
              ["Měsíční rozpočet (Kč)", budget, setBudget],
            ] as const
          ).map(([name, value, set]) => (
            <label key={name}>
              {name}
              <input
                type="number"
                min={0}
                value={value}
                onChange={(e) =>
                  set(Math.max(0, Math.min(10000000, Number(e.target.value))))
                }
              />
            </label>
          ))}
        </div>
        {result.months.map((m) => {
          const cap =
            budget < 490
              ? 0
              : Math.min(
                  m.count,
                  50 +
                    Math.floor(Math.min(800, budget - 490) / 4) +
                    Math.floor(Math.min(1500, Math.max(0, budget - 1290)) / 2) +
                    Math.floor(Math.max(0, budget - 2790)),
                );
          const count = approved ? cap : m.count;
          const price = estimate(count, m.issued).price;
          const savings = (count * minutes * rate) / 60 - cost - price;
          return (
            <div key={m.month} className={s.line}>
              <div>
                <strong>{m.month}</strong>
                <br />
                {m.issued} vydaných · {count}{" "}
                {approved ? "uzavření" : "možných shod"}
              </div>
              <div>
                <strong>Model {kc(price)}</strong>
                <br />
                Paušál {m.plan} · {kc(m.flat)}
                <br />
                {budget < 490
                  ? "Rozpočet nestačí na základ."
                  : price >= budget || cap < m.count
                    ? "Limit rozpočtu · ručně " + (m.count - cap)
                    : price >= budget * 0.8
                      ? "Využito alespoň 80 % rozpočtu."
                      : ""}
              </div>
              <div>
                Čistý přínos modelu
                <br />
                <strong>{kc(savings)}</strong>
              </div>
            </div>
          );
        })}
        <p>
          Odhad vychází z hodnoty času po odečtení ceny a nákladů. Částka
          faktury není úspora. Neúplný export může výsledek zkreslit. Nic
          neúčtujeme.
        </p>
      </section>
    </>
  );
}
export function Pilot() {
  const [sheets, setSheets] = useState<Partial<Record<Kind, Sheet>>>({});
  const [result, setResult] = useState<ReturnType<typeof simulate>>();
  const [error, setError] = useState("");
  const [demo, setDemo] = useState(false);
  const generation = useRef(0);
  const [version, setVersion] = useState(0);
  function reset() {
    generation.current++;
    setVersion(generation.current);
    setResult(undefined);
    setError("");
    setSheets({});
    setDemo(false);
    try {
      for (const key of ["invoices", "payments"])
        sessionStorage.removeItem("pilot-" + key);
    } catch {}
  }
  function run(sample = false) {
    try {
      const input = sample
        ? {
            invoices: csv(examples.invoices, "invoices"),
            payments: csv(examples.payments, "payments"),
          }
        : sheets;
      if (!input.invoices || !input.payments)
        throw Error("Vyberte oba soubory.");
      const data = simulate(records(input.invoices), records(input.payments));
      setResult(data);
      setDemo(sample);
      setError("");
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Zkontrolujte data.");
    }
  }

  return (
    <main className={s.page}>
      <nav>
        <Link prefetch={false} href="/">
          splatno
        </Link>
        <button onClick={reset}>Vymazat data a začít znovu</button>
      </nav>
      <small>{demo ? "Ukázková data" : "Simulace"} · bez zápisu</small>
      <h1>
        {result ? "Jak dopadlo párování?" : "Kolik práce vám ušetří párování?"}
      </h1>
      <p>
        Data zůstanou v této kartě. Neodesíláme upomínky ani neměníme
        účetnictví. Obnovením stránky se vstupní data smažou.
      </p>
      {result ? (
        <Results result={result} demo={demo} />
      ) : (
        <>
          <div className={s.actions}>
            <button onClick={() => run(true)}>Zkusit ukázková data</button>
            <Link prefetch={false} href="/invoices/create">
              Vystavit fakturu v aplikaci →
            </Link>
          </div>
          <p>
            Porovnejte až 90 dní jedné firmy. CSV v UTF-8, max. 5 MB a 10 000
            řádků na soubor. Použijte původně otevřené faktury bez předchozích
            úhrad. Ze stavů přijímáme pro automatiku jen prázdný stav, open,
            otevřená nebo neuhrazená.
          </p>
          <div className={s.grid}>
            {(["invoices", "payments"] as const).map((kind) => (
              <Upload
                key={kind + version}
                kind={kind}
                sheet={sheets[kind]}
                change={(sheet) => {
                  if (generation.current === version) {
                    setSheets((old) => ({ ...old, [kind]: sheet }));
                    setError("");
                  }
                }}
              />
            ))}
          </div>
          {error && <p role="alert">{error}</p>}
          <button className={s.primary} onClick={() => run()}>
            Porovnat soubory →
          </button>
        </>
      )}
    </main>
  );
}
