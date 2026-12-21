"use client";
import { useState } from "react";
import { budgetProjection, validBudget } from "@/lib/pilot/budget";

type Props = {
  org: string;
  month: string;
  admin: boolean;
  closed: number;
  issued: number;
  setting: { revision: number; budget: number | null };
};
const kc = (n: number) => n.toLocaleString("cs-CZ") + " Kč";
export function MonthlyBudget({
  org,
  month,
  admin,
  closed,
  issued,
  setting,
}: Props) {
  const [saved, setSaved] = useState(setting);
  const [raw, setRaw] = useState(String(setting.budget ?? ""));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const budget = raw === "" ? null : Number(raw);
  const valid = budget === null || (/^\d+$/.test(raw) && validBudget(budget));
  const dirty = budget !== saved.budget;
  const result = valid ? budgetProjection(closed, issued, budget) : null;
  async function save() {
    if (!valid || !dirty || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/billing/pilot-budget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization: org,
          month,
          budget,
          revision: saved.revision,
        }),
      });
      if (response.status === 409) {
        setError(
          "Rozpočet nebo měsíc se změnil. Obnovte stránku a zkontrolujte poslední hodnotu.",
        );
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (
        data.revision !== saved.revision + 1 ||
        data.month !== month ||
        data.budget !== budget
      )
        throw Error();
      setSaved({ budget, revision: data.revision });
      setMessage(
        budget === null
          ? "Limit byl odstraněn."
          : "Rozpočet pro tento měsíc byl uložen.",
      );
    } catch {
      setError(
        "Uložení se nepodařilo ověřit. Obnovte stránku a zkontrolujte rozpočet.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <h2>Rozpočet simulace</h2>
      <p>
        Platí jen pro {month}. Párování plateb běží dál i při překročení limitu.
      </p>
      {admin ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            Limit v Kč bez DPH
            <input
              inputMode="numeric"
              placeholder="Bez limitu"
              value={raw}
              disabled={busy}
              maxLength={8}
              aria-invalid={!valid}
              onChange={(e) => {
                setRaw(e.target.value);
                setMessage("");
                setError("");
              }}
            />
          </label>{" "}
          <button type="submit" disabled={busy || !dirty || !valid}>
            {busy
              ? "Ukládám…"
              : budget === null && dirty
                ? "Odstranit limit"
                : "Uložit rozpočet"}
          </button>
          {!valid && (
            <p role="alert">
              Zadejte celé číslo od 0 do 10 000 000 Kč nebo ponechte pole
              prázdné.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <p role="status">{message}</p>
        </form>
      ) : (
        <p>{budget === null ? "Bez limitu" : "Limit " + kc(budget)}</p>
      )}
      {result && (
        <div aria-live="polite">
          <strong>
            {dirty ? "Neuložený náhled · " : ""}
            {result.state === "below_base"
              ? "Rozpočet nestačí na základ 490 Kč."
              : result.state === "over"
                ? "Pro všechny shody chybí " + kc(result.shortfall) + "."
                : result.remaining === 0
                  ? "Limit je vyčerpaný."
                  : result.state === "near"
                    ? "Využito alespoň 80 % rozpočtu."
                    : "V rámci rozpočtu."}
          </strong>
          <p>
            Do limitu by se vešlo {result.covered} z {closed} uzavření. Ručně by
            zbývalo {result.manual}.
            {result.price !== null && (
              <>
                {" "}
                Model s limitem {kc(result.price)} · zbývá{" "}
                {kc(result.remaining)}.
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}
