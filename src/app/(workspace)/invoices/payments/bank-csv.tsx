"use client";
import { statementProblem } from "@/lib/bank-formats/preflight";

import { useState } from "react";
import { canonicalAccount } from "@/lib/bank-accounts";
import { readFioCsvPreamble } from "@/lib/bank-formats/fio-csv";
import {
  csvSource,
  decodeStatement,
  columns,
  keys,
  requiredFields,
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
  const [accounts, setAccounts] = useState<string[]>();
  const [account, setAccount] = useState("");
  const [accountError, setAccountError] = useState(false);
  const [loading, setLoading] = useState(false);
  async function loadAccounts() {
    if (loading || accounts) return;
    setLoading(true);
    setAccountError(false);
    try {
      const response = await fetch("/api/payments/imports?accounts=1", {
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.accounts)) throw Error();
      setAccounts(data.accounts);
    } catch {
      setAccountError(true);
    } finally {
      setLoading(false);
    }
  }
  const [file, setFile] = useState<File>();
  const [line, setLine] = useState(1);
  const [source, setSource] = useState<Source>();
  const [map, setMap] = useState<Mapping>({});
  const [split, setSplit] = useState(false);
  const required = requiredFields(split);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [review, setReview] = useState<{
    layout: string;
    count: number;
    skipped: number;
    example: string;
  }>();
  function clear() {
    setError("");
    setNotice("");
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
        // Fio CSV nese vlastní účet a řádek se sloupci v hlavičce souboru.
        const fio = readFioCsvPreamble(decodeStatement(bytes).text);
        const headerLine = fio && line === 1 ? fio.headerLine : line;
        if (headerLine !== line) setLine(headerLine);
        if (fio) {
          const own = accounts?.find((a) => canonicalAccount(a) === fio.account);
          if (own) setAccount(own);
          else
            setNotice(
              "Výpis uvádí účet " +
                fio.account +
                ", který není mezi účty firmy. Doplňte ho v Nastavení, jinak se výpis nespáruje s účtem.",
            );
        }
        const next = csvSource(bytes, headerLine);
        setSource(next);
        setSplit(next.split);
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
        layout: JSON.stringify({ headerLine: line, map, account }),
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
    <details
      className={s.panel}
      onToggle={(event) => {
        if (event.currentTarget.open) void loadAccounts();
      }}
    >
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
              setAccount("");
              setSource(undefined);
              clear();
            }}
          />
        </label>
        {loading && <p role="status">Načítám účty firmy…</p>}
        {accountError && (
          <p role="alert">
            Účty nelze načíst.{" "}
            <button type="button" onClick={() => void loadAccounts()}>
              Zkusit znovu
            </button>
          </p>
        )}
        {!!accounts?.length && (
          <label>
            Vlastní účet výpisu
            <select
              value={account}
              onChange={(event) => {
                setAccount(event.target.value);
                clear();
              }}
            >
              <option value="">Bez rozlišení účtu</option>
              {accounts.map((value) => (
                <option value={value} key={value}>
                  {value}
                </option>
              ))}
            </select>
            <small>
              Vyberte účet uvedený na výpisu. Stejná ID z jiných účtů se tím
              odliší.
            </small>
          </label>
        )}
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
            <label>
              Rozložení částek
              <select
                value={split ? "split" : "single"}
                disabled={source.split}
                onChange={(e) => {
                  clear();
                  const separate = e.target.value === "split";
                  setSplit(separate);
                  const next = { ...map };
                  delete next.credit;
                  delete next.debit;
                  delete next.amount;
                  if (!separate && source.map.amount !== undefined)
                    next.amount = source.map.amount;
                  setMap(next);
                }}
              >
                <option value="single">Jeden sloupec s částkou</option>
                <option value="split">Příjem a výdaj zvlášť</option>
              </select>
            </label>
            <div className={s.grid}>
              {keys
                .filter((k) =>
                  split ? k !== "amount" : k !== "credit" && k !== "debit",
                )
                .map((k) => (
                  <label key={k}>
                    {columns[k]}
                    {required.includes(k) ? " *" : ""}
                    <select
                      value={map[k] ?? ""}
                      disabled={
                        (k === "direction" ||
                          k === "debit" ||
                          k === "credit") &&
                        source.map[k] !== undefined
                      }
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
              {split
                ? "Výdaje přeskočíme bez ohledu na znaménko. U každého pohybu ponechte druhý sloupec prázdný nebo nulový."
                : "U výpisu s kladnými částkami výdajů přiřaďte i směr platby. Jinak budou kladné částky považované za příjmy."}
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
              Účet · {account || "bez rozlišení"}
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
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
