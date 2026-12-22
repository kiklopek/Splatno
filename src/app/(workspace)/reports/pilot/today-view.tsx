import { PageHeader } from "@/components/layout/page-header";
import Link from "next/link";
import type { estimate } from "@/lib/pilot/model";
import type { today } from "@/lib/pilot/today";
import { formatCzechDate } from "@/lib/display-date";
import s from "./today.module.css";
import { MonthlyBudget } from "./budget";
import { FollowupEditor } from "./followup";
import { Switch } from "./switch";

/** The daily check, without loading data or deciding who may see it. */
export function TodayView({
  data,
  page,
  day,
  month,
  usage,
  offer,
  setting,
  readOnly,
}: {
  data: Awaited<ReturnType<typeof today>>;
  page: number;
  day: string;
  month: string;
  usage: { closed: number; issued: number; late: number } | null;
  offer: ReturnType<typeof estimate> | null;
  setting: { revision: number; budget: number | null } | null;
  readOnly: boolean;
}) {
  return (
    <div className={s.page}>
      <PageHeader
        title="Denní kontrola"
        essential
        description="Automatické upomínky jsou tu po dobu pilotu vypnuté."
      />
      <section className={s.card}>
        <h2>
          {data.stale
            ? "Zkontrolujte účty a platby"
            : "Výpisy pokrývají dnešek"}
        </h2>
        {!data.accounts.length && (
          <p>V nastavení firmy doplňte bankovní účet.</p>
        )}
        {data.accounts.map((account) => (
          <div
            className={s.line}
            key={account.account + "/" + account.currency}
          >
            <div style={{ overflowWrap: "anywhere" }}>
              {account.account} · {account.currency}
            </div>
            <div>
              <strong>{account.reason}</strong>
              {account.through && (
                <div>
                  Poslední ověřený výpis · {formatCzechDate(account.through)}
                </div>
              )}
            </div>
          </div>
        ))}
        <p>
          {data.payments ?? "?"} nevyřešených plateb · {data.review ?? "?"}{" "}
          výpisů ke kontrole
        </p>
        <div className={s.links}>
          <Link href="/invoices/payments/archive?scope=review">
            Vyřešit platby
          </Link>
          <Link href="/invoices/payments">Zkontrolovat výpisy</Link>
        </div>
      </section>
      <section className={s.card}>
        <h2>Po splatnosti · {data.total}</h2>
        <p>Od nejstarší splatnosti</p>
        {data.items.map((item) => (
          <div key={item.id} className={s.line}>
            <div>
              <Link href={"/invoices/" + item.id}>{item.number}</Link>
              <div>{item.customer}</div>
              {Number.isFinite(item.balance)
                ? `${item.balance.toLocaleString("cs-CZ")} ${item.currency}`
                : "Zůstatek nelze ověřit"}
              <small>Splatnost {formatCzechDate(item.due)}</small>
            </div>
            <div>
              <strong>{item.reason}</strong>{" "}
              {item.events[0]?.follow_on &&
                formatCzechDate(item.events[0].follow_on)}
              <details>
                <summary>
                  {item.reminder.preview
                    ? "Náhled upomínky"
                    : "Co ještě ověřit"}
                  <span style={{ fontWeight: 400 }}>
                    {" "}
                    · {item.reminder.blockers.length || "bez odeslání"}
                  </span>
                </summary>
                {item.reminder.preview ? (
                  <>
                    <p>{item.reminder.preview}</p>
                    <small>
                      Ukázka bez odeslání. Před kontaktem znovu ověřte příjemce
                      a poslední platby.
                    </small>
                  </>
                ) : (
                  <>
                    <ul style={{ paddingInlineStart: "1.2em" }}>
                      {item.reminder.blockers.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    {item.reminder.checkPayments && (
                      <Link href="/invoices/payments">
                        Zkontrolovat platby →
                      </Link>
                    )}
                  </>
                )}
              </details>
              <FollowupEditor
                key={item.events[0]?.revision ?? 0}
                org={data.organization}
                id={item.id}
                day={day}
                updated={item.updated}
                events={item.events}
                readOnly={readOnly}
              />
            </div>
          </div>
        ))}
        <nav className={s.pages} aria-label="Stránky">
          {page > 1 && (
            <Link href={"/reports/pilot?page=" + (page - 1)}>← Předchozí</Link>
          )}
          {page * 50 < (data.total ?? 0) && (
            <Link href={"/reports/pilot?page=" + (page + 1)}>Další →</Link>
          )}
        </nav>
        <Link href="/invoices">Všechny faktury →</Link>
      </section>
      <section className={s.card}>
        <h2>Automatické párování</h2>
        <p>
          {data.ready && data.mode === "vs"
            ? "Přesné shody KB GPC"
            : "Pouze návrhy pro nové výpisy"}
        </p>
        {data.admin &&
          data.mode !== "vs_and_name" &&
          (data.ready || data.mode === "vs") && (
            <Switch org={data.organization} enabled={data.mode === "vs"} />
          )}
      </section>
      <details className={s.card}>
        <summary>Statistika automatického párování za {month}</summary>
        {usage && offer ? (
          <>
            <p>
              Uzavřeno automaticky {usage.closed} · z toho po splatnosti{" "}
              {usage.late}. Model bez limitu {offer.price} Kč, paušál{" "}
              {offer.plan} {offer.flat} Kč bez DPH. Nic se neúčtuje.
            </p>
            {setting ? (
              <MonthlyBudget
                key={data.organization + month + setting.revision}
                setting={setting}
                month={month}
                org={data.organization}
                admin={data.admin}
                closed={usage.closed}
                issued={usage.issued}
              />
            ) : (
              <p>Rozpočet nelze načíst.</p>
            )}
          </>
        ) : (
          <p>Statistika není dostupná.</p>
        )}
      </details>
    </div>
  );
}
