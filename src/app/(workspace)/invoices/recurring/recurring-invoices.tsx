"use client";

import { SaveButton } from "@/components/save-button";
import { PageHeader } from "@/components/layout/page-header";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { apiFetch } from "@/lib/api-client";
import { confirmAction } from "@/lib/confirm-action";
import { formatCzechDate } from "@/lib/display-date";
import { exactMoney } from "@/lib/money-display";
import { useInvalidateWorkspaceData } from "@/lib/workspace-cache";
import {
  intervalName,
  RECURRENCE_INTERVALS,
  type Recurrence,
  type RecurrenceSource,
} from "@/lib/invoice-recurrence";
import s from "./recurring.module.css";

const URL = "/api/invoices/recurring";
const post = <T,>(body: unknown) =>
  apiFetch<T>(
    URL,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    30000,
  );
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Změnu se nepodařilo uložit.";

function Setup({ id, saved }: { id: string; saved: (text: string) => void }) {
  const { data, error, mutate } = useSWR<{ source: RecurrenceSource }>(
    `${URL}?source=${encodeURIComponent(id)}`,
    (url: string) => apiFetch<{ source: RecurrenceSource }>(url),
    { revalidateOnFocus: false },
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  if (error)
    return (
      <section className={s.card} role="alert">
        <p>{message(error)}</p>
        <button type="button" className="btn secondary" onClick={() => void mutate()}>
          Zkusit znovu
        </button>
      </section>
    );
  if (!data) return <p role="status">Načítám fakturu…</p>;
  const { source } = data;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailure("");
    try {
      await post({
        action: "save",
        id,
        interval_months: Number(form.get("interval")),
        next_on: form.get("next_on"),
        due_days: Number(form.get("due_days")),
      });
      saved(`Opakování faktury ${source.number} je uložené.`);
    } catch (cause) {
      setFailure(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={s.card} aria-labelledby="recurring-setup">
      <h2 id="recurring-setup">
        {source.exists ? "Upravit opakování" : "Opakovat fakturu"} {source.number}
      </h2>
      <p>
        {source.customer} · {exactMoney(source.total, source.currency)}. Položky a odběratel zůstanou stejné.
      </p>
      <form className={s.form} onSubmit={(event) => void submit(event)}>
        <label>
          Jak často
          <select name="interval" defaultValue={source.interval_months}>
            {RECURRENCE_INTERVALS.map(([months, title]) => (
              <option key={months} value={months}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Další faktura
          <input type="date" name="next_on" required defaultValue={source.next_on} />
        </label>
        <label>
          Splatnost (dní)
          <input type="number" name="due_days" min={0} max={365} step={1} required defaultValue={source.due_days} />
        </label>
        <div className={s.actions}>
          {/* The form closes once saved; the notice above the list confirms it. */}
          <SaveButton type="submit" disabled={busy} busy={busy} saved={false} label="Uložit opakování" />
          <Link className="btn secondary" href="/invoices/recurring">
            Zrušit
          </Link>
        </div>
      </form>
      {failure && <p role="alert" className={s.error}>{failure}</p>}
    </section>
  );
}

export function RecurringInvoices({ source }: { source?: string }) {
  const router = useRouter();
  const invalidate = useInvalidateWorkspaceData();
  const { data, error, mutate } = useSWR<{ recurrences: Recurrence[]; editable: boolean }>(
    URL,
    (url: string) => apiFetch<{ recurrences: Recurrence[]; editable: boolean }>(url),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState<{ text: string; invoice?: string } | null>(null);

  async function run(row: Recurrence, body: Record<string, unknown>, done: string) {
    if (busy) return;
    setBusy(row.id);
    setFailure("");
    setNotice(null);
    try {
      const result = await post<{ invoice?: { id: string; invoice_number: string } }>({ id: row.id, ...body });
      setNotice(
        result.invoice
          ? { text: `Faktura ${result.invoice.invoice_number} je vystavená. Zákazníkovi ji odešlete z jejího detailu.`, invoice: result.invoice.id }
          : { text: done },
      );
    } catch (cause) {
      setFailure(message(cause));
    } finally {
      setBusy(null);
      void mutate();
      void invalidate();
    }
  }
  async function issue(row: Recurrence) {
    if (row.total === null) return;
    if (
      await confirmAction({
        title: "Vystavit fakturu?",
        description: `${row.customer} · ${exactMoney(row.total, row.currency)} za období ${formatCzechDate(row.next_on)}. Vystaví se s dnešním datem a splatností ${row.due_days} dní. Zákazníkovi se nic neodešle.`,
        confirmLabel: "Vystavit fakturu",
        confirmVariant: "primary",
      })
    )
      await run(row, { action: "issue", period: row.next_on, expected_total: row.total }, "");
  }
  async function skip(row: Recurrence) {
    if (
      await confirmAction({
        title: "Přeskočit toto období?",
        description: `Za ${formatCzechDate(row.next_on)} se zákazníkovi ${row.customer} žádná faktura nevystaví.`,
        confirmLabel: "Přeskočit období",
      })
    )
      await run(row, { action: "skip", period: row.next_on }, "Období je přeskočené.");
  }
  return (
    <div className={s.page}>
      <PageHeader
        title="Opakované faktury"
        essential
        description="V den vystavení na fakturu upozorníme na nástěnce. Sama se nevystaví ani neodešle."
      />
      {source && (
        <Setup
          key={source}
          id={source}
          saved={(text) => {
            setNotice({ text });
            void mutate();
            void invalidate();
            router.replace("/invoices/recurring");
          }}
        />
      )}
      {notice && (
        <p role="status" className={s.notice}>
          {notice.text} {notice.invoice && <Link href={`/invoices/${notice.invoice}`}>Otevřít fakturu</Link>}
        </p>
      )}
      {failure && <p role="alert" className={s.error}>{failure}</p>}
      {error ? (
        <section className={s.card} role="alert">
          <p>{message(error)}</p>
          <button type="button" className="btn secondary" onClick={() => void mutate()}>
            Zkusit znovu
          </button>
        </section>
      ) : !data ? (
        <p role="status">Načítám opakované faktury…</p>
      ) : !data.recurrences.length ? (
        <section className={s.card}>
          <h2>Zatím nic neopakujete</h2>
          <p>Otevřete vystavenou fakturu a v nabídce dalších akcí zvolte Nastavit opakování.</p>
          <Link className="btn secondary" href="/invoices">
            Přejít na faktury
          </Link>
        </section>
      ) : (
        <ul className={s.list}>
          {data.recurrences.map((row) => (
            <li key={row.id} className={s.card} data-due={row.due || undefined}>
              <div className={s.main}>
                <div>
                  <strong>{row.customer}</strong>
                  <small>
                    {intervalName(row.interval_months)} · podle <Link href={`/invoices/${row.source.id}`}>{row.source.number}</Link>
                    {row.last_invoice_id && (
                      <>
                        {" "}
                        · <Link href={`/invoices/${row.last_invoice_id}`}>poslední faktura</Link>
                      </>
                    )}
                  </small>
                </div>
                <div className={s.amount}>
                  <strong>{row.total === null ? "Částku nelze ověřit" : exactMoney(row.total, row.currency)}</strong>
                  <small>
                    {!row.active
                      ? "Pozastaveno"
                      : row.due
                        ? `K vystavení od ${formatCzechDate(row.next_on)}`
                        : `Další ${formatCzechDate(row.next_on)}`}
                  </small>
                </div>
              </div>
              {data.editable && (
                <div className={s.actions}>
                  {row.due && (
                    <button type="button" className="btn primary" disabled={busy !== null || row.total === null} onClick={() => void issue(row)}>
                      {busy === row.id ? "Pracuji…" : "Vystavit fakturu"}
                    </button>
                  )}
                  {row.active && (
                    <button type="button" className="btn secondary" disabled={busy !== null} onClick={() => void skip(row)}>
                      Přeskočit období
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(row, { action: row.active ? "pause" : "resume" }, row.active ? "Opakování je pozastavené." : "Opakování znovu běží.")
                    }
                  >
                    {row.active ? "Pozastavit" : "Obnovit"}
                  </button>
                  <Link className="btn secondary" href={`/invoices/recurring?source=${row.source.id}`}>
                    Upravit
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
