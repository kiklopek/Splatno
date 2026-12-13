"use client";

import { Checkout } from "./checkout";
import type { PlanId, BillingPeriod } from "@/lib/plans";
import { useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/client";
import { formatCzk } from "@/i18n/format";
import { ArrowRight, Check, Headset } from "./landing-icons";
import styles from "./landing.module.css";

import {
  PLANS,
  TRIAL_DAYS,
  TRIAL_INVOICE_LIMIT,
  monthlyPrice,
  periodPrice,
} from "@/lib/plans";

// Ceny a tarify jsou z @/lib/plans; popisy tarifů pro ceník jsou ve slovníku
// podle id tarifu, aby šly přeložit (plans.ts zůstává česky pro aplikaci).
export function Pricing({
  contactHref,
  trialHref,
}: {
  contactHref: string;
  trialHref: string;
}) {
  const [yearly, setYearly] = useState(false);
  const [order, setOrder] = useState<{
    plan: PlanId;
    period: BillingPeriod;
  } | null>(null);
  const { locale, t } = useI18n();
  const copy = t.pricing;
  const en = locale === "en";
  const [volume, setVolume] = useState("120");
  const count = Number(volume);
  const suggested =
    volume.trim() !== "" && Number.isSafeInteger(count) && count >= 0
      ? PLANS.find(
          (p) =>
            p.monthlyInvoiceLimit === null || p.monthlyInvoiceLimit >= count,
        )
      : undefined;
  const savings = (id: PlanId) =>
    formatCzk(
      locale,
      12 * periodPrice(id, "monthly") - periodPrice(id, "yearly"),
    );
  const rows = [
    [
      en ? "Invoices per month" : "Faktur za měsíc",
      ...PLANS.map(
        (p) => p.monthlyInvoiceLimit ?? (en ? "Unlimited" : "Bez limitu"),
      ),
    ],
    [
      en ? "Monthly billing" : "Měsíční platba",
      ...PLANS.map((p) => formatCzk(locale, p.monthlyCzk)),
    ],
    [
      en ? "Annual billing" : "Roční platba",
      ...PLANS.map((p) => formatCzk(locale, periodPrice(p.id, "yearly"))),
    ],
    [
      en ? "Annual savings" : "Roční úspora",
      ...PLANS.map((p) => savings(p.id)),
    ],
    [
      en ? "Features" : "Funkce",
      ...PLANS.map((p) => copy.plans[p.id].features.slice(1, -1).join(" · ")),
    ],
    [
      en ? "Support" : "Podpora",
      ...PLANS.map((p) => copy.plans[p.id].features.at(-1)),
    ],
  ];
  const billingFaq = [
    [
      en ? "Do I need a card for the trial?" : "Potřebuji ke zkoušce kartu?",
      en
        ? `Yes. Stripe verifies your card. Eligible companies can try Splatno for ${TRIAL_DAYS} days with up to ${TRIAL_INVOICE_LIMIT} invoices at no charge.`
        : `Ano. Kartu ověří Stripe. Pokud má firma na zkoušku nárok, může Splatno používat ${TRIAL_DAYS} dní zdarma až pro ${TRIAL_INVOICE_LIMIT} faktur.`,
    ],
    [
      en ? "How is the annual plan billed?" : "Jak se platí roční tarif?",
      en
        ? "You pay for a full year in one payment. The monthly figure is a rounded average. The order summary shows the exact amount with VAT."
        : "Celý rok zaplatíte jednou platbou. Měsíční částka v ceníku je zaokrouhlený průměr. V rekapitulaci uvidíte přesnou částku včetně DPH.",
    ],
    [
      en ? "How can I cancel?" : "Kde předplatné zruším?",
      en
        ? "An administrator can cancel under Subscription. Access continues until the trial or current billing period ends."
        : "Administrátor předplatné zruší v části Předplatné. Přístup zůstane do konce zkušebního nebo zaplaceného období.",
    ],
  ];

  return (
    <>
      <div className={styles.pricingHead} data-reveal="">
        <div>
          <span className={styles.eyebrow}>{copy.eyebrow}</span>
          <h2 className={styles.h2}>
            {locale === "en" ? "Choose your plan" : "Vyberte si tarif"}
          </h2>
        </div>
        <div
          className={styles.periodChoice}
          role="group"
          aria-label={copy.periodAria}
        >
          <button
            type="button"
            aria-pressed={!yearly}
            onClick={() => setYearly(false)}
          >
            {copy.monthly}
          </button>
          <button
            type="button"
            aria-pressed={yearly}
            onClick={() => setYearly(true)}
          >
            {copy.yearly} · {copy.save}
          </button>
        </div>
      </div>

      <p className={styles.trialLine}>
        {copy.trial(TRIAL_DAYS)} · {copy.trialNote(TRIAL_INVOICE_LIMIT)}
      </p>
      <div className={styles.findPlan}>
        <label>
          {en ? "Invoices per month" : "Kolik faktur měsíčně vystavujete?"}
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={volume}
            onChange={(e) => setVolume(e.target.value)}
          />
        </label>
        <span aria-live="polite">
          {suggested ? (
            <>
              {en
                ? "By volume, we recommend"
                : "Podle počtu faktur doporučujeme"}{" "}
              <b>{suggested.name}</b>
            </>
          ) : en ? (
            "Enter a non-negative whole number."
          ) : (
            "Zadejte celé nezáporné číslo."
          )}
        </span>
        {suggested && (
          <button
            type="button"
            onClick={() =>
              setOrder({
                plan: suggested.id,
                period: yearly ? "yearly" : "monthly",
              })
            }
          >
            {en ? "Review" : "Zobrazit"} {suggested.name} →
          </button>
        )}
      </div>
      <div className={styles.plans}>
        {PLANS.map((plan, index) => {
          const price = monthlyPrice(plan.id, yearly ? "yearly" : "monthly");
          const planCopy = copy.plans[plan.id];
          return (
            <article
              key={plan.name}
              className={`${styles.plan} ${plan.featured ? styles.planFeatured : ""}`}
              data-reveal=""
              style={{ "--i": index + 1 } as CSSProperties}
            >
              {suggested?.id === plan.id ? (
                <span className={styles.planBadge}>{copy.popular}</span>
              ) : null}
              <h3>{plan.name}</h3>
              <p className={styles.planNote}>{planCopy.note}</p>
              <p className={styles.planPrice}>
                <strong key={price}>{formatCzk(locale, price)}</strong>{" "}
                <span>{copy.perMonth}</span>
              </p>
              <p className={styles.planBilled}>
                {yearly
                  ? copy.billedYearly(
                      formatCzk(locale, periodPrice(plan.id, "yearly")),
                    )
                  : copy.noVat}
              </p>
              {yearly && (
                <small className={styles.saving}>
                  {en ? "Save" : "Ušetříte"} {savings(plan.id)}{" "}
                  {en ? "a year" : "za rok"}
                </small>
              )}
              <ul>
                {planCopy.features.map((f) => (
                  <li key={f}>
                    <Check />
                    {f}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() =>
                  setOrder({
                    plan: plan.id,
                    period: yearly ? "yearly" : "monthly",
                  })
                }
                className={
                  plan.featured ? styles.btnPrimary : styles.btnOutline
                }
              >
                {locale === "en" ? "Choose" : "Vybrat"} {plan.name}{" "}
                <ArrowRight />
              </button>
            </article>
          );
        })}

        <aside
          className={styles.planCustom}
          data-reveal=""
          style={{ "--i": PLANS.length + 1 } as CSSProperties}
        >
          <Headset className={styles.planCustomIcon} />
          <h3>{copy.customTitle}</h3>
          <p>{copy.customText}</p>
          <a href={contactHref} className={styles.textLink}>
            {copy.contact} <ArrowRight />
          </a>
        </aside>
      </div>
      <div className={styles.planHelp}>
        <details>
          <summary>
            {en ? "Compare all plans" : "Porovnat všechny tarify"}
          </summary>
          <div
            className={styles.comparison}
            tabIndex={0}
            role="region"
            aria-label={en ? "Plan comparison" : "Porovnání tarifů"}
          >
            <table>
              <caption>
                {en ? "All prices exclude VAT." : "Všechny ceny jsou bez DPH."}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{en ? "Plan" : "Tarif"}</th>
                  {PLANS.map((p) => (
                    <th key={p.id} scope="col">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([name, ...values]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    {values.map((v, i) => (
                      <td key={PLANS[i].id}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        {billingFaq.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
      {order && (
        <Checkout
          initial={order}
          trialHref={trialHref}
          english={locale === "en"}
          close={() => setOrder(null)}
        />
      )}
    </>
  );
}
