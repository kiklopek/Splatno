"use client";
import Image from "next/image";
import { useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import { Chart, FileText, Bell, RibbonMark, Check } from "./landing-icons";
import s from "./product-tour.module.css";

export function ProductTour({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const en = locale === "en";
  const [tab, setTab] = useState(0);
  const [paused, setPaused] = useState(false);
  const sections = [
    [
      en ? "Receivables" : "Pohledávky",
      en
        ? "See which invoices are overdue and which payments need review."
        : "Hned vidíte, kdo je po splatnosti a které platby potřebují kontrolu.",
    ],
    [
      t.landing.dash.incomeTitle,
      en
        ? "Compare paid, outstanding and late invoices across the year."
        : "Porovnejte, kolik peněz přišlo a kolik ještě čeká na úhradu.",
    ],
    [
      t.landing.dash.nav.reminders,
      en
        ? "Try pausing the next reminder when a customer calls."
        : "Zavolal zákazník, že zaplatí v pátek? Zkuste pozastavit další e-mail.",
    ],
  ];
  return (
    <div className={s.showcase}>
      <div>
        <h2>
          {en
            ? "Know what to follow up on."
            : "Kterou fakturu řešit jako první?"}
        </h2>
        <div role="group" aria-label={en ? "Explore Splatno" : "Ukázky funkcí"}>
          {sections.map(([title, text], i) => (
            <button
              type="button"
              key={title}
              aria-pressed={i === tab}
              aria-controls="sample-panel"
              onClick={() => setTab(i)}
            >
              <b>{title}</b>
              <span>{text}</span>
            </button>
          ))}
        </div>
      </div>
      <div className={s.surface} id="sample-panel">
        <div className={s.top}>
          <RibbonMark size={24} />
          <b>splatno</b>
          <small>{en ? "Sample data" : "Ukázková data"}</small>
        </div>
        <div className={s.window} key={tab}>
          {tab === 0 ? (
            <>
              <h3>
                <FileText />
                {t.landing.attention.cardTitle} · 3
              </h3>
              {children}
            </>
          ) : tab === 1 ? (
            <>
              <h3>
                <Chart />
                {t.landing.dash.incomeTitle}
              </h3>
              <div className={s.graph}>
                <Image
                  src="/landing/income.png"
                  width={780}
                  height={250}
                  alt={
                    en
                      ? "Invoice amounts by month, with the highest paid volume in November. Czech dashboard preview."
                      : "Zaplacené faktury, pohledávky a částky po splatnosti. Nejvíc úhrad přišlo v listopadu."
                  }
                  unoptimized
                />
              </div>
              <p>
                {en
                  ? "November had the highest paid volume."
                  : "Nejvíc peněz z faktur přišlo v listopadu."}
              </p>
            </>
          ) : (
            <>
              <h3>
                <Bell />
                {t.landing.dash.nav.reminders}
              </h3>
              <div className={s.reminder}>
                <div>
                  <b>ACME s.r.o.</b>
                  <p>FV-2026-0012 · {en ? "CZK 125,000" : "125 000 Kč"}</p>
                </div>
                <button type="button" onClick={() => setPaused((v) => !v)}>
                  {paused
                    ? en
                      ? "Resume"
                      : "Obnovit"
                    : en
                      ? "Pause"
                      : "Pozastavit"}
                </button>
              </div>
              <div className={s.path}>
                <span>
                  <Check />
                  {en ? "12 Mar · Invoice due" : "12. 3. · Splatnost faktury"}
                </span>
                <b role="status">
                  {paused
                    ? en
                      ? "Paused · No reminder will be sent"
                      : "Pozastaveno · E-mail se neodešle"
                    : en
                      ? "13 Mar · First reminder scheduled"
                      : "13. 3. · Naplánovaná první upomínka"}
                </b>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
