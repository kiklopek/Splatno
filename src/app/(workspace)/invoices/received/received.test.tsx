// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import { it, expect, vi } from "vitest";
import { confirmAction } from "@/lib/confirm-action";
vi.mock("@/lib/confirm-action", () => ({ confirmAction: vi.fn() }));
import { Received } from "./received";
import { apiFetch } from "@/lib/api-client";
vi.mock("@/lib/api-client", () => ({ apiFetch: vi.fn() }));
it("requires confirmation for partial payment, refreshes the balance and hides writes in support mode", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom does not implement native dialog methods.
  const proto = HTMLDialogElement.prototype;
  const original = { showModal: proto.showModal, close: proto.close };
  Object.assign(proto, { showModal: vi.fn(), close: vi.fn() });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const bill = {
    id: "a",
    supplier: "Dodavatel",
    document_number: "FP1",
    due_date: "2027-01-01",
    state: "open",
    currency: "CZK",
    amount_minor: 10000,
    paid_minor: 0,
    revision: 1,
  };
  const writes: unknown[] = [];
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    if (init?.method === "POST") {
      writes.push(JSON.parse(String(init.body)));
      return { revision: 2 };
    }
    if (String(url).includes("outgoing"))
      return writes.length
        ? []
        : [
            {
              ...bill,
              entry_id: "payment",
              variable_symbol: "12",
              booked_on: "2026-12-01",
            },
          ];
    return /history/.test(String(url))
      ? []
      : {
          total: 1,
          rows: [
            {
              ...bill,
              paid_minor: writes.length ? 2500 : 0,
              revision: 1 + writes.length,
            },
          ],
        };
  });
  const render = (editable: boolean) =>
    act(async () =>
      root.render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <Received org="pilot" ico="" editable={editable} query="" />
        </SWRConfig>,
      ),
    );
  const button = (name: string) =>
    Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === name,
    );
  try {
    await render(true);
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    await act(async () => button("Spárovat")!.click());
    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining("FP1") }),
    );
    expect(writes).toHaveLength(0);
    await act(async () => button("Detail")!.click());
    await act(async () => button("Zapsat úhradu")!.click());
    expect(writes).toHaveLength(0);
    host.querySelector<HTMLInputElement>("input[name=amount]")!.value = "25,00";
    await act(async () => button("Zapsat úhradu")!.click());
    expect(writes).toEqual([
      { id: "a", org: "pilot", revision: 1, state: "payment", amount: "25,00" },
    ]);
    expect(host.textContent).toContain("75,00");
    await render(false);
    await act(async () => button("Detail")!.click());
    expect(button("Zapsat úhradu")).toBeUndefined();
    expect(button("Načíst PDF, sken nebo ISDOC")).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Object.assign(proto, original);
    vi.unstubAllGlobals();
  }
});
