"use client";
import { useRef, useState, useEffect, type ReactNode } from "react";
import {
  PLANS,
  quote,
  monthlyPrice,
  formatCzk,
  TRIAL_DAYS,
  TRIAL_INVOICE_LIMIT,
  VAT_RATE_PERCENT,
  YEARLY_MONTHS_PAID,
  type PlanId,
  type BillingPeriod,
} from "@/lib/plans";
import { Check, Lock, ArrowLeft, RibbonMark, Wallet } from "./landing-icons";
import s from "./checkout.module.css";

type Choice = {
  plan: PlanId;
  period: BillingPeriod;
  setPlan: (p: PlanId) => void;
  setPeriod: (p: BillingPeriod) => void;
  english?: boolean;
};
function TrialDates({
  english,
  amount,
  yearly,
}: {
  english: boolean;
  amount: string;
  yearly: boolean;
}) {
  const [first] = useState(() =>
    new Intl.DateTimeFormat(english ? "en-GB" : "cs-CZ", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Europe/Prague",
    }).format(Date.now() + TRIAL_DAYS * 86400000),
  );
  return (
    <ol className={s.dates}>
      <li>
        <b>{english ? "Card verification" : "Ověření karty"}</b>
        <span>
          {english
            ? `If eligible, try up to ${TRIAL_INVOICE_LIMIT} invoices over ${TRIAL_DAYS} days.`
            : `Při nároku na zkoušku máte ${TRIAL_DAYS} dní zdarma až pro ${TRIAL_INVOICE_LIMIT} faktur.`}
        </span>
      </li>
      <li>
        <b>
          {english ? "First charge" : "První platba"} · {first}
        </b>
        <span>
          {english
            ? `If you start your trial today. Then ${amount} ${yearly ? "yearly" : "monthly"}. Cancel anytime.`
            : `Při aktivaci zkoušky dnes. Potom ${amount} ${yearly ? "ročně" : "měsíčně"}. Zrušit můžete kdykoli.`}
        </span>
      </li>
    </ol>
  );
}

