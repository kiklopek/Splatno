// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ apiFetch: fetch, ApiRequestError: class extends Error {} }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a>,
}));
import { OverlapDetails } from "./overlap-details";

const hash = "csv1-" + "ab12".repeat(16);
const row = (external_id: string) => ({
  external_id,
  booked_on: "2026-12-01",
  amount: 100,
  currency: "CZK",
  variable_symbol: "123",
  counterparty_account: null,
  match_status: "matched",
  invoice_id: null,
  invoice_number: null,
});
let host: HTMLDivElement, root: Root;
const render = async () => {
  await act(async () => root.render(<OverlapDetails entryId="entry-1" />));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  fetch.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("CSV pohyb s interní identitou neukazuje celý hash jako ID banky", async () => {
  fetch.mockResolvedValue({ items: [row(hash)], more: false });
  await render();
  const text = host.textContent ?? "";
  expect(text).not.toContain(hash);
  expect(text).toContain("Pohyb z CSV");
  expect(text).toContain("ab12ab12");
  expect(host.querySelector(`[title="${hash}"]`)).not.toBeNull();
});

it("běžné ID banky zobrazí beze změny", async () => {
  fetch.mockResolvedValue({ items: [row("TRANS-8"), row("gpc-123")], more: false });
  await render();
  expect(host.textContent).toContain("TRANS-8");
  expect(host.textContent).toContain("gpc-123");
});

it("prázdný výsledek vyzve k ověření originálu, nic netvrdí o duplicitě", async () => {
  fetch.mockResolvedValue({ items: [], more: false });
  await render();
  expect(host.textContent).toContain("Před potvrzením ověřte originál výpisu");
});

it("každé ID je v samostatném seznamu se srozumitelným popiskem", async () => {
  fetch.mockResolvedValue({ items: [row("A"), row("B")], more: false });
  await render();
  expect(host.querySelectorAll("dl")).toHaveLength(2);
  expect(host.querySelector("section")?.getAttribute("aria-label")).toBe("Podobné pohyby");
});
