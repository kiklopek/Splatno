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
export default async function Today() {
  const identity = await getCachedRequestIdentity();
  if (
    !identity ||
    !pilotOrg(identity.membership.organization_id) ||
    !canManageInvoices(identity.membership.role)
  )
    notFound();
  const month = todayInTimeZone().slice(0, 7);
  const [data, { data: usage }] = await Promise.all([
    today(identity),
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
            {data.stale ? "Ověřte aktuálnost výpisu" : "Výpis pokrývá dnešek"}
          </h2>
          <p>
            {data.payments} nevyřešených plateb · {data.review} výpisů ke
            kontrole
          </p>
          <Link href="/invoices/payments">Otevřít párování plateb →</Link>
        </section>
        <section>
          <h2>Po splatnosti · {data.total}</h2>
          <p>Nejvýše 50 nejstarších dokladů</p>
          {data.items.map((item) => (
            <div key={item.id} className={s.line}>
              <Link href={"/invoices/" + item.id}>{item.number}</Link>
              <span>{item.reason}</span>
              <span>{item.due}</span>
            </div>
          ))}
          <Link href="/invoices">Všechny faktury →</Link>
        </section>
        <section>
          <h2>Odhad za {month}</h2>
          {usage && offer ? (
            <p>
              {usage.closed} automaticky uzavřených faktur, z toho {usage.late}{" "}
              po splatnosti. Model {offer.price} Kč · paušál {offer.plan}{" "}
              {offer.flat} Kč bez DPH. Pouze simulace, bez účtování.
            </p>
          ) : (
            <p>Odhad se nepodařilo načíst.</p>
          )}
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
          <Link href="/simulace">Nezávazně porovnat cenu →</Link>
        </section>
      </div>
    </AppFrame>
  );
}
