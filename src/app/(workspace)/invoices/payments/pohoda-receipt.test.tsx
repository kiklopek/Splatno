// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PohodaReceipt } from "./pohoda-receipt";

it("shows item warnings locally and clears them after a bad file", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  async function select(xml: string, index = 1) {
    const data = new TextEncoder().encode(xml);
    const file = {
      size: data.byteLength,
      arrayBuffer: async () => data.buffer,
    };
    const field = host.querySelectorAll("input")[index]!;
    Object.defineProperty(field, "files", {
      configurable: true,
      value: [file],
    });
    await act(async () =>
      field.dispatchEvent(new Event("change", { bubbles: true })),
    );
  }

  try {
    await act(async () => root.render(<PohodaReceipt />));
    const xml =
      '<rsp:responsePack xmlns:rsp="http://www.stormware.cz/schema/version_2/response.xsd" id="splatno-2026-12" version="2.0" state="warning"><rsp:responsePackItem id="fa1" state="warning" note="Ověřte sazbu DPH."/></rsp:responsePack>';
    await select(xml);
    await vi.waitFor(() =>
      expect(host.textContent).toContain("fa1 · Upozornění"),
    );
    expect(host.textContent).toContain("Ověřte sazbu DPH.");
    const ns = "http://www.stormware.cz/schema/version_2/";
    const original = `<dat:dataPack xmlns:dat="${ns}data.xsd" xmlns:inv="${ns}invoice.xsd" xmlns:typ="${ns}type.xsd" id="splatno-2026-12" version="2.0" application="Splatno">${["FV-101","FV-102"].map((number,index) => `<dat:dataPackItem id="fa${index + 1}" version="2.0"><inv:invoice><inv:invoiceHeader><inv:number><typ:numberRequested>${number}</typ:numberRequested></inv:number></inv:invoiceHeader></inv:invoice></dat:dataPackItem>`).join("")}</dat:dataPack>`;
    await select(original, 0);
    expect(host.textContent).toContain("FV-101 · Upozornění");
    expect(host.textContent).toContain("FV-102 · Bez výsledku");
    expect(host.textContent).toContain("Starší export");
    await select(original.replace("splatno-2026-12", "other-draft"), 0);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("různá ID dávky");
    expect(host.textContent).not.toContain("FV-101");
    await select("<unrelated/>");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.textContent).not.toContain("fa1");
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
