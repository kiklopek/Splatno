"use client";
import { useState } from "react";
import useSWR from "swr";
import { apiFetch, ApiRequestError } from "@/lib/api-client";
import { confirmAction } from "@/lib/confirm-action";
import {
  paymentMinor,
  type Bill,
  type BillPage,
  type Debit,
} from "@/lib/pilot/received";
import { base, endpoint, date, money } from "./bill-display";
import s from "./received.module.css";

type Part = { bill: Bill; amount: string };

export function Allocation({
  org,
  refresh,
  notify,
}: {
  org: string;
  refresh: () => void;
  notify: (text: string) => void;
}) {
  const [expanded, expand] = useState(false);
  const [page, setPage] = useState(1);
  const [debit, choose] = useState<Debit>();
  const [q, search] = useState("");
  const [billPage, go] = useState(1);
  const [parts, setParts] = useState<Part[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const {
    data: debits,
    error: loadError,
    mutate,
  } = useSWR<Debit[]>(
    expanded ? base(org) + "&view=debits&page=" + page : null,
    (url: string) => apiFetch(url),
    { keepPreviousData: false },
  );
  const { data: bills, error: listError } = useSWR<BillPage>(
    expanded && debit
      ? base(org) +
          "&view=bills&" +
          new URLSearchParams({ scope: "open", q, page: String(billPage) })
      : null,
    (url: string) => apiFetch(url),
    { keepPreviousData: false },
  );
  function reset(item?: Debit) {
    choose(item);
    setParts([]);
    setError("");
    search("");
    go(1);
  }
  const entries = parts.map(({ bill, amount }) => {
    try {
      const minor = paymentMinor(amount);
      if (minor <= bill.amount_minor - bill.paid_minor) return minor;
    } catch {
      // Incomplete or invalid amounts disable confirmation.
    }
    return 0;
  });
  const left = (debit?.minor ?? 0) - entries.reduce((a, b) => a + b, 0);
  const gone = debits && !debits.some((d) => d.id === debit?.id);
  const valid =
    debit &&
    debits &&
    !loadError &&
    !gone &&
    left === 0 &&
    entries.length > 0 &&
    entries.every(Boolean);
  function label(d: Debit) {
    return [
      date(d.booked_on),
      d.counterparty_name || "Neznámý příjemce",
      d.variable_symbol ? "VS " + d.variable_symbol : "Bez VS",
      money(d.minor, d.currency),
    ].join(" · ");
  }
  async function save() {
    if (!debit || !valid || busy) return;
    if (
      !(await confirmAction({
        title: "Potvrdit rozdělení platby?",
        description:
          label(debit) +
          " → " +
          parts
            .map(
              ({ bill }, i) =>
                bill.supplier +
                " " +
                bill.document_number +
                " (" +
                money(entries[i], bill.currency) +
                ")",
            )
            .join(", ") +
          ". Jde o zápis již provedené platby. Po vrácení úhrady zůstane pohyb použitý.",
        confirmLabel: "Potvrdit rozdělení",
        confirmVariant: "primary",
      }))
    )
      return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          org,
          state: "allocate",
          entry: debit.id,
          parts: parts.map(({ bill, amount }) => ({
            id: bill.id,
            revision: bill.revision,
            amount,
          })),
        }),
      });
      notify(
        "Platba spárována · " +
          parts.map((p) => p.bill.document_number).join(", "),
      );
      reset();
      setPage(1);
      expand(false);
    } catch (e) {
      setError(
        e instanceof ApiRequestError
          ? e.message
          : "Zápis nelze potvrdit. Zkontrolujte historii faktur.",
      );
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return (
    <details
      className={s.card}
      open={expanded}
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>Ručně spárovat odchozí platbu</summary>
      <p>
        Vyberte pohyb z potvrzeného výpisu. Celou platbu přiřaďte jedné nebo
        více fakturám ve stejné měně. Fakturu můžete uhradit i zčásti.
      </p>
      {loadError && (
        <button onClick={() => mutate()}>Načíst platby znovu</button>
      )}
      {!debit ? (
        <div className={s.stack}>
          {!debits && !loadError && <small>Načítám platby…</small>}
          {debits?.length === 0 && (
            <small>Žádné další nepřiřazené platby.</small>
          )}
          {debits?.slice(0, 20).map((d) => (
            <div key={d.id} className={s.bar}>
              <strong>{label(d)}</strong>
              <button onClick={() => reset(d)}>Vybrat platbu</button>
            </div>
          ))}
          <div className={s.bar}>
            {page > 1 && (
              <button onClick={() => setPage(page - 1)}>Novější platby</button>
            )}
            {debits && debits.length > 20 && (
              <button onClick={() => setPage(page + 1)}>Starší platby</button>
            )}
          </div>
        </div>
      ) : (
        <div className={s.stack}>
          <div className={s.bar}>
            <strong>{label(debit)}</strong>
            <button disabled={busy} onClick={() => reset()}>
              Zrušit výběr
            </button>
          </div>
          {gone && (
            <p role="alert">
              Platba už není v nabídce. Zrušte výběr a ověřte historii.
            </p>
          )}
          {parts.map(({ bill, amount }, i) => (
            <div className={s.bar} key={bill.id}>
              <label>
                {bill.supplier} · {bill.document_number} · nejvýše{" "}
                {money(bill.amount_minor - bill.paid_minor, bill.currency)}
                <input
                  disabled={busy}
                  aria-invalid={!entries[i]}
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) =>
                    setParts(
                      parts.map((part, j) =>
                        j === i ? { bill, amount: e.target.value } : part,
                      ),
                    )
                  }
                />
                {!entries[i] && (
                  <small role="alert">
                    Zadejte kladnou částku do výše zůstatku.
                  </small>
                )}
              </label>
              <button
                disabled={busy}
                onClick={() => setParts(parts.filter((_, j) => i !== j))}
              >
                Odebrat
              </button>
            </div>
          ))}
          <div className={s.bar}>
            <b aria-live="polite">
              {left < 0 ? "Překročeno o" : "Zbývá rozdělit"}{" "}
              {money(Math.abs(left), debit.currency)}
            </b>
            <button
              className={s.primary}
              disabled={busy || !valid}
              onClick={save}
            >
              Spárovat platbu
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <form
            className={s.tools}
            onSubmit={(e) => {
              e.preventDefault();
              search(
                String(new FormData(e.currentTarget).get("q") ?? "").trim(),
              );
              go(1);
            }}
          >
            <input
              name="q"
              maxLength={100}
              aria-label="Hledat otevřené faktury"
              placeholder="Dodavatel nebo číslo"
            />
            <button>Najít fakturu</button>
          </form>
          {listError ? (
            <p role="alert">Faktury nelze načíst.</p>
          ) : !bills ? (
            <p>Načítám faktury…</p>
          ) : !bills.rows.length ? (
            <p>Žádné otevřené faktury.</p>
          ) : (
            bills.rows.map((b) => {
              const balance = b.amount_minor - b.paid_minor;
              const selected = parts.some((part) => part.bill.id === b.id);
              return (
                <div key={b.id} className={s.bar}>
                  <div>
                    {b.supplier} · {b.document_number}
                    <small>
                      {money(balance, b.currency)} · splatnost{" "}
                      {date(b.due_date)}
                      {b.supplier_ico && " · IČO " + b.supplier_ico}
                    </small>
                  </div>
                  <button
                    disabled={
                      busy ||
                      selected ||
                      left <= 0 ||
                      parts.length >= 50 ||
                      b.currency !== debit.currency
                    }
                    onClick={() =>
                      setParts([
                        ...parts,
                        {
                          bill: b,
                          amount: (Math.min(balance, left) / 100).toFixed(2),
                        },
                      ])
                    }
                  >
                    {selected
                      ? "Vybráno"
                      : b.currency !== debit.currency
                        ? "Jiná měna"
                        : "Přiřadit"}
                  </button>
                </div>
              );
            })
          )}
          <div className={s.bar}>
            {billPage > 1 && (
              <button onClick={() => go(billPage - 1)}>
                Předchozí doklady
              </button>
            )}
            {bills && billPage * 25 < bills.total && (
              <button onClick={() => go(billPage + 1)}>Další doklady</button>
            )}
          </div>
        </div>
      )}
    </details>
  );
}
