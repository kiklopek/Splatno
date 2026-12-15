"use client";
import { statementProblem } from "@/lib/bank-formats/preflight";

import { useState } from "react";
import {
  csvSource,
  columns,
  keys,
  required,
  mappedCsv,
  type Mapping,
} from "@/lib/bank-formats/mapped-csv";
import { parseStatementCsv } from "@/lib/payment-import";
import s from "./bank-csv.module.css";
type Source = ReturnType<typeof csvSource>;
export function BankCsv({
  upload,
  disabled,
}: {
  upload: (file: File, layout: string) => void;
  disabled: boolean;
}) {
  const [file, setFile] = useState<File>();
  const [line, setLine] = useState(1);
  const [source, setSource] = useState<Source>();
  const [map, setMap] = useState<Mapping>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<{
    layout: string;
    count: number;
    skipped: number;
    example: string;
  }>();
  function clear() {
    setError("");
    setReview(undefined);
  }
  async function inspect(check: boolean) {
    if (!file || busy) return;
    clear();
    setBusy(true);
    try {
      if (file.size > 5 * 1024 * 1024) throw Error("Soubor je větší než 5 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const problem = statementProblem(bytes);
      if (problem) throw Error(problem);
      if (!check) {
        const next = csvSource(bytes, line);
        setSource(next);
        setMap(next.map);
        return;
      }
      const rows = parseStatementCsv(mappedCsv(bytes, line, map));
      const failed = rows.find((x) => x.disposition === "error");
      if (failed)
        throw Error("Pohyb " + (failed.line - 1) + " – " + failed.reason);
      const payments = rows.flatMap((x) => (x.payment ? [x.payment] : []));
      const first = payments[0];
      if (!first) throw Error("Ve výpisu nejsou žádné příjmy.");
      setReview({
        layout: JSON.stringify({ headerLine: line, map }),
        count: payments.length,
        skipped: rows.length - payments.length,
        example: [
          first.booked_on,
          first.amount.toLocaleString("cs-CZ") + " " + first.currency,
          "VS " + (first.variable_symbol || "chybí"),
        ].join(" · "),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Výpis se nepodařilo načíst.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className={s.panel}>
      <summary>Jiný formát CSV? Přiřadit sloupce</summary>
      <p>
        Vyberte export jedné banky a jednoho účtu. Kontrola proběhne v
        prohlížeči. Soubor se uloží až při odeslání ke kontrole.
      </p>
      <fieldset disabled={disabled || busy}>
        <label>
          Výpis CSV
          <input
            type="file"
            accept=".csv,.txt,.tsv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0]);
              setSource(undefined);
              clear();
            }}
          />
        </label>
        <label>
          Číslo řádku s názvy sloupců
          <input
            type="number"
            min={1}
            max={50}
            value={line || ""}
            onChange={(e) => {
              setLine(Number(e.target.value));
              setSource(undefined);
              clear();
            }}
          />
        </label>
        <button
          type="button"
          className="btn"
          disabled={!file}
          onClick={() => void inspect(false)}
        >
          Načíst sloupce
        </button>
        {source && (
          <>
            <p>
              {source.encoding.toUpperCase()} · {source.rows.length} pohybů.
              Hvězdička označuje povinná pole.
            </p>
            <div className={s.grid}>
              {keys.map((k) => (
                <label key={k}>
                  {columns[k]}
                  {required.includes(k) ? " *" : ""}
                  <select
                    value={map[k] ?? ""}
                    onChange={(e) => {
                      clear();
                      const next = { ...map };
                      if (e.target.value === "") delete next[k];
                      else next[k] = Number(e.target.value);
                      setMap(next);
                    }}
                  >
                    <option value="">
                      {required.includes(k) ? "Vyberte sloupec" : "Nepoužít"}
                    </option>
                    {source.headers.map((h, i) => (
                      <option value={i} key={i}>
                        {i + 1}. {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p>
              U výpisu s kladnými částkami výdajů přiřaďte i směr platby. Jinak
              budou kladné částky považované za příjmy.
            </p>
            <button
              type="button"
              className="btn"
              onClick={() => void inspect(true)}
            >
              Zkontrolovat pohyby
            </button>
          </>
        )}
        {review && file && (
          <div role="status">
            <p>
              Příjmy {review.count} · přeskočeno {review.skipped}
              <br />
              První příjem · {review.example}
            </p>
            <p>Přiřazené CSV vždy vyžaduje ruční kontrolu shod.</p>
            <button
              type="button"
              className="btn primary"
              onClick={() => upload(file, review.layout)}
            >
              Odeslat ke kontrole
            </button>
          </div>
        )}
      </fieldset>
      {busy && <p role="status">Čtu výpis…</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
