// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ReversalHistory } from "./reversal-history";

it("loads only on open, paginates without guessing currency, and retries", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: 26,
            at: "2026-01-01T10:00:00Z",
            invoice: { id: "a", number: "FV-1" },
            amount: 123,
            currency: null,
          },
        ],
        next: 26,
      }),
    )
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [], next: null }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === label,
    );
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(<ReversalHistory />));
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => {
      host.querySelector("details")!.open = true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(host.textContent).toContain("měna nezaznamenána");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/invoices/a");
    await click("Starší");
    expect(host.textContent).toContain("Historii nelze načíst");
    await click("Zkusit znovu");
    expect(fetch.mock.calls[2][0]).toBe("/api/payments/reversals?before=26");
    expect(host.textContent).toContain("Žádná zrušená");
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
