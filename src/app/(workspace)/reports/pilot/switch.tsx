"use client";
import { useState } from "react";
export function Switch({ org, enabled }: { org: string; enabled: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const result = await fetch("/api/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization: org,
          enable: !enabled,
          confirm: confirm ? "exact-kb" : null,
        }),
      });
      if (!result.ok) throw Error();
      location.reload();
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  return (
    <div>
      {!enabled && (
        <label>
          <input
            type="checkbox"
            checked={confirm}
            onChange={() => setConfirm(!confirm)}
          />{" "}
          Po kontrole návrhů schvaluji automatické párování nových KB výpisů při
          přesné shodě VS, měny a celé částky.
        </label>
      )}
      <button disabled={busy || (!enabled && !confirm)} onClick={save}>
        {busy
          ? "Ukládám…"
          : enabled
            ? "Přejít na návrhy"
            : "Zapnout automatické párování"}
      </button>
      {error && (
        <p role="alert">
          Změnu nelze potvrdit. Obnovte stránku a ověřte nastavení.
        </p>
      )}
    </div>
  );
}
