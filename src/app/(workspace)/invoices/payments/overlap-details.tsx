"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, ApiRequestError } from "@/lib/api-client";
import type { Database } from "@/types/database";
import { paymentDate, paymentMoney } from "./payment-matching-presentation";
import styles from "./payment-matching.module.css";

type Result = {
  items: Database["public"]["Functions"]["statement_overlap_details"]["Returns"];
  more: boolean;
};
const statuses: Record<string, string> = {
  review: "Čeká na kontrolu",
  matched: "Přiřazeno",
  split: "Rozděleno",
  unmatched: "Bez přiřazení",
  ambiguous: "Nejasná shoda",
};
// Scoped CSV ukládá místo ID banky hash csv1-… (účet + měna + původní ID).
// Celý hash by vypadal jako číslo transakce a k porovnání s výpisem nepomůže.
// Původní ID je v účetním exportu; tady stačí zkrácená reference.
function MovementId({ value }: { value: string | null }) {
  if (!value) return <>Neuvedeno</>;
  if (/^csv1-[0-9a-f]{64}$/.test(value))
    return (
      <span title={value}>
        Pohyb z CSV · interní reference {value.slice(5, 13)}…
      </span>
    );
  return <>{value}</>;
}

export function OverlapDetails({ entryId }: { entryId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<Result>(
      "/api/payments/imports/overlap?entry_id=" + encodeURIComponent(entryId),
      { signal: controller.signal, cache: "no-store" },
    )
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof ApiRequestError
              ? reason.message
              : "Porovnání se nepodařilo načíst.",
          );
      });
    return () => controller.abort();
  }, [entryId, attempt]);
  return (
    <section className={styles.proposalDetails} aria-label="Podobné pohyby">
      <strong>Podobné pohyby</strong>
      {error ? (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Zkusit znovu
          </button>
        </p>
      ) : !result ? (
        <p role="status">Načítám pohyby…</p>
      ) : (
        <>
          {!result.items.length && (
            <p>
              Žádný podobný pohyb už není v přehledu. Před potvrzením ověřte
              originál výpisu.
            </p>
          )}
          {result.items.map((row, index) => (
            <dl key={index}>
              <dt>ID pohybu</dt>
              <dd>
                <MovementId value={row.external_id} />
              </dd>
              <dt>Datum</dt>
              <dd>{paymentDate(row.booked_on)}</dd>
              <dt>Částka</dt>
              <dd>{paymentMoney(row.amount, row.currency)}</dd>
              <dt>VS</dt>
              <dd>{row.variable_symbol || "—"}</dd>
              <dt>Účet protistrany</dt>
              <dd>{row.counterparty_account || "—"}</dd>
              <dt>Stav</dt>
              <dd>{statuses[row.match_status] ?? "Ke kontrole"}</dd>
              {row.invoice_id && (
                <>
                  <dt>Faktura</dt>
                  <dd>
                    <Link href={"/invoices/" + row.invoice_id} prefetch={false}>
                      {row.invoice_number || "Otevřít fakturu"}
                    </Link>
                  </dd>
                </>
              )}
            </dl>
          ))}
          {result.more && (
            <p>Zobrazeno prvních 5 pohybů. Další ověřte ve výpisech.</p>
          )}
        </>
      )}
    </section>
  );
}
