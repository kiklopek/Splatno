"use client";
import { useState } from "react";
import { todayInTimeZone } from "@/lib/reminders";
import type { PohodaExportedPack } from "@/lib/pohoda-reconciliation";
import { PohodaReceipt } from "./pohoda-receipt";
import styles from "./accounting-export.module.css";

export function AccountingExport() {
  const [month, setMonth] = useState(() => todayInTimeZone().slice(0, 7));
  const [busy, setBusy] = useState<"csv" | "pohoda" | null>(null);
  const [downloadedPack, setDownloadedPack] = useState<PohodaExportedPack | null>(null);
  const [exported, setExported] = useState(0);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [skipped, setSkipped] = useState<{ invoice_number: string; reason: string }[]>([]);
  async function download(kind: "csv" | "pohoda" = "csv") {
    if (busy || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return;
    setBusy(kind);
    setExported(0);
    setError("");
    setDone(false);
    setSkipped([]);
    const pohoda = kind === "pohoda";
    if (pohoda) setDownloadedPack(null);
    try {
      const response = await fetch(
        (pohoda ? "/api/invoices/pohoda-export?report=full&month=" : "/api/payments/accounting-export?month=") + month,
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
      let file: Blob;
      if (pohoda) {
        const body = await response.formData();
        const xml = body.get("xml");
        const count = Number(body.get("exported"));
        const items = JSON.parse(String(body.get("skipped")));
        if (!(xml instanceof Blob) || !xml.size || xml.type !== "application/xml" ||
            !Number.isSafeInteger(count) || count < 1 || !Array.isArray(items) ||
            !items.every(item => typeof item?.invoice_number === "string" && typeof item.reason === "string")) throw Error();
        file = xml;
        setSkipped(items);
        setExported(count);
        const manifest = JSON.parse(String(body.get("manifest")));
        if (
          typeof manifest?.id === "string" &&
          Array.isArray(manifest.items) &&
          manifest.items.length === count &&
          manifest.items.every((item: unknown, index: number) => {
            if (!item || typeof item !== "object" || !("id" in item) || !("number" in item)) return false;
            return item.id === `fa${index + 1}` && typeof item.number === "string";
          })
        ) {
          setDownloadedPack(manifest);
        } else {
          setDownloadedPack(null);
        }
      } else {
        if (!type.startsWith("text/csv")) throw Error();
        file = await response.blob();
      }
      const url = URL.createObjectURL(file);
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
      setBusy(null);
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
          Měsíc přehledu
          <input
            type="month"
            min="2000-01"
            max="2099-12"
            required
            placeholder="RRRR-MM"
            pattern="20[0-9]{2}-(0[1-9]|1[0-2])"
            disabled={!!busy}
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              setDownloadedPack(null);
              setSkipped([]);
              setExported(0);
              setError("");
              setDone(false);
            }}
          />
        </label>
        <button type="submit" disabled={!!busy || !month}>
          {busy === "csv" ? "Připravuji…" : "Stáhnout CSV"}
        </button>
        <button type="button" disabled={!!busy || !month} onClick={() => void download("pohoda")}>
          {busy === "pohoda" ? "Připravuji XML…" : "XML pro POHODU"}
        </button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {done && <p role="status">{exported ? `Počet faktur v XML pro POHODU: ${exported}. Vynecháno: ${skipped.length}.` : "Soubor je připravený ke stažení."}</p>}
      {skipped.length > 0 && (
        <details className={styles.exceptions}>
          <summary>Vynechané faktury ({skipped.length}) a důvody</summary>
          <ul>
            {skipped.map((item, index) => (
              <li key={index}>
                {item.invoice_number}: {item.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
      <PohodaReceipt key={month + (downloadedPack?.id ?? "manual")} initialExport={downloadedPack} />
    </details>
  );
}
