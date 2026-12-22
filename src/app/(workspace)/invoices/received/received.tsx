"use client";
import { SuccessMark } from "@/components/success-mark";
import { useBrief, withLeaving } from "@/lib/use-brief";
import { PageHeader } from "@/components/layout/page-header";
import { ActionButton } from "@/components/action-button";
import { useEffect, useRef, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import Link from "next/link";
import { confirmAction } from "@/lib/confirm-action";
import { validateDocumentMetadata } from "@/lib/document-validation";
import { apiFetch, ApiRequestError } from "@/lib/api-client";
import {
  fromIsdoc,
  type Bill,
  type Outgoing,
  type BillEvent,
  type BillPage,
} from "@/lib/pilot/received";
import { Allocation } from "./allocation";
import { base, endpoint, date, money } from "./bill-display";
import s from "./received.module.css";

const scopes = {
  open: "Otevřené",
  overdue: "Po splatnosti",
  settled: "Uhrazené",
  cancelled: "Vyřazené",
  all: "Vše",
};
const actions = {
  create: "Přidat fakturu",
  edit: "Upravit údaje",
  payment: "Zapsat úhradu",
  settled: "Označit jako uhrazené",
  cancelled: "Vyřadit",
  open: "Znovu otevřít",
  reverse: "Vrátit poslední úhradu",
};
const events = {
  create: "Přidáno",
  edit: "Upraveno",
  bank: "Spárováno s výpisem",
  payment: "Úhrada",
  settled: "Doplaceno",
  cancelled: "Vyřazeno",
  open: "Znovu otevřeno",
  reverse: "Úhrada vrácena",
};
type Props = {
  initialBill?: Bill;
  initialMessage?: string;
  org: string;
  ico: string;
  editable: boolean;
  query: string;
};
type Draft = {
  supplierIco?: string;
  vs?: string;
  notice?: string;
  name: string;
  number: string;
  amount: string;
  due: string;
  currency: string;
};
type Selection = { bill: Bill; draft?: never } | { bill?: never; draft: Draft };
function History({ org, bill }: { org: string; bill: Bill }) {
  const [page, setPage] = useState(1);
  const { data, error, mutate } = useSWR<BillEvent[]>(
    base(org) + "&view=history&id=" + bill.id + "&page=" + page,
    (url: string) => apiFetch<BillEvent[]>(url),
    { keepPreviousData: false },
  );
  if (error)
    return <button onClick={() => mutate()}>Načíst historii znovu</button>;
  if (!data) return <p>Načítám historii…</p>;
  return (
    <section className={s.stack}>
      <h3>Historie změn</h3>
      {data.map(({ revision, action, recorded_at, snapshot: b }) => (
        <div key={revision} className={s.entry}>
          <b>{events[action]}</b> ·{" "}
          {new Date(recorded_at).toLocaleString("cs-CZ", {
            timeZone: "Europe/Prague",
          })}
          <small>
            {b.supplier} · {b.document_number} · splatnost {date(b.due_date)}
          </small>
          <small>
            {b.bank_date && (
              <>
                Výpis {date(b.bank_date)}
                {b.bank_vs && " · VS " + b.bank_vs}
                {b.bank_minor && " · " + money(b.bank_minor, b.currency)} ·{" "}
              </>
            )}
            Uhrazeno {money(b.paid_minor, b.currency)} z{" "}
            {money(b.amount_minor, b.currency)}
          </small>
        </div>
      ))}
      <div className={s.bar}>
        {page > 1 && <button onClick={() => setPage(page - 1)}>Novější</button>}
        {(data.at(-1)?.revision ?? 0) > 1 && (
          <button onClick={() => setPage(page + 1)}>Starší</button>
        )}
      </div>
    </section>
  );
}

function Detail({
  selection,
  org,
  editable,
  close,
  saved,
}: {
  selection: Selection;
  org: string;
  editable: boolean;
  close: () => void;
  saved: (message: string) => void;
}) {
  const { bill, draft } = selection;
  const [action, setAction] = useState<keyof typeof actions | null>(
    bill ? null : "create",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const remaining = bill ? bill.amount_minor - bill.paid_minor : 0;
  const options: (keyof typeof actions)[] = !bill
    ? []
    : bill.state !== "open"
      ? ["open"]
      : [
          "payment",
          "settled",
          ...(bill.paid_minor
            ? (["reverse"] as const)
            : (["edit", "cancelled"] as const)),
        ];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy || !editable) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...fields,
          org,
          id: bill?.id ?? crypto.randomUUID(),
          revision: bill?.revision ?? 0,
          state: action === "create" ? "open" : action,
        }),
      });
      saved((bill?.document_number ?? fields.number) + " · " + events[action]);
    } catch (e) {
      setError(
        e instanceof ApiRequestError
          ? e.message
          : "Uložení nelze potvrdit. Před opakováním zkontrolujte seznam.",
      );
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={modal}
      className={s.modal}
      aria-labelledby="bill-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className={s.stack}>
        <div className={s.bar}>
          <h2 id="bill-title">
            {bill?.document_number ?? "Nová přijatá faktura"}
          </h2>
          <button disabled={busy} onClick={close}>
            Zavřít
          </button>
        </div>
        {bill && (
          <div className={s.summary}>
            <strong>{bill.supplier}</strong>
            {bill.variable_symbol && <small>VS {bill.variable_symbol}</small>}
            <small>
              Splatnost {date(bill.due_date)} · {scopes[bill.state]}
            </small>
            <p>
              Uhrazeno {money(bill.paid_minor, bill.currency)} z{" "}
              {money(bill.amount_minor, bill.currency)}
            </p>
            {bill.state === "open" && (
              <b>Zbývá {money(remaining, bill.currency)}</b>
            )}
          </div>
        )}
        {!action && editable && (
          <div className={s.tools}>
            {options.map((key, i) => (
              <button
                key={key}
                className={i === 0 ? s.primary : undefined}
                onClick={() => setAction(key)}
              >
                {actions[key]}
              </button>
            ))}
          </div>
        )}
        {action && (
          <form className={s.stack} onSubmit={submit}>
            {(action === "create" || action === "edit") && (
              <>
                <label>
                  Dodavatel
                  <input
                    required
                    name="name"
                    maxLength={150}
                    defaultValue={bill?.supplier ?? draft?.name}
                  />
                </label>
                <label>
                  IČO dodavatele (nepovinné)
                  <input
                    name="supplierIco"
                    inputMode="numeric"
                    pattern="[0-9]{8}"
                    maxLength={8}
                    defaultValue={
                      bill?.supplier_ico ?? draft?.supplierIco ?? ""
                    }
                  />
                  <small>
                    S IČO rozpoznáme stejný doklad i pod jiným názvem
                    dodavatele.
                  </small>
                </label>
                {draft?.notice && <p role="status">{draft.notice}</p>}
                <div className={s.fields}>
                  <label>
                    Variabilní symbol
                    <input
                      name="vs"
                      inputMode="numeric"
                      pattern="[0-9]{0,10}"
                      maxLength={10}
                      defaultValue={bill?.variable_symbol ?? draft?.vs ?? ""}
                    />
                  </label>
                  <label>
                    Číslo faktury
                    <input
                      required
                      name="number"
                      maxLength={80}
                      defaultValue={bill?.document_number ?? draft?.number}
                    />
                  </label>
                  <label>
                    Splatnost
                    <input
                      required
                      name="due"
                      type="date"
                      defaultValue={bill?.due_date ?? draft?.due}
                    />
                  </label>
                  <label>
                    Částka k úhradě
                    <input
                      required
                      name="amount"
                      inputMode="decimal"
                      defaultValue={
                        bill
                          ? (bill.amount_minor / 100).toFixed(2)
                          : draft?.amount
                      }
                    />
                  </label>
                  <label>
                    Měna
                    <input
                      required
                      name="currency"
                      maxLength={3}
                      defaultValue={bill?.currency ?? draft?.currency}
                    />
                  </label>
                </div>
                <small>
                  Před uložením zkontrolujte údaje. Doklad se zahrne do výhledu
                  výdajů.
                </small>
              </>
            )}
            {action === "payment" && bill && (
              <label>
                Výše úhrady ({bill.currency})
                <input
                  name="amount"
                  inputMode="decimal"
                  required
                  placeholder="0,00"
                />
              </label>
            )}
            {action === "cancelled" && (
              <p>Faktura zmizí z výhledu. Najdete ji mezi vyřazenými.</p>
            )}
            {action === "open" && (
              <p>
                Obnovíte stav před uzavřením faktury včetně předchozích
                částečných úhrad.
              </p>
            )}
            {action === "reverse" && (
              <p>
                Poslední zapsaná úhrada se znovu započítá do částky k úhradě.
              </p>
            )}
            {action === "settled" && bill && (
              <p>Zapsat úhradu {money(remaining, bill.currency)}?</p>
            )}
            <small>
              Změna upraví pouze evidenci. Bankovní převod neproběhne.
            </small>
            {error && <p role="alert">{error}</p>}
            <div className={s.tools}>
              <button className={s.primary} disabled={busy} type="submit">
                {busy
                  ? "Ukládám…"
                  : action === "edit"
                    ? "Uložit změny"
                    : actions[action]}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError("");
                  if (bill) setAction(null);
                  else close();
                }}
              >
                Zrušit
              </button>
            </div>
          </form>
        )}
        {bill && !action && <History org={org} bill={bill} />}
      </div>
    </dialog>
  );
}

