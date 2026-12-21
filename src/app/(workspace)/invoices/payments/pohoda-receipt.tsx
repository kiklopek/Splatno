"use client";

import { useState, type ChangeEvent } from "react";
import type * as Matching from "@/lib/pohoda-reconciliation";
import type { parsePohodaResponse } from "@/lib/pohoda-response";
import styles from "./accounting-export.module.css";

type Receipt = ReturnType<typeof parsePohodaResponse>;
type Export = ReturnType<typeof Matching.parsePohodaExport>;
type Result = ReturnType<typeof Matching.reconcilePohoda>;
const labels = {
  ok: "V pořádku",
  warning: "Upozornění",
  error: "Chyba",
  missing: "Bez výsledku",
};
const maxBytes = 5 * 1024 * 1024;

export function PohodaReceipt({ initialExport = null }: { initialExport?: Export | null }) {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [original, setOriginal] = useState<Export | null>(initialExport);
  const [comparison, setComparison] = useState<Result | null>(null);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function read(event: ChangeEvent<HTMLInputElement>, kind: "export" | "receipt") {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || busy) return;
    if (kind === "export") setOriginal(null);
    else setReceipt(null);
    setComparison(null);
    setIssuesOnly(false);
    setError("");
    if (!file.size || file.size > maxBytes) {
      setError("Vyberte soubor XML do 5 MB.");
      return;
    }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const matching = await import("@/lib/pohoda-reconciliation");
      const nextOriginal = kind === "export" ? matching.parsePohodaExport(bytes) : original;
      const nextReceipt = kind === "receipt"
        ? (await import("@/lib/pohoda-response")).parsePohodaResponse(bytes)
        : receipt;
      setOriginal(nextOriginal);
      setReceipt(nextReceipt);
      if (nextOriginal && nextReceipt) {
        if (nextOriginal.id !== nextReceipt.id) {
          setError("Soubory mají různá ID dávky. Vyberte původní export a jeho odpověď.");
        } else {
          setComparison(matching.reconcilePohoda(nextOriginal, nextReceipt));
        }
      }
    } catch {
      setError(kind === "export"
        ? "Vyberte původní XML s vystavenými fakturami ze Splatna."
        : "Vyberte XML s výsledkem importu z POHODY.");
    } finally {
      setBusy(false);
    }
  }

  const rows = comparison?.items ?? receipt?.items ?? [];
  const issueCount = rows.filter((item) => item.state !== "ok").length;
  return (
    <details className={styles.receipt}>
      <summary>Zkontrolovat odpověď POHODY</summary>
      <p>Vyberte odpověď POHODY a případně původní export. Porovnání proběhne v prohlížeči.</p>
      <label>
        Původní XML export ze Splatna
        <input type="file" accept=".xml,application/xml,text/xml" disabled={busy} onChange={(event) => void read(event, "export")} />
      </label>
      {original && <p>Export {original.id} · {original.items.length} faktur</p>}
      <label>
        XML odpověď z POHODY
        <input type="file" accept=".xml,application/xml,text/xml" disabled={busy} onChange={(event) => void read(event, "receipt")} />
      </label>
      {busy && <p role="status">Čtu XML…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {receipt && (
        <div>
          <p role="status"><strong>Stav dávky {receipt.id} · {labels[receipt.state]}</strong></p>
          {receipt.note && <p>{receipt.note}</p>}
          {comparison && /^splatno-\d{4}-\d{2}$/.test(receipt.id) && (
            <p role="status">Starší export. ID dávky se používalo pro celý měsíc. Před použitím výsledků ověřte, že jde o stejný soubor.</p>
          )}
          {comparison && comparison.unexpectedIds.length > 0 && (
            <p role="alert">Odpověď obsahuje položky mimo tento export ({comparison.unexpectedIds.length}). Zkontrolujte výběr souborů.</p>
          )}
          {!receipt.items.length && <p>Odpověď neobsahuje výsledky jednotlivých faktur.</p>}
          {!comparison && original && <p>Odpověď je zobrazena podle ID položek v souboru POHODY.</p>}
          {rows.length > 0 && (
            <label>
              <input type="checkbox" checked={issuesOnly} onChange={(event) => setIssuesOnly(event.target.checked)} />
              Zobrazit jen položky k prověření ({issueCount})
            </label>
          )}
          {issuesOnly && issueCount === 0 && <p>Žádné položky k prověření.</p>}
          <ul className={styles.receiptRows} aria-label="Výsledky z POHODY">
            {rows.filter((item) => !issuesOnly || item.state !== "ok").map((item) => (
              <li key={item.id}>
                <strong>{"number" in item ? item.number : item.id} · {labels[item.state]}</strong>
                {item.note && <span>{item.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
