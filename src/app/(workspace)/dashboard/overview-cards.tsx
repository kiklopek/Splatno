"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/icons";
import type { FinanceSnapshot } from "@/lib/pilot/forecast";
import { outlook, plural, shortDate, shortMoney, type Task } from "./overview-model";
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
        <ul data-all={all || undefined} style={{ flexGrow: tasks.length }}>
          {tasks.map((task) => <Row key={task.key} task={task} />)}
        </ul>
      )}
      {!!tasks && !!next?.length && (
        <div className={o.next} style={{ flexGrow: next.length }}>
          <h3 id="next-heading">Nejbližší příjmy a platby</h3>
          <ul aria-labelledby="next-heading">{next.map((task) => <Row key={task.key} task={task} />)}</ul>
        </div>
      )}
    </section>
  );
}

function Curve({ days }: { days: { date: string; balance: number }[] }) {
  const values = days.map((day) => day.balance);
  const low = Math.min(...values), high = Math.max(...values);
  const x = (i: number) => (i * 360) / (days.length - 1);
  const y = (n: number) => (high === low ? 45 : 70 - (60 * (n - low)) / (high - low));
  // Every daily balance lies on the line; the curve between two days never overshoots them.
  const line = values.map((n, i) => {
    if (!i) return `M0 ${y(n)}`;
    const middle = (x(i - 1) + x(i)) / 2;
    return `C${middle} ${y(values[i - 1])} ${middle} ${y(n)} ${x(i)} ${y(n)}`;
  }).join("");
  return (
    <div className={o.curve}>
      <svg viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="outlook-fill" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#cdeb9a" stopOpacity=".45" />
            <stop offset="1" stopColor="#cdeb9a" stopOpacity=".04" />
          </linearGradient>
        </defs>
        <path d={`${line}V100H0Z`} fill="url(#outlook-fill)" />
        <path d={line} fill="none" stroke="#d3ee9f" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden="true"><span>dnes</span><span>{shortDate(days.at(-1)!.date)}</span></div>
    </div>
  );
}

export function OutlookCard({ snapshot, failed, retry }: { snapshot: FinanceSnapshot | undefined; failed: boolean; retry: () => void }) {
  const view = snapshot && outlook(snapshot);
  const below = view?.days.find((day) => day.balance < 0);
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
          {below && <p className={o.below}>Zůstatek může {shortDate(below.date)} klesnout pod nulu.</p>}
          {!view.missing && <Curve days={view.days} />}
        </>
      )}
    </section>
  );
}