async function uploadDocument(file: File, org: string) {
  const invalid = validateDocumentMetadata(file.type, file.size);
  if (invalid) throw Error(invalid);
  const post = (body: object) => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const { path, token } = await apiFetch<{ path: string; token: string }>(
    "/api/invoices/upload",
    post({ name: file.name, mime: file.type, size: file.size }),
  );
  if (!path.startsWith(org + "/"))
    throw Error("Firma se změnila. Obnovte stránku.");
  const { createClient } = await import("@/lib/supabase-browser");
  const { error } = await createClient()
    .storage.from("invoice-documents")
    .uploadToSignedUrl(path, token, file, { contentType: file.type });
  if (error) throw Error("Dokument se nepodařilo nahrát.");
  await apiFetch("/api/invoices/upload/verify", post({ path }));
  return (
    await apiFetch<{ draft: Draft }>(
      "/api/invoices/extract",
      post({ path, receivedOrg: org }),
      65000,
    )
  ).draft;
}

export function Received({
  org,
  ico,
  editable,
  query,
  initialBill,
  initialMessage,
}: Props) {
  const [scope, setScope] = useState("open");
  const [q, setQ] = useState(query);
  const [page, setPage] = useState(1);
  const [selection, select] = useState<Selection | null>(
    initialBill ? { bill: initialBill } : null,
  );
  const [message, setMessage] = useState(initialMessage ?? "");
  function closeDetail() {
    select(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("bill")) {
      url.searchParams.delete("bill");
      window.history.replaceState(null, "", url);
    }
  }
  const file = useRef<HTMLInputElement>(null);
  const { mutate } = useSWRConfig();
  const { data, error, isValidating } = useSWR<BillPage>(
    base(org) +
      "&view=bills&" +
      new URLSearchParams({ scope, q, page: String(page) }),
    (url) => apiFetch(url),
    { keepPreviousData: false },
  );
  const [busy, setBusy] = useState(false);
  const { data: matches, error: matchError } = useSWR<Outgoing[]>(
    editable ? base(org) + "&view=outgoing" : null,
    (url: string) => apiFetch<Outgoing[]>(url),
    { keepPreviousData: false },
  );
  // Display only: a paired row stays a moment to show the result, then goes.
  const [paired, showPaired] = useBrief<{ row: Outgoing; index: number }>();
  const matchRows = matches && withLeaving(matches, paired, (row) => row.entry_id);
  async function pair(row: Outgoing) {
    if (
      busy ||
      !(await confirmAction({
        title: "Potvrdit úhradu jedné faktury?",
        description:
          row.supplier +
          " · " +
          row.document_number +
          " · " +
          money(row.amount_minor, row.currency) +
          " · " +
          date(row.booked_on) +
          " · VS " +
          row.variable_symbol +
          ". Faktura se označí jako uhrazená. Bankovní převod neproběhne.",
        confirmLabel: "Spárovat",
        confirmVariant: "primary",
      }))
    )
      return;
    setBusy(true);
    try {
      await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          org,
          id: row.id,
          entry: row.entry_id,
          revision: row.revision,
          state: "bank",
        }),
      });
      showPaired({ row, index: Math.max(0, matches?.findIndex((item) => item.entry_id === row.entry_id) ?? 0) }, 1400);
      setMessage("Spárováno · " + row.document_number);
    } catch (e) {
      setMessage(
        e instanceof ApiRequestError
          ? e.message
          : "Zápis nelze potvrdit. Zkontrolujte historii faktury.",
      );
    } finally {
      setBusy(false);
      refresh();
    }
  }
  async function read(input: File) {
    setMessage("");
    try {
      if (!/\.(isdoc|xml)$/i.test(input.name)) {
        setBusy(true);
        setMessage("Načítám dokument a ověřuji odběratele…");
        const draft = await uploadDocument(input, org);
        setMessage("");
        select({ draft });
        return;
      }
      if (input.size > 2000000) throw Error("Soubor je větší než 2 MB.");
      const xml = new TextDecoder("utf-8", { fatal: true }).decode(
        await input.arrayBuffer(),
      );
      select({ draft: fromIsdoc(xml, ico) });
    } catch (e) {
      setMessage(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Soubor nelze přečíst. Vyberte ISDOC v UTF-8.",
      );
    } finally {
      setBusy(false);
    }
  }
  function refresh() {
    void mutate(
      (key) =>
        typeof key === "string" &&
        (key === base(org) || key.startsWith(base(org) + "&")),
      undefined,
      { revalidate: true },
    );
  }
  return (
    <section className={s.root}>
      <PageHeader
        title="Přijaté faktury"
        actions={editable && (
          <>
            <input
              hidden
              ref={file}
              type="file"
              accept=".isdoc,.xml,.pdf,.png,.jpg,.jpeg,.webp"
              onChange={(event) => {
                const f = event.target.files?.[0];
                event.target.value = "";
                if (f) void read(f);
              }}
            />
            <ActionButton
              icon="upload"
              label="Načíst PDF, sken nebo ISDOC"
              short="Načíst soubor"
              disabled={busy}
              onClick={() => file.current?.click()}
            />
            <ActionButton
              icon="plus"
              label="Přidat fakturu"
              variant="primary"
              keepText
              disabled={busy}
              onClick={() =>
                select({
                  draft: {
                    name: "",
                    number: "",
                    amount: "",
                    due: "",
                    currency: "CZK",
                  },
                })
              }
            />
          </>
        )}
      />
      {editable && (
        <Allocation org={org} refresh={refresh} notify={setMessage} />
      )}
      {matchError ? (
        <p role="alert">Shody s výpisy nelze ověřit. Obnovte seznam.</p>
      ) : (
        matches && matchRows && (
          <details className={s.card} open={matchRows.length > 0}>
            <summary>
              Shody s odchozími platbami (
              {matches.length === 50 ? "50+" : matches.length})
            </summary>
            <p>
              Musí souhlasit dodavatel, VS, měna a celá částka.{" "}
              <Link href="/invoices/payments">Nahrát výpis →</Link>
            </p>
            {matchRows.map((row) => (
              <div key={row.entry_id} className={s.bar} data-paired={row === paired?.row || undefined}>
                <div>
                  <strong>
                    {row.supplier} · {row.document_number}
                  </strong>
                  <small>
                    {date(row.booked_on)} · VS {row.variable_symbol} ·{" "}
                    {money(row.amount_minor, row.currency)}
                  </small>
                </div>
                <Link
                  href={{
                    pathname: "/invoices/received",
                    query: { bill: row.id },
                  }}
                >
                  Detail faktury
                </Link>
                {row === paired?.row ? (
                  <span className={s.paired}><SuccessMark />Spárováno</span>
                ) : (
                  <button disabled={busy} onClick={() => pair(row)}>
                    Spárovat
                  </button>
                )}
              </div>
            ))}
          </details>
        )
      )}
      <div className={s.card}>
        <div className={s.bar}>
          <select
            className={s.scope}
            aria-label="Stav faktur"
            value={scope}
            onChange={(event) => {
              setScope(event.target.value);
              setPage(1);
            }}
          >
            {Object.entries(scopes).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
          <div className={`${s.tools} ${s.chips}`}>
            {Object.entries(scopes).map(([key, title]) => (
              <button
                key={key}
                aria-pressed={scope === key}
                onClick={() => {
                  setScope(key);
                  setPage(1);
                }}
              >
                {title}
              </button>
            ))}
          </div>
          <form
            role="search"
            className={s.tools}
            onSubmit={(e) => {
              e.preventDefault();
              setQ(String(new FormData(e.currentTarget).get("q")).trim());
              setPage(1);
            }}
          >
            <input
              aria-label="Dodavatel nebo číslo faktury"
              name="q"
              type="search"
              placeholder="Dodavatel nebo číslo"
              maxLength={100}
              defaultValue={query}
              onChange={(e) => {
                if (!e.target.value) {
                  setQ("");
                  setPage(1);
                }
              }}
            />
            <button>Hledat</button>
          </form>
        </div>
        {message && <p role="status">{message}</p>}
        {error ? (
          <p role="alert">
            Seznam se nepodařilo načíst.{" "}
            <button onClick={refresh}>Zkusit znovu</button>
          </p>
        ) : !data ? (
          <p>Načítám faktury…</p>
        ) : (
          <>
            {data.rows.length ? (
              <>
                <div className={s.head}>
                  <span>Dodavatel a číslo</span>
                  <span>Splatnost</span>
                  <span>Stav</span>
                  <span className={s.value}>Zbývá uhradit</span>
                  <span />
                </div>
                {data.rows.map((b) => (
                  <div key={b.id} className={s.row}>
                    <div>
                      <strong>{b.supplier}</strong>
                      <small>
                        {b.document_number}
                        {b.supplier_ico && " · IČO " + b.supplier_ico}
                      </small>
                    </div>
                    <span>
                      <span className={s.mobile}>Splatnost </span>
                      {date(b.due_date)}
                    </span>
                    <span>
                      {b.state === "open" && b.paid_minor
                        ? "Částečně uhrazeno"
                        : scopes[b.state]}
                    </span>
                    <div className={s.value}>
                      <b>
                        {b.state === "open"
                          ? money(b.amount_minor - b.paid_minor, b.currency)
                          : "—"}
                      </b>
                      {(b.paid_minor > 0 || b.state === "cancelled") && (
                        <small>
                          Celkem {money(b.amount_minor, b.currency)}
                        </small>
                      )}
                    </div>
                    <button
                      disabled={busy}
                      aria-label={"Detail faktury " + b.document_number}
                      onClick={() => select({ bill: b })}
                    >
                      Detail
                    </button>
                  </div>
                ))}
              </>
            ) : (
              <p>
                {q
                  ? "Žádná faktura neodpovídá hledání."
                  : "V tomto výběru nejsou žádné faktury."}
              </p>
            )}
            <footer className={s.bar}>
              <small>
                Celkem {data.total} · Strana {page} z{" "}
                {Math.max(page, Math.ceil(data.total / 25))}
              </small>
              <div className={s.tools}>
                <button disabled={isValidating} onClick={refresh}>
                  Obnovit
                </button>
                {(page > 1 || data.total > 25) && (
                  <>
                    <button
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      Předchozí
                    </button>
                    <button
                      disabled={page * 25 >= data.total}
                      onClick={() => setPage(page + 1)}
                    >
                      Další
                    </button>
                  </>
                )}
              </div>
            </footer>
          </>
        )}
      </div>
      {selection && (
        <Detail
          org={org}
          editable={editable}
          selection={selection}
          close={closeDetail}
          saved={(msg) => {
            closeDetail();
            setMessage(msg);
            if (data?.rows.length === 1 && page > 1) setPage(page - 1);
            refresh();
          }}
        />
      )}
    </section>
  );
}
