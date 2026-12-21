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

  async function select(xml: string) {
    const data = new TextEncoder().encode(xml);
    const file = {
      size: data.byteLength,
      arrayBuffer: async () => data.buffer,
    };
    const field = host.querySelector("input")!;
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
    await select("<unrelated/>");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.textContent).not.toContain("fa1");
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
