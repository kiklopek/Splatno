"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCzechDate } from "@/lib/display-date";
import type { Followup } from "@/lib/pilot/followup";
const title: Record<string, string> = {
  promise: "Příslib úhrady",
  dispute: "Spor",
  resolved: "Vyřešeno",
};
export function FollowupEditor({
  org,
  id,
  updated,
  events,
  day,
  readOnly,
}: {
  org: string;
  id: string;
  updated: string;
  events: Followup[];
  day: string;
  readOnly: boolean;
}) {
  const router = useRouter();
  const [kind, setKind] = useState("promise");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const last = events[0];
  if (readOnly && !last) return null;
  async function submit(form: FormData) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/work-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization: org,
          id,
          updated,
          revision: last?.revision ?? 0,
          kind,
          date: kind === "resolved" ? null : form.get("date"),
          note: form.get("note"),
        }),
      });
      if (response.ok) {
        router.refresh();
        return;
      }
      setError(
        response.status === 409
          ? "Faktura se změnila nebo se odesílá upomínka. Obnovte přehled."
          : "Záznam nelze uložit. Zkontrolujte termín a oprávnění.",
      );
    } catch {
      setError("Spojení se přerušilo. Ověřte stav po obnovení.");
    }
    setBusy(false);
  }
  return (
    <details>
      <summary>
        {last ? "Historie a další krok" : "Zapsat příslib nebo spor"}
      </summary>
      {events.length > 0 && (
        <div>
          Poslední záznamy
          {events.map((e) => (
            <p key={e.revision}>
              {new Date(e.created_at).toLocaleDateString("cs-CZ", {
                timeZone: "Europe/Prague",
              })}{" "}
              · {title[e.kind]} {e.follow_on && "→ " + formatCzechDate(e.follow_on)}
              <br />
              {e.note}
            </p>
          ))}
        </div>
      )}
      {!readOnly && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <label>
            Výsledek jednání
            <select
              disabled={busy}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="promise">Příslib úhrady</option>
              <option value="dispute">Spor</option>
              {last && last.kind !== "resolved" && (
                <option value="resolved">Uzavřít případ</option>
              )}
            </select>
          </label>
          {kind !== "resolved" && (
            <label>
              {kind === "promise" ? "Slíbená úhrada" : "Další kontrola"}
              <input type="date" name="date" required min={day} />
            </label>
          )}
          <label>
            {kind === "dispute" ? "Důvod sporu" : "Poznámka"}
            <input
              name="note"
              type="text"
              required={kind === "dispute"}
              maxLength={500}
            />
          </label>
          <p>
            {kind === "resolved"
              ? "Faktura zůstane otevřená. Upomínky můžete znovu zapnout v detailu faktury."
              : "Uložením pozastavíte upomínky. Termín slouží ke kontrole, zákazníkovi nic neodejde."}
          </p>
          <button type="submit" disabled={busy}>
            {busy ? "Ukládám…" : "Uložit záznam"}
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </details>
  );
}
