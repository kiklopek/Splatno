"use client";
import { useState } from "react";
import { todayInTimeZone } from "@/lib/reminders";
import styles from "./accounting-export.module.css";

export function AccountingExport() {
  const [month, setMonth] = useState(() => todayInTimeZone().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  async function download() {
    if (busy || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return;
    setBusy(true);
    setError("");
    setDone(false);
    try {
      const response = await fetch(
        "/api/payments/accounting-export?month=" + month,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        if (typeof problem?.error === "string") {
          setError(problem.error);
          return;
        }
        throw Error();
      }
      if (!response.headers.get("content-type")?.startsWith("text/csv"))
        throw Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "splatno-platby-" + month + ".csv";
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
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {done && <p role="status">Soubor je připravený ke stažení.</p>}
    </details>
  );
}
