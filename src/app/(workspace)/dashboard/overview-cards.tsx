"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icons";
import type { FinanceSnapshot } from "@/lib/pilot/forecast";
import { outlook, plural, shortfalls, shortDate, shortMoney, type Task } from "./overview-model";
import { SectionError } from "./dashboard-widgets";
import o from "./overview.module.css";

function Row({ task }: { task: Task }) {
  return (
    <li>
      <Link href={task.href}>
        <i data-tone={task.tone} aria-hidden="true"><Icon name={task.icon} /></i>
        <span>
          <b title={task.title}>{task.title}</b>
          {task.note && <small title={task.note}>{task.note}</small>}
        </span>
        {task.amounts && <strong>{task.amounts.map((amount) => <span key={amount.currency}>{shortMoney(amount)}</span>)}</strong>}
        <Icon name="arrow-right" className={o.arrow} />
      </Link>
    </li>
  );
}

/** Tallest row; spare room collects at the bottom of the card instead of between the lists. */
const ROW = 112;

export function TasksCard({ tasks, next, failed, retry, done }: {
  /** undefined while loading */
  tasks: Task[] | undefined;
  /** What comes after today; fills the card while the task list is short. */
  next?: Task[];
  failed?: boolean;
  retry: () => void;
  /** What has been checked when nothing is waiting. */
  done: string;
}) {
  const [all, setAll] = useState(false);
  return (
    <section className={`${o.card} ${o.tasks}`} aria-labelledby="today-heading" aria-busy={!tasks && !failed}>
      <header className={o.head}>
        <h2 id="today-heading">Co dnes vyřešit</h2>
        {!!tasks?.length && <span className={o.tag} data-many={tasks.length > 4 || undefined}>{plural(tasks.length, "úkol", "úkoly", "úkolů")}</span>}
        {!!tasks && tasks.length > 4 && (
          <button type="button" className={o.more} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Zobrazit méně" : `Zobrazit všech ${tasks.length}`}
          </button>
        )}
      </header>
      {failed ? (
        <SectionError retry={retry}>Úkoly nelze ověřit.</SectionError>
      ) : !tasks ? (
        <div className={o.skeleton} role="status" aria-label="Načítání úkolů" />
      ) : !tasks.length ? (
        <div className={o.done}>
          <i aria-hidden="true"><Icon name="tick" /></i>
          <strong>Dnes není co řešit</strong>
          <p>{done}</p>
        </div>
      ) : (
        <ul data-all={all || undefined} style={{ flexGrow: tasks.length, maxHeight: tasks.length * ROW }}>
          {tasks.map((task) => <Row key={task.key} task={task} />)}
        </ul>
      )}
      {!!tasks && !!next?.length && (
        <div className={o.next} style={{ flexGrow: next.length, maxHeight: next.length * ROW + 32 }}>
          <h3 id="next-heading">Nejbližší příjmy a platby</h3>
          <ul aria-labelledby="next-heading">{next.map((task) => <Row key={task.key} task={task} />)}</ul>
        </div>
      )}
    </section>
  );
}

/** Balances change on the day a payment is due, so the line moves in steps from an honest zero. */
function Curve({ days }: { days: { date: string; balance: number }[] }) {
  const values = days.map((day) => day.balance);
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const x = (i: number) => (i * 360) / (days.length - 1);
  const y = (n: number) => (high === low ? 72 : 72 - (62 * (n - low)) / (high - low));
  const line = values.map((n, i) => (i ? `H${x(i)}V${y(n)}` : `M0 ${y(n)}`)).join("");
  const zero = y(0);
  const parts = [{ id: "above", from: 0, to: zero, color: "#d3ee9f" }, { id: "under", from: zero, to: 100, color: "#ffb48a" }];
  return (
    <div className={o.curve}>
      <svg viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true">
        {parts.filter((part) => part.id === "above" || low < 0).map((part) => (
          <g key={part.id}>
            <clipPath id={`outlook-${part.id}`}><rect x="0" y={part.from - (part.id === "above" ? 4 : 0)} width="360" height={part.to - part.from + 4} /></clipPath>
            <g clipPath={`url(#outlook-${part.id})`}>
              <path d={`${line}V${zero}H0Z`} fill={part.color} fillOpacity=".22" />
              <path d={line} fill="none" stroke={part.color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
            </g>
          </g>
        ))}
        <path d={`M0 ${zero}H360`} stroke="#fff" strokeOpacity=".45" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden="true"><span>dnes</span><span>{shortDate(days.at(-1)!.date)}</span></div>
    </div>
  );
}

export function OutlookCard({ snapshot, failed, retry }: { snapshot: FinanceSnapshot | undefined; failed: boolean; retry: () => void }) {
  const view = snapshot && outlook(snapshot);
  const below = snapshot ? shortfalls(snapshot) : [];
  return (
    <section className={`${o.card} ${o.outlook}`} aria-labelledby="outlook-heading" aria-busy={!view && !failed}>
      <header className={o.head}>
        <h2 id="outlook-heading">Výhled na 30 dní</h2>
        <Link href="/reports/finance">Podrobnosti</Link>
      </header>
      {failed ? (
        <SectionError retry={retry}>Finanční přehled nelze ověřit.</SectionError>
      ) : !view ? (
        <p role="status">Ověřuji výpisy a doklady…</p>
      ) : (
        <>
          {view.missing ? (
            <div className={o.missing}>
              <strong>Zůstatek zatím nejde odhadnout</strong>
              <Link href={view.missing.href}>{view.missing.text} <Icon name="arrow-right" /></Link>
            </div>
          ) : (
            <p className={o.estimate}>
              <strong>{shortMoney({ minor: view.closing!, currency: view.currency })}</strong>{" "}
              <small>odhad na {shortDate(view.until!)}</small>
            </p>
          )}
          <p className={o.flow}>
            <span>Přijde <b>{shortMoney({ minor: view.incoming, currency: view.currency })}</b></span>
            <span>Odejde <b>{shortMoney({ minor: view.outgoing, currency: view.currency })}</b></span>
            {view.others.length > 0 && <span>Další měny: {view.others.join(", ")}</span>}
          </p>
          {below.map(({ currency, date, low }) => (
            <p key={currency} className={o.below}>
              Zůstatek{currency === view.currency ? "" : ` v ${currency}`} může {shortDate(date)} klesnout pod nulu, nejníž na {shortMoney({ minor: low, currency })}.
            </p>
          ))}
          {!view.missing && (
            <p className={o.scope}>
              Počítá jen zadané doklady{view.excluded ? `, bez ${shortMoney(view.excluded)} po splatnosti nebo ve sporu` : ""}.
            </p>
          )}
          {!view.missing && <Curve days={view.days} />}
        </>
      )}
    </section>
  );
}