export function Order({
  plan,
  period,
  setPeriod,
  setPlan,
  english,
  disabled,
  immediate,
  children,
  payment,
}: Choice & {
  disabled?: boolean;
  immediate?: number;
  children?: ReactNode;
  payment?: ReactNode;
}) {
  const t = (cs: string, en: string) => (english ? en : cs);
  const money = (n: number) =>
    english
      ? new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "CZK",
          minimumFractionDigits: 0,
        }).format(n / 100)
      : formatCzk(n);
  const yearly = period === "yearly";
  const tariff = PLANS.find((p) => p.id === plan)!;
  const total = quote(plan, period);
  const saving = (12 - YEARLY_MONTHS_PAID) * tariff.monthlyCzk * 100;
  return (
    <div className={s.order}>
      <div className={s.pick}>
        {payment ?? (
          <>
            <div
              className={s.period}
              role="group"
              aria-label={t("Období platby", "Billing period")}
            >
              {(["monthly", "yearly"] as const).map((v) => (
                <button
                  type="button"
                  key={v}
                  disabled={disabled}
                  aria-pressed={period === v}
                  onClick={() => setPeriod(v)}
                >
                  {v === "monthly"
                    ? t("Měsíčně", "Monthly")
                    : t("Ročně · 2 měsíce zdarma", "Yearly · 2 months free")}
                </button>
              ))}
            </div>
            <fieldset disabled={disabled}>
              <legend>{t("Tarif", "Plan")}</legend>
              {PLANS.map((p) => (
                <label key={p.id} data-selected={plan === p.id}>
                  <input
                    type="radio"
                    name="plan"
                    value={p.id}
                    checked={p.id === plan}
                    onChange={() => setPlan(p.id)}
                  />
                  <span>
                    <b>{p.name}</b>
                    <small>
                      {english
                        ? p.monthlyInvoiceLimit
                          ? p.monthlyInvoiceLimit + " invoices/month"
                          : "Unlimited invoices"
                        : p.features[0]}
                    </small>
                  </span>
                  <span>
                    <b>{money(monthlyPrice(p.id, period) * 100)}</b>
                    <small>{t("měsíčně bez DPH", "per month excl. VAT")}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {yearly && (
              <p>
                {t("Za rok ušetříte", "Annual savings of")}{" "}
                <strong>{money(saving)}</strong>{" "}
                {t(
                  "bez DPH oproti měsíční platbě.",
                  "excl. VAT vs monthly billing.",
                )}
              </p>
            )}
          </>
        )}
      </div>
      <div className={s.bill} aria-live="polite">
        <h3>Splatno {tariff.name}</h3>
        <p>
          {yearly
            ? t("Roční předplatné", "Annual subscription")
            : t("Měsíční předplatné", "Monthly subscription")}
        </p>
        <dl>
          <dt>{t("Cena bez DPH", "Subtotal")}</dt>
          <dd>{money(total.netHalere)}</dd>
          <dt>
            {t("DPH", "VAT")} {VAT_RATE_PERCENT} %
          </dt>
          <dd>{money(total.vatHalere)}</dd>
          <dt>
            {yearly
              ? t("Celkem za rok", "Annual total")
              : t("Celkem za měsíc", "Monthly total")}
          </dt>
          <dd>{money(total.grossHalere)}</dd>
        </dl>
        <div className={s.due}>
          {t("Dnes zaplatíte", "Due today")}
          <strong>{money(immediate ?? 0)}</strong>
        </div>
        {immediate != null ? (
          <p>
            {t("Další období se obnoví automaticky.", "Renews automatically.")}
          </p>
        ) : (
          <TrialDates
            english={!!english}
            amount={money(total.grossHalere)}
            yearly={yearly}
          />
        )}
        {children}
      </div>
    </div>
  );
}

export function Checkout({
  initial,
  close,
  trialHref,
  english,
}: {
  initial: { plan: PlanId; period: BillingPeriod };
  close: () => void;
  trialHref: string;
  english: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState(initial.plan),
    [period, setPeriod] = useState(initial.period);
  const [phase, setPhase] = useState<"order" | "card" | "done">("order");
  const t = (cs: string, en: string) => (english ? en : cs);
  const [decline, setDecline] = useState(false);
  const [failed, setFailed] = useState(false);
  const [verifying, setVerifying] = useState(false);
  useEffect(() => {
    if (!verifying) return;
    const id = window.setTimeout(() => {
      setVerifying(false);
      if (decline) setFailed(true);
      else setPhase("done");
    }, 550);
    return () => window.clearTimeout(id);
  }, [verifying, decline]);
  const demo = process.env.NEXT_PUBLIC_SPLATNO_PREVIEW === "1";
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
    ref.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, [phase]);
  const url = trialHref + "?tarif=" + plan + "&obdobi=" + period;
  return (
    <dialog
      ref={ref}
      className={s.dialog}
      aria-labelledby="order-title"
      onCancel={close}
    >
      <div className={s.bar}>
        <span>
          <RibbonMark size={30} />
          splatno
        </span>
        <button
          type="button"
          onClick={() => {
            setVerifying(false);
            if (phase === "card") setPhase("order");
            else close();
          }}
        >
          <ArrowLeft />
          {phase === "card"
            ? t("Upravit tarif", "Edit plan")
            : t("Zpět na ceník", "Back to pricing")}
        </button>
      </div>
      <div className={s.body}>
        <h2 tabIndex={-1} id="order-title">
          {phase === "done"
            ? t("Ukázka je hotová", "Demo complete")
            : phase === "card"
              ? t("Ověření karty", "Verify card")
              : t("Vaše předplatné", "Your subscription")}
        </h2>
        {phase === "done" ? (
          <div className={s.done}>
            <Check />
            <strong>
              {t("Karta ověřena nanečisto", "Demo card verified")}
            </strong>
            <h3>Splatno {PLANS.find((p) => p.id === plan)?.name}</h3>
            <p>
              {t(
                "Zkušební platba proběhla v simulaci. Žádné peníze jsme nestrhli ani nezaložili předplatné.",
                "Simulation only. No charges or subscription were created.",
              )}
            </p>
            <div className={s.receipt}>
              {period === "yearly"
                ? t("Roční předplatné", "Annual subscription")
                : t("Měsíční předplatné", "Monthly subscription")}
              <b>{t("Zaplaceno 0 Kč", "Paid CZK 0")}</b>
            </div>
            <button className={s.primary} type="button" onClick={close}>
              {t("Zpět na ceník", "Back to pricing")}
            </button>
          </div>
        ) : (
          <Order
            {...{ plan, period, setPlan, setPeriod, english }}
            payment={
              phase === "card" ? (
                <>
                  <div className={s.card}>
                    <Wallet />
                    <h3>{t("Ukázková karta", "Demo card")}</h3>
                    <strong>•••• •••• •••• {decline ? "0002" : "4242"}</strong>
                    <p>
                      {t(
                        "Pouze ukázka. Ve skutečné aplikaci zadáte kartu u Stripe po založení firmy.",
                        "Demo only. In the app, enter your card with Stripe after company setup.",
                      )}
                    </p>
                  </div>
                  <fieldset disabled={verifying}>
                    <legend>{t("Průběh ukázky", "Demo scenario")}</legend>
                    {[false, true].map((f) => (
                      <label key={String(f)} data-selected={decline === f}>
                        <input
                          type="radio"
                          name="scenario"
                          checked={decline === f}
                          onChange={() => {
                            setFailed(false);
                            setDecline(f);
                          }}
                        />
                        <b>
                          {f
                            ? t("Zamítnutá karta", "Declined card")
                            : t("Úspěšné ověření", "Successful verification")}
                        </b>
                        <span>•••• {f ? "0002" : "4242"}</span>
                      </label>
                    ))}
                  </fieldset>
                </>
              ) : undefined
            }
          >
            {phase === "order" ? (
              <>
                <a className={s.primary} href={url}>
                  {t("Pokračovat k registraci", "Continue to registration")} →
                </a>
                <small>
                  <Lock />
                  {t(
                    "Po registraci zadáte kartu na stránce Stripe.",
                    "Card setup via Stripe after registration.",
                  )}
                </small>
                {demo && (
                  <button
                    type="button"
                    className={s.try}
                    onClick={() => {
                      setFailed(false);
                      setDecline(false);
                      setPhase("card");
                    }}
                  >
                    {t("Vyzkoušet platbu nanečisto", "Simulate payment")}
                  </button>
                )}
              </>
            ) : (
              <>
                {failed && (
                  <p role="alert" className={s.failure}>
                    {t(
                      "Ukázková karta byla zamítnuta. Nic se nestrhlo.",
                      "Demo card declined. No charge was made.",
                    )}
                  </p>
                )}
                <button
                  className={s.primary}
                  type="button"
                  disabled={verifying}
                  aria-busy={verifying}
                  onClick={() => {
                    if (failed) {
                      setDecline(false);
                      setFailed(false);
                      ref.current?.scrollTo(0, 0);
                    } else setVerifying(true);
                  }}
                >
                  {verifying
                    ? t("Ověřuji kartu…", "Verifying…")
                    : failed
                      ? t("Použít kartu •••• 4242", "Use card •••• 4242")
                      : t("Simulovat ověření karty", "Simulate verification")}
                </button>
              </>
            )}
          </Order>
        )}
      </div>
    </dialog>
  );
}
