"use client";
import { useState } from "react";
import useSWR, { SWRConfig } from "swr";
import Link from "next/link";
import styles from "./reversal-history.module.css";

type Page = {
  items: {
    id: number;
    at: string;
    invoice: { id: string; number: string } | null;
    amount: number;
    currency: string | null;
  }[];
  next: number | null;
};
const date = new Intl.DateTimeFormat("cs-CZ", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Prague",
});
const amount = new Intl.NumberFormat("cs-CZ", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function HistoryPage() {
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const { data, error, mutate, isValidating } = useSWR<Page>(
    "/api/payments/reversals" + (before ? "?before=" + before : ""),
    async (url: string) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw Error();
      return response.json();
    },
    {
      shouldRetryOnError: false,
      revalidateOnFocus: false,
      dedupingInterval: 0,
    },
  );
  if (error)
    return (
      <p role="alert">
        Historii nelze načíst.{" "}
        <button type="button" onClick={() => void mutate()}>
          Zkusit znovu
        </button>
      </p>
    );
  if (!data || isValidating) return <p role="status">Načítám historii…</p>;
  const next = data.next;
  return (
    <>
      <p>
        Každý řádek ukazuje jedno zrušené přiřazení k faktuře. Peníze zůstávají
        na účtu.
      </p>
      {!data.items.length ? (
        <p role="status">Žádná zrušená přiřazení.</p>
      ) : (
        <ul>
          {data.items.map((item) => (
            <li key={item.id}>
              <time dateTime={item.at}>{date.format(new Date(item.at))}</time>
              {item.invoice ? (
                <Link href={"/invoices/" + item.invoice.id}>
                  {item.invoice.number}
                </Link>
              ) : (
                <span>Faktura není dostupná</span>
              )}
              <strong>
                {amount.format(item.amount)}{" "}
                {item.currency ?? "(měna nezaznamenána)"}
              </strong>
            </li>
          ))}
        </ul>
      )}
      <div>
        {before && (
          <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
            Novější
          </button>
        )}
        <button type="button" onClick={() => void mutate()}>
          Obnovit
        </button>
        {next && (
          <button type="button" onClick={() => setPages((p) => [...p, next])}>
            Starší
          </button>
        )}
      </div>
    </>
  );
}

export function ReversalHistory() {
  const [open, setOpen] = useState(false);
  return (
    <details
      className={styles.history}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Zrušená přiřazení plateb</summary>
      {open && (
        <SWRConfig value={{ provider: () => new Map() }}>
          <HistoryPage />
        </SWRConfig>
      )}
    </details>
  );
}
