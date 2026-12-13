"use client";
import { useEffect, useRef, useState } from "react";
import { Bank, Check, Mail, RibbonMark } from "./landing-icons";
import "./flow-demo.css";

const cz = [
  [
    "Faktura je venku.",
    "Ateliér Lípa má zaplatit 48 000 Kč do 12. března. Pokud peníze nedorazí, na další den je připravená upomínka.",
  ],
  [
    "Peníze dorazily.",
    "Ve výpisu přibyla příchozí platba. Splatno ji porovná s otevřenými fakturami.",
  ],
  [
    "Částka i symbol sedí.",
    "Částka 48 000 Kč a variabilní symbol 2026108 propojí platbu s fakturou ateliéru.",
  ],
  [
    "Zaplaceno. Hotovo.",
    "Zůstatek faktury je nulový. Splatno ruší plánovanou upomínku a klientovi už nic neposílá.",
  ],
];
const en = [
  [
    "Invoice sent.",
    "Ateliér Lípa owes CZK 48,000 by 12 March. A reminder is scheduled for the following day if the invoice remains unpaid.",
  ],
  [
    "Payment received.",
    "An incoming payment appears on the bank statement. Splatno checks it against open invoices.",
  ],
  [
    "Both details match.",
    "The amount of CZK 48,000 and payment reference 2026108 link the transaction to the studio’s invoice.",
  ],
  [
    "Paid. All done.",
    "The outstanding balance is zero. Splatno cancels the scheduled reminder and the customer receives no extra email.",
  ],
];
export function FlowDemo({ english = false }: { english?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    let frame = 0;
    let previous = -1;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const draw = () => {
      frame = 0;
      const rect = node.getBoundingClientRect();
      if (rect.height === 0) return;
      const p = Math.min(
        1,
        Math.max(
          0,
          (100 - rect.top) /
            Math.max(1, rect.height - node.children[0].clientHeight),
        ),
      );
      const next = p < 0.21 ? 0 : p < 0.48 ? 1 : p < 0.78 ? 2 : 3;
      if (next === previous) return;
      // Only celebrate forward crossings. A restored position is already settled.
      node.dataset.forward = String(previous >= 0 && next > previous);
      previous = next;
      setStep(next);
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const sync = () => {
      setEnabled(!reduced.matches);
      queue();
    };
    const pin = node.querySelector<HTMLElement>(".fd-pin")!;
    const stage = node.querySelector<HTMLElement>(".fd-stage")!;
    const caption = node.querySelector<HTMLElement>(".fd-caption")!;
    // Keep the full sticky travel. Reclaim only empty space below the content.
    const resize = new ResizeObserver(() => {
      const bottom = Math.max(
        stage.offsetTop + stage.offsetHeight,
        caption.offsetTop + caption.offsetHeight,
      );
      node.style.setProperty(
        "--tail",
        Math.max(0, pin.clientHeight - bottom) + "px",
      );
      queue();
    });
    [node, pin, stage, caption].forEach((element) => resize.observe(element));
    sync();
    reduced.addEventListener("change", sync);
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      reduced.removeEventListener("change", sync);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
    };
  }, []);
  const t = (a: string, b: string) => (english ? b : a);
  const story = english ? en : cz;
  const amount = t("48 000 Kč", "CZK 48,000");
  const paid = step === 3;
  const reference = t("VS 2026108", "Ref. 2026108");
  const matched = step >= 2;
  const labels = english
    ? ["Sent", "Payment", "Match", "Paid"]
    : ["Odesláno", "Platba", "Spárování", "Uhrazeno"];
  return (
    <div
      className="flow-demo"
      ref={root}
      data-step={step}
      data-motion-enabled={enabled}
    >
      <div className="fd-pin">
        <div className="fd-caption">
          <ol className="fd-meter">
            {labels.map((text, i) => (
              <li
                key={text}
                aria-current={step === i ? "step" : undefined}
                data-done={step >= i}
              >
                <span>{step > i || paid ? <Check /> : "0" + (i + 1)}</span>{" "}
                {text}
              </li>
            ))}
          </ol>
          <div className="fd-text" key={step}>
            <h3>{story[step][0]}</h3>
            <p>{story[step][1]}</p>
          </div>
          <div className="fd-scroll">
            {paid
              ? t("✓ Případ uzavřen", "✓ Complete")
              : t("↓ Pokračujte posunutím stránky", "↓ Scroll to continue")}
          </div>
        </div>
        <div className="fd-stage">
          {paid && (
            <div className="fd-seal" aria-hidden="true">
              <Check />
            </div>
          )}
          <div className="fd-doc">
            <div className="fd-head">
              <RibbonMark size={26} /> FV 2026–108{" "}
              <span>
                {paid
                  ? t("Zaplaceno", "Paid")
                  : t("Čeká na úhradu", "Awaiting payment")}
              </span>
            </div>
            <div className="fd-person">
              <b>Ateliér Lípa</b>
              <small>{t("Splatnost 12. 3.", "Due 12 Mar")}</small>
            </div>
            <div className="fd-field">
              <small>{t("Celkem", "Total")}</small>
              <strong>{amount}</strong>
            </div>
            <div className="fd-field">
              <small>{t("Variabilní symbol", "Reference")}</small>
              <mark>{reference}</mark>
            </div>
            <div className="fd-out">
              {t("Zbývá uhradit", "Outstanding")}{" "}
              <b>{paid ? t("0 Kč", "CZK 0") : amount}</b>
            </div>
          </div>
          <div className="fd-wire" aria-hidden="true">
            {[0, 1].map((i) => (
              <div key={i}>
                <i />
                {matched && <Check />}
              </div>
            ))}
          </div>
          <div className="fd-bank" aria-hidden={!step}>
            <div className="fd-head">
              <Bank />
              {t("Příchozí platba", "Incoming payment")}
            </div>
            <div className="fd-person">
              <b>Ateliér Lípa</b>
              <small>{t("Přijato 11. 3.", "Received 11 Mar")}</small>
            </div>
            <div className="fd-field">
              <small>{t("Připsáno", "Received")}</small>
              <strong>+{amount}</strong>
            </div>
            <div className="fd-field">
              <small>{t("Variabilní symbol", "Reference")}</small>
              <mark>{reference}</mark>
            </div>
            <div className="fd-out">
              {matched ? (
                <>
                  <Check />
                  {t("Spárováno", "Matched")}
                </>
              ) : (
                t("Hledám fakturu…", "Matching…")
              )}
            </div>
          </div>
          <div className="fd-mail">
            <Mail />
            <span>{t("Upomínka 13. 3.", "Reminder 13 Mar")}</span>
            <b>
              {paid ? t("Zrušena", "Cancelled") : t("Naplánována", "Scheduled")}
            </b>
          </div>
        </div>
      </div>
    </div>
  );
}
