// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { InvoiceActions } from "./invoice-actions";

let root: Root, host: HTMLDivElement;
beforeEach(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<InvoiceActions />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("reaches every way of adding an invoice, as the navigation no longer does", () => {
  expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/invoices/import", "/invoices/create", "/invoices/new"]);
  expect(host.querySelector("summary")?.textContent).toBe("Nová faktura");
});
it("closes when the user turns elsewhere, not while choosing", () => {
  const menu = host.querySelector("details")!;
  menu.open = true;
  menu.querySelector("[data-popup] a")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(menu.open).toBe(true);
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(menu.open).toBe(false);
});
