"use client";
import { useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { confirmAction } from "@/lib/confirm-action";
import {
  forecast,
  type FinanceSnapshot,
  type Scenario,
  type CashItem,
} from "@/lib/pilot/forecast";
import s from "./finance-panel.module.css";

const billHref = (id: string) => ({
  pathname: "/invoices/received",
  query: { bill: id },
});
const date = (day: string) =>
  new Date(day + "T12:00:00Z").toLocaleDateString("cs-CZ", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    timeZone: "Europe/Prague",
  });
const value = (amount: number | null, currency: string) =>
  amount === null
    ? "Neověřeno"
    : new Intl.NumberFormat("cs-CZ", {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount / 100);

function BalanceChart({
  days,
  currency,
}: {
  days: ReturnType<typeof forecast>[string]["days"];
  currency: string;
}) {
  const [index, selectDay] = useState(29);
  const balances = days.map((day) => day.balance!);
  const low = Math.min(...balances),
    high = Math.max(...balances);
  const x = (i: number) => (i * 1000) / 29;
  const y = (n: number) =>
    high === low ? 50 : 90 - (80 * (n - low)) / (high - low);
  const line = balances
    .map((n, i) => (i === 0 ? "M0 " + y(n) : "H" + x(i) + " V" + y(n)))
    .join(" ");
  const point = days[index];
  return (
    <div className={s.chart}>
      <div className={s.head}>
        <strong>
          {date(point.date)} · {value(point.balance, currency)}
        </strong>
        <small>
          Minimum {value(low, currency)} · maximum {value(high, currency)}
        </small>
      </div>
      <div className={s.plot}>
        <svg
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={line + " V100 H0 Z"} fill="#e1f3ea" />
          {low < 0 && high > 0 && (
            <path
              d={"M0 " + y(0) + " H1000"}
              stroke="#a34527"
              strokeDasharray="6 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path
            d={line}
            fill="none"
            stroke="#21754b"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={"M" + x(index) + " 0 V100"}
            stroke="#175138"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          style={{ left: x(index) / 10 + "%", top: y(balances[index]) + "%" }}
        />
        <input
          type="range"
          min={0}
          max={29}
          step={1}
          value={index}
          aria-label="Den výhledu"
          aria-valuetext={
            date(point.date) + " · " + value(point.balance, currency)
          }
          onChange={(event) => selectDay(Number(event.target.value))}
        />
      </div>
      <div className={s.head}>
        <small>Dnes</small>
        <small>Vyberte den na grafu</small>
        <small>{date(days[29].date)}</small>
      </div>
      <div aria-live="polite">
        {point.items.length === 0 ? (
          <small>Na tento den nejsou plánované pohyby.</small>
        ) : (
          point.items.map((item) => (
            <div key={item.direction + item.id} className={s.line}>
              {item.direction === "in" ? (
                <Link href={"/invoices/" + item.id}>
                  {item.name} · {item.number}
                </Link>
              ) : (
                <Link href={billHref(item.id)}>
                  {item.name} · {item.number}
                </Link>
              )}
              <b>
                {item.direction === "in" ? "+" : "−"}{" "}
                {value(item.amount_minor, currency)}
              </b>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/** Links to existing pages only. Nothing here changes money or sends messages. */
function TodayTasks({ snapshot }: { snapshot: FinanceSnapshot }) {
  const { items, day, review, payments, recurring, accounts } = snapshot;
  const bills = items
    .filter((row) => row.direction === "out" && row.due <= day)
    .sort((a, b) => a.due.localeCompare(b.due));
  const late = items.filter((row) => row.direction === "in" && row.due < day);
  const agreed = late.filter(
    (row) =>
      row.kind === "dispute" ||
      (row.kind === "promise" && !!row.follow_on && row.follow_on >= day),
  ).length;
  const unverified = accounts.filter(
    (account) => !account.current || account.closingMinor === null,
  );
  const clear =
    !review &&
    !payments &&
    !bills.length &&
    !late.length &&
    recurring === 0 &&
    !unverified.length &&
    accounts.length > 0;
  return (
    <section className={s.today} aria-labelledby="today-heading">
      <h3 id="today-heading">Co dnes vyřešit</h3>
      {clear && <p>Dnes není co řešit. Výpisy, platby i splatnosti jsou v pořádku.</p>}
      <ul>
        {!accounts.length && (
          <li>
            <Link href="/settings">Doplnit bankovní účet →</Link>
          </li>
        )}
        {unverified.map((account) => (
          <li key={account.account + account.currency}>
            <Link href="/invoices/payments">
              Doplnit výpis: {account.account} · {account.currency} →
            </Link>
            <small>{account.reason}</small>
          </li>
        ))}
        {review > 0 && (
          <li>
            <Link href="/invoices/payments">
              Zkontrolovat výpisy ({review}) →
            </Link>
          </li>
        )}
        {payments > 0 && (
          <li>
            <Link href="/invoices/payments/archive?scope=review">
              Vyřešit platby ({payments}) →
            </Link>
          </li>
        )}
        {bills.slice(0, 3).map((row) => (
          <li key={row.id}>
            <Link href={billHref(row.id)}>
              Zaplatit {row.name} · {row.number} →
            </Link>
            <small>
              {value(row.amount_minor, row.currency)} ·{" "}
              {row.due === day ? "splatné dnes" : `splatné ${date(row.due)}`}
            </small>
          </li>
        ))}
        {bills.length > 3 && (
          <li>
            <Link href="/invoices/received">
              Další přijaté faktury k úhradě ({bills.length - 3}) →
            </Link>
          </li>
        )}
        {late.length > 0 && (
          <li>
            <Link href="/reports/pilot">
              Projít pohledávky po splatnosti ({late.length}) →
            </Link>
            {agreed > 0 && <small>Z toho s příslibem nebo sporem: {agreed}</small>}
          </li>
        )}
        {recurring === null ? (
          <li>
            <Link href="/invoices/recurring">
              Opakované faktury se nepodařilo ověřit →
            </Link>
          </li>
        ) : (
          recurring > 0 && (
            <li>
              <Link href="/invoices/recurring">
                Vystavit opakované faktury ({recurring}) →
              </Link>
            </li>
          )
        )}
      </ul>
    </section>
  );
}

export function FinancePanel({ org }: { org: string }) {
  const { data, error, mutate } = useSWR<FinanceSnapshot>(
    "/api/pilot/finance?org=" + encodeURIComponent(org),
    (url) => apiFetch(url),
    { refreshInterval: 120000, keepPreviousData: false },
  );
  if (error || (data && data.org !== org))
    return (
      <section data-finance className={s.panel} role="alert">
        Finanční přehled nelze ověřit.{" "}
        <button onClick={() => void mutate()}>Zkusit znovu</button>
      </section>
    );
  if (!data) return <p data-finance role="status">Ověřuji výpisy a doklady…</p>;
  return (
    <FinanceView
      key={org}
      snapshot={data}
      reload={async () => {
        await mutate();
      }}
    />
  );
}

export function FinanceView({
  snapshot,
  reload,
}: {
  snapshot: FinanceSnapshot;
  reload: () => Promise<void>;
}) {
  const [scenario, setScenario] = useState<Scenario>("expected");
  const [selected, setSelected] = useState("CZK");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [undo, setUndo] = useState<{
    id: string;
    revision: number;
    number: string;
  } | null>(null);
  const { items, accounts, openings, day, org, editable, payments, review } =
    snapshot;
  const plans = forecast(day, items, openings, scenario);
  const codes = Array.from(
    new Set([...Object.keys(plans), ...accounts.map((a) => a.currency)]),
  ).sort();
  const currency = codes.includes(selected) ? selected : (codes[0] ?? "CZK");
  const plan = plans[currency];
  const rows = items
    .filter((row) => row.currency === currency)
    .sort((a, b) => a.due.localeCompare(b.due));
  const unresolved = Boolean(payments || review);
  const hasBalance = plan?.opening != null && !unresolved;
  const money = (n: number | null) => value(n, currency);
  const { mutate: invalidate } = useSWRConfig();
  async function store(
    payload: Record<string, unknown>,
    label: string,
    form?: HTMLFormElement,
  ) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await apiFetch<{ revision: number }>(
        "/api/pilot/finance",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, org }),
        },
      );
      if (payload.state !== "open")
        setUndo({
          id: String(payload.id),
          revision: result.revision,
          number: String(payload.number),
        });
      else if (undo?.id === payload.id) setUndo(null);
      void invalidate(
        (key) =>
          typeof key === "string" &&
          key.startsWith(
            "/api/pilot/finance?org=" + encodeURIComponent(org) + "&",
          ),
        undefined,
        { revalidate: true },
      );
      form?.reset();
      setMessage(label);
      try {
        await reload();
      } catch {
        setMessage(label + " Obnovte seznam pro kontrolu.");
      }
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Změnu se nepodařilo uložit.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (
      !(await confirmAction({
        title: "Přidat závazek?",
        description: `${body.name} · ${body.number} · ${body.amount} ${body.currency}. Doklad se zahrne do výhledu. Peníze z účtu neodejdou.`,
        confirmLabel: "Přidat",
        confirmVariant: "primary",
      }))
    )
      return;
    setSelected(String(body.currency));
    await store(
      { ...body, id: crypto.randomUUID(), revision: 0, state: "open" },
      "Závazek je uložený.",
      form,
    );
  }
  async function settle(row: CashItem) {
    if (
      !(await confirmAction({
        title: "Označit jako uhrazené?",
        description: `${row.name} · ${row.number} · ${money(row.amount_minor)}. Doklad zmizí z budoucích výdajů. Tato změna neprovede bankovní převod.`,
        confirmLabel: "Potvrdit",
      }))
    )
      return;
    await store(
      {
        id: row.id,
        revision: row.revision,
        number: row.number,
        state: "settled",
      },
      "Úhrada byla zaznamenána.",
    );
  }
  const label = (row: CashItem, separateAction = false) =>
    row.direction === "in" ? (
      <Link href={"/invoices/" + row.id}>
        {row.number} · {row.name}
      </Link>
    ) : separateAction ? (
      <span>
        {row.number} · {row.name}
      </span>
    ) : (
      <Link href={billHref(row.id)}>
        {row.number} · {row.name}
      </Link>
    );
  return (
    <section data-finance className={s.panel} aria-labelledby="finance-heading">
      <div className={s.head}>
        <div>
          <h2 id="finance-heading">Finance firmy</h2>
          <small>
            Stav k {date(day)} · načteno{" "}
            {new Date(snapshot.checkedAt).toLocaleTimeString("cs-CZ", {
              hour: "2-digit",
              minute: "2-digit",
              timeZone: "Europe/Prague",
            })}
          </small>
        </div>
        {codes.length > 1 && (
          <label>
            Měna{" "}
            <select
              value={currency}
              onChange={(e) => setSelected(e.target.value)}
            >
              {codes.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
        )}
        <Link href="/invoices/received">Přijaté faktury →</Link>
        <Link href="/reports/pilot">Denní kontrola →</Link>
      </div>
      <TodayTasks snapshot={snapshot} />
      <div className={s.stats}>
        <div>
          <span>Na účtech</span>
          <strong>{money(plan?.opening ?? null)}</strong>
        </div>
        <div>
          <span>Odběratelé dluží</span>
          <strong>{money(plan?.receivable ?? 0)}</strong>
        </div>
        <div>
          <span>Zadané závazky</span>
          <strong>{money(plan?.payable ?? 0)}</strong>
        </div>
      </div>
      {accounts.length > 0 && (
        <details>
          <summary>Účty a poslední ověřené výpisy</summary>
          {accounts.map((a) => (
            <div key={a.account + a.currency} className={s.line}>
              <span>
                {a.account} · {a.through ? date(a.through) : "Bez výpisu"}
              </span>
              <b>{value(a.closingMinor, a.currency)}</b>
            </div>
          ))}
        </details>
      )}
      {plan && (
        <>
          <div className={s.head}>
            <div>
              <h3>Výhled na 30 dní</h3>
              <small>Do {date(plan.days[29].date)} včetně</small>
            </div>
            <select
              aria-label="Scénář výhledu"
              value={scenario}
              onChange={(e) => setScenario(e.target.value as Scenario)}
            >
              <option value="expected">Podle příslibů</option>
              <option value="due">Podle splatnosti</option>
              <option value="conservative">Bez příjmů</option>
            </select>
          </div>
          <p>
            {scenario === "expected"
              ? "Přísliby použijeme místo data splatnosti. Sporné a opožděné příjmy bez platného příslibu vynecháme."
              : scenario === "due"
                ? "Počítáme se všemi splatnými doklady včetně sporných. Starší položky zahrnujeme dnes."
                : "Počítáme jen s výdaji, včetně těch po termínu."}{" "}
            Výdaje zahrnují pouze ručně zadané závazky.
          </p>
          <div className={s.stats}>
            <div>
              <span>Očekávané příjmy</span>
              <strong>{money(plan.incoming)}</strong>
            </div>
            <div>
              <span>Plánované výdaje</span>
              <strong>{money(plan.outgoing)}</strong>
            </div>
            <div className={s.result}>
              <span>Odhad zůstatku</span>
              <strong>
                {hasBalance ? money(plan.closing) : "Neúplná data"}
              </strong>
            </div>
          </div>
          {hasBalance && <BalanceChart days={plan.days} currency={currency} />}
          {hasBalance &&
            plan.days.some((d) => d.balance !== null && d.balance < 0) && (
              <p role="status" className={s.notice}>
                Zůstatek může klesnout pod nulu. Zkontrolujte jednotlivé dny.
              </p>
            )}
          <details>
            <summary>Co vstupuje do výhledu</summary>
            {!plan.days.some((d) => d.items.length) && (
              <p>V tomto období nejsou očekávané pohyby.</p>
            )}
            {plan.days
              .filter((d) => d.items.length)
              .map((d) => (
                <div key={d.date}>
                  <div className={s.line}>
                    <b>{date(d.date)}</b>
                    {hasBalance && <b>Odhad po pohybech {money(d.balance)}</b>}
                  </div>
                  {d.items.map((row) => (
                    <div key={row.id + row.direction} className={s.line}>
                      {label(row)}
                      <span>
                        {row.direction === "in" ? "+" : "−"}{" "}
                        {money(row.amount_minor)}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            {plan.excluded.length > 0 && <h4>Vynechané příjmy</h4>}
            {plan.excluded.map((row) => (
              <div className={s.line} key={row.id}>
                {label(row)} {money(row.amount_minor)}
              </div>
            ))}
          </details>
          <details>
            <summary>
              Otevřené doklady v {currency} ({rows.length})
            </summary>
            {rows.map((row) => (
              <div
                className={`${s.line} ${s.ledger}`}
                key={row.direction + row.id}
              >
                <div>
                  {label(row, editable)}
                  <small>
                    {row.direction === "in" ? "Pohledávka" : "Závazek"} ·
                    splatnost {date(row.due)}
                  </small>
                </div>
                <b>{money(row.amount_minor)}</b>
                {row.direction === "out" && editable && (
                  <div>
                    <button disabled={busy} onClick={() => settle(row)}>
                      Uhrazeno
                    </button>{" "}
                    <Link href={billHref(row.id)}>Spravovat</Link>
                  </div>
                )}
              </div>
            ))}
          </details>
        </>
      )}
      {editable && (
        <details>
          <summary>+ Přidat závazek</summary>
          <form className={s.form} onSubmit={add}>
            <label>
              Dodavatel
              <input required name="name" maxLength={150} />
            </label>
            <label>
              IČO dodavatele (nepovinné)
              <input name="supplierIco" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} />
            </label>
            <label>
              Číslo dokladu
              <input required name="number" maxLength={80} />
            </label>
            <label>
              Splatnost
              <input type="date" name="due" required />
            </label>
            <label>
              Zbývá zaplatit
              <input
                required
                name="amount"
                inputMode="decimal"
                placeholder="0,00"
              />
            </label>
            <label>
              Měna
              <select name="currency" defaultValue={currency}>
                {Array.from(new Set([currency, "CZK", "EUR", "USD"])).map(
                  (c) => (
                    <option key={c}>{c}</option>
                  ),
                )}
              </select>
            </label>
            <button disabled={busy} className="btn primary">
              Přidat do výhledu
            </button>
          </form>
        </details>
      )}
      <div role="status">
        {message}
        {editable && undo && (
          <button
            disabled={busy}
            onClick={() =>
              store({ ...undo, state: "open" }, "Závazek je znovu otevřený.")
            }
          >
            Vrátit {undo.number} do výhledu
          </button>
        )}
      </div>
    </section>
  );
}
