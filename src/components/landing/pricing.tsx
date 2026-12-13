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
              {plan.featured ? (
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
                  {en ? "Save" : "Ušetříte"} {savings(locale, plan.id)}{" "}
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

export function PlanComparison() {
  const { locale, t } = useI18n();
  const copy = t.pricing;
  const en = locale === "en";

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
      ...PLANS.map((p) => savings(locale, p.id)),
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
  return (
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
                <td key={PLANS[i].id} data-plan={PLANS[i].name}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function savings(locale: "cs" | "en", id: PlanId) {
  return formatCzk(
    locale,
    12 * periodPrice(id, "monthly") - periodPrice(id, "yearly"),
  );
}
