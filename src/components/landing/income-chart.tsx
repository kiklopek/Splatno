import { useState } from "react";
import { useI18n } from "@/i18n/client";
import { formatCzk } from "@/i18n/format";
import { Chart } from "./landing-icons";
import s from "./income-chart.module.css";

// Illustrative monthly amounts in CZK, ordered from January to December.
const months = [
  [215000, 108000, 24000],
  [326000, 138000, 17000],
  [268000, 92000, 0],
  [413000, 105000, 22000],
  [237000, 156000, 32000],
  [310000, 74000, 58000],
  [198000, 110000, 0],
  [384000, 139000, 28000],
  [257000, 88000, 41000],
  [448000, 126000, 36000],
  [566000, 148000, 19000],
  [295000, 119000, 17000],
];
const tick = 250000;
const max =
  tick *
  Math.ceil(
    Math.max(...months.map((m) => m.reduce((a, b) => a + b, 0))) / tick,
  );

export function IncomeChart() {
  const { locale, t } = useI18n();
  const en = locale === "en";
  const [range, setRange] = useState(12);
  const [active, setActive] = useState(10);
  const { incomeTitle, legend } = t.landing.dash;
  const series = [legend.paid, legend.waiting, legend.overdue];
  const dateLabel = new Intl.DateTimeFormat(en ? "en-GB" : "cs-CZ", {
    month: "long",
  });
  const name = (m: number) => dateLabel.format(new Date(2026, m, 1));
  const money = (n: number) => formatCzk(locale, n);
  const first = months.length - range;
  return (
    <div className={s.chart}>
      <div className={s.head}>
        <h3>
          <Chart />
          {incomeTitle}
        </h3>
        <select
          aria-label={en ? "Time period" : "Období grafu"}
          value={range}
          onChange={(event) => {
            const n = Number(event.target.value);
            setRange(n);
            setActive((i) => (i < months.length - n ? months.length - 1 : i));
          }}
        >
          {[12, 6, 3].map((n) => (
            <option key={n} value={n}>
              {en ? n + " months" : n + (n === 3 ? " měsíce" : " měsíců")}
            </option>
          ))}
        </select>
      </div>
      <div className={s.plot}>
        {Array.from({ length: max / tick + 1 }, (_, i) => (
          <div
            className={s.line}
            key={i}
            style={{ bottom: ((i * tick) / max) * 100 + "%" }}
            aria-hidden="true"
          >
            <small>
              {i === 0 ? 0 : (i * tick) / 1000 + (en ? "k" : " tis.")}
            </small>
          </div>
        ))}
        {months.slice(first).map((parts, i) => {
          const m = first + i;
          const label = name(m);
          return (
            <button
              type="button"
              className={s.month}
              key={m}
              aria-pressed={m === active}
              aria-label={[
                label,
                ...parts.map((n, j) => series[j] + " " + money(n)),
              ].join(", ")}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setActive(m);
              }}
              onFocus={() => setActive(m)}
              onClick={() => setActive(m)}
            >
              <span className={s.bar}>
                {parts.map((n, j) => (
                  <i key={j} style={{ height: (n / max) * 100 + "%" }} />
                ))}
              </span>
              <small data-sparse={range === 12 && i % 2 === 1}>
                {!en && m === 6 ? "Čvc" : label.slice(0, 3)}
              </small>
            </button>
          );
        })}
      </div>
      <div className={s.summary} aria-live="polite">
        <strong>{name(active)} 2026</strong>
        <dl>
          {series.map((label, j) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{money(months[active][j])}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
