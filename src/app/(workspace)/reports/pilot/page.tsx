import { MonthlyBudget } from "./budget";
import { readBudget } from "@/lib/pilot/read-budget";
import { FollowupEditor } from "./followup";
import { estimate } from "@/lib/pilot/model";
import { todayInTimeZone } from "@/lib/reminders";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppFrame } from "@/components/layout/app-shell";
import { getCachedRequestIdentity, canManageInvoices } from "@/lib/auth";
import { pilotOrg } from "@/lib/pilot/policy";
import { today } from "@/lib/pilot/today";
import { Switch } from "./switch";
import s from "@/app/simulace/pilot.module.css";
export default async function Today({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const page = Math.min(
    10000,
    Math.max(1, parseInt((await searchParams).page ?? "1", 10) || 1),
  );
  const identity = await getCachedRequestIdentity();
  if (
    !identity ||
    !pilotOrg(identity.membership.organization_id) ||
    !canManageInvoices(identity.membership.role)
  )
    notFound();
  const day = todayInTimeZone();
  const month = day.slice(0, 7);
  const [data, setting, { data: usage }] = await Promise.all([
    today(identity, page),
    readBudget(identity, month),
    identity.service
      .rpc("pilot_usage", {
        target_org: identity.membership.organization_id,
        month_start: month + "-01",
      })
      .single(),
  ]);
  const offer = usage && estimate(usage.closed, usage.issued);
  return (
    <AppFrame className="content section-page">
      <div className={s.page}>
        <small>{data.name} · pilot</small>
        <h1>Dnes</h1>
        <p>
          Automatické upomínky v denní kontrole jsou po dobu pilotu vypnuté.
        </p>
        <section>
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
                    Poslední ověřený výpis ·{" "}
                    {account.through.split("-").reverse().join(". ")}
                  </div>
                )}
              </div>
            </div>
          ))}
          <p>
            {data.payments ?? "?"} nevyřešených plateb · {data.review ?? "?"}{" "}
            výpisů ke kontrole
          </p>
          <Link href="/invoices/payments/archive?scope=review">Vyřešit platby →</Link>{" · "}
          <Link href="/invoices/payments">Zkontrolovat výpisy →</Link>
        </section>
        <section>
          <h2>Po splatnosti · {data.total}</h2>
          <p>Strana {page} · od nejstarší splatnosti</p>
          {data.items.map((item) => (
            <div key={item.id} className={s.line}>
              <div>
                <Link href={"/invoices/" + item.id}>{item.number}</Link>
                <br />
                {item.customer}
                <br />
                {Number.isFinite(item.balance) ? `${item.balance.toLocaleString("cs-CZ")} ${item.currency}` : "Zůstatek nelze ověřit"}
              </div>
              <div>
                <strong>{item.reason}</strong> {item.events[0]?.follow_on}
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
                        Ukázka bez odeslání. Před kontaktem znovu ověřte
                        příjemce a poslední platby.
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
                  readOnly={!!identity.support}
                />
              </div>
              <span>{item.due}</span>
            </div>
          ))}
          <nav>
            {page > 1 && (
              <Link href={"/reports/pilot?page=" + (page - 1)}>
                ← Předchozí
              </Link>
            )}
            {page * 50 < (data.total ?? 0) && (
              <Link href={"/reports/pilot?page=" + (page + 1)}>Další →</Link>
            )}
          </nav>
          <Link href="/invoices">Všechny faktury →</Link>
        </section>
        <section>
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
        <details>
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
    </AppFrame>
  );
}
