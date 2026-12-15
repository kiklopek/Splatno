"use client";
import { useState } from "react";
import { todayInTimeZone } from "@/lib/reminders";
import styles from "./accounting-export.module.css";

export function AccountingExport() {
  const [month, setMonth] = useState(() => todayInTimeZone().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [skipped, setSkipped] = useState<{ invoice_number: string; reason: string }[]>([]);
  async function download(kind: "csv" | "pohoda" = "csv") {
    if (busy || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return;
    setBusy(true);
    setError("");
    setDone(false);
    setSkipped([]);
    const pohoda = kind === "pohoda";
    try {
      const response = await fetch(
        (pohoda ? "/api/invoices/pohoda-export?month=" : "/api/payments/accounting-export?month=") + month,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        if (typeof problem?.error === "string") {
          setError(problem.error);
          if (Array.isArray(problem.skipped)) setSkipped(problem.skipped);
          return;
        }
        throw Error();
      }
      const type = response.headers.get("content-type") ?? "";
      if (!type.startsWith(pohoda ? "application/xml" : "text/csv")) throw Error();
      if (pohoda) {
        try {
          setSkipped(JSON.parse(decodeURIComponent(response.headers.get("X-Splatno-Skipped") ?? "[]")));
        } catch {
          setSkipped([]);
        }
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = pohoda
        ? "splatno-pohoda-faktury-" + month + ".xml"
        : "splatno-platby-" + month + ".csv";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setDone(true);
    } catch {
      setError(
        "Přehled se nepodařilo stáhnout. Ověřte připojení a přihlášení.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className={styles.exportPanel}>
      <summary>Měsíční přehled pro účetní</summary>
      <p>
        Bankovní i ručně zadané úhrady podle data zaúčtování. CSV obsahuje
        aktuální přiřazení k fakturám a nepřiřazené částky. U rozdělené platby
        je celková částka jen na prvním řádku.
      </p>
      <p>
        XML pro POHODU obsahuje faktury vystavené ve Splatnu podle data
        vystavení. Faktury, které už v POHODĚ jsou, POHODA při importu odmítne.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void download();
        }}
      >
        <label>
          Měsíc zaúčtování
          <input
            type="month"
            min="2000-01"
            max="2099-12"
            required
            placeholder="RRRR-MM"
            pattern="20[0-9]{2}-(0[1-9]|1[0-2])"
            disabled={busy}
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              setError("");
              setDone(false);
            }}
          />
        </label>
        <button type="submit" disabled={busy || !month}>
          {busy ? "Připravuji…" : "Stáhnout CSV"}
        </button>
        <button type="button" disabled={busy || !month} onClick={() => void download("pohoda")}>
          XML pro POHODU
        </button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {done && <p role="status">Soubor je připravený ke stažení.</p>}
      {skipped.length > 0 && (
        <div role="status">
          <p>Tyto faktury v souboru nejsou:</p>
          <ul>
            {skipped.map((item) => (
              <li key={item.invoice_number}>
                {item.invoice_number}: {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
