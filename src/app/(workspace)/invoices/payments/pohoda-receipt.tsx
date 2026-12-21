"use client";

import { useState, type ChangeEvent } from "react";
import type { parsePohodaResponse } from "@/lib/pohoda-response";
import styles from "./accounting-export.module.css";

type Receipt = ReturnType<typeof parsePohodaResponse>;
const labels = { ok: "V pořádku", warning: "Upozornění", error: "Chyba" };
const maxBytes = 2 * 1024 * 1024;

export function PohodaReceipt() {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || busy) return;
    setReceipt(null);
    setError("");
    if (!file.size || file.size > maxBytes) {
      setError("Vyberte soubor XML s odpovědí POHODY do 2 MB.");
      return;
    }
    setBusy(true);
    try {
      const { parsePohodaResponse } = await import("@/lib/pohoda-response");
      setReceipt(parsePohodaResponse(new Uint8Array(await file.arrayBuffer())));
    } catch {
      setError(
        "Soubor se nepodařilo přečíst. Vyberte původní XML s výsledkem importu z POHODY.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={styles.receipt}>
      <summary>Zkontrolovat odpověď POHODY</summary>
      <p>
        Vyberte XML odpověď z POHODY. Náhled se otevře v prohlížeči a záznamy ve
        Splatnu se nezmění.
      </p>
      <label>
        Soubor s výsledkem importu
        <input
          type="file"
          accept=".xml,application/xml,text/xml"
          disabled={busy}
          onChange={(event) => void read(event)}
        />
      </label>
      {busy && <p role="status">Čtu výsledky importu…</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {receipt && (
        <div>
          <p role="status">
            <strong>
              Stav dávky {receipt.id} · {labels[receipt.state]}
            </strong>
            <br />
            Položky v souboru: {receipt.items.length}
          </p>
          {receipt.note && <p>{receipt.note}</p>}
          {receipt.items.length > 0 ? (
            <p>Identifikátory položek porovnejte s původním XML exportem.</p>
          ) : (
            <p>Odpověď neobsahuje výsledky jednotlivých faktur.</p>
          )}
          <ul className={styles.receiptRows} aria-label="Výsledky z POHODY">
            {receipt.items.map((item) => (
              <li key={item.id}>
                <strong>
                  {item.id} · {labels[item.state]}
                </strong>
                {item.note && <span>{item.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
