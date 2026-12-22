// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBrief, withLeaving } from "@/lib/use-brief";
import { SAVED_MS, SaveButton } from "./save-button";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Form({ save }: { save: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  const [saved, flash] = useBrief<true>();
  return <SaveButton busy={busy} saved={saved === true} disabled={busy} label="Uložit údaje" onClick={async () => {
    setBusy(true);
    try { await save(); flash(true, SAVED_MS); } catch { /* shown elsewhere */ } finally { setBusy(false); }
  }} />;
}
const button = () => host.querySelector("button")!;

describe("SaveButton", () => {
  it("shows the check only after the save is confirmed, then the label again", async () => {
    let confirm!: () => void;
    const save = vi.fn(() => new Promise<void>((done) => { confirm = done; }));
    await act(async () => root.render(<Form save={save} />));
    await act(async () => button().click());
    expect(button().textContent).toBe("Ukládám…");
    expect(host.querySelector("[data-success-mark]")).toBeNull();
    await act(async () => button().click());
    expect(save).toHaveBeenCalledOnce();
    await act(async () => confirm());
    expect(button().textContent).toBe("Uloženo");
    expect(host.querySelector("[data-success-mark]")).not.toBeNull();
    await act(async () => vi.advanceTimersByTime(SAVED_MS));
    expect(button().textContent).toBe("Uložit údaje");
  });

  it("goes straight back to the label when the save fails", async () => {
    await act(async () => root.render(<Form save={() => Promise.reject(new Error("no"))} />));
    await act(async () => button().click());
    expect(button().textContent).toBe("Uložit údaje");
    expect(host.querySelector("[data-success-mark]")).toBeNull();
  });
});

describe("withLeaving", () => {
  const id = (row: { id: string }) => row.id;
  it("puts the removed row back at its place and never doubles it", () => {
    const [a, b, c] = ["a", "b", "c"].map((value) => ({ id: value }));
    expect(withLeaving([a, c], { row: b, index: 1 }, id)).toEqual([a, b, c]);
    expect(withLeaving([a, b, c], { row: b, index: 1 }, id)).toEqual([a, b, c]);
    expect(withLeaving([], { row: b, index: 0 }, id)).toEqual([b]);
    expect(withLeaving([a], null, id)).toEqual([a]);
  });
});
