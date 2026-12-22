import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";
const { rpc, identity } = vi.hoisted(() => ({
  rpc: vi.fn(),
  identity: vi.fn(),
}));
vi.mock("@/lib/auth", async () => ({
  getCachedRequestIdentity: identity,
  ...(await import("@/lib/role-access")),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw Error("not found");
  },
}));
vi.mock("./received", () => ({ Received: () => null }));
vi.mock("@/components/layout/app-shell", () => ({ AppFrame: () => null }));
const bill = "b0000000-0000-4000-8000-000000000001";
const service = {
  rpc,
  from: () => ({
    select: () => ({
      eq: () => ({ single: async () => ({ data: { ico: "12345678" } }) }),
    }),
  }),
};
const load = (id: string) =>
  Page({ searchParams: Promise.resolve({ bill: id }) });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SPLATNO_PILOT_ORGS", "pilot");
  identity.mockResolvedValue({
    membership: { role: "accounting", organization_id: "pilot" },
    service,
  });
});
it("opens only the exact bill in the current company using the latest revision", async () => {
  rpc.mockResolvedValueOnce({
    data: [
      { snapshot: { revision: 3, supplier: "A" } },
      { snapshot: { revision: 2 } },
    ],
  });
  const page = await load(bill);
  expect(rpc).toHaveBeenCalledWith("pilot_bill_history", {
    target_org: "pilot",
    bill,
    page_number: 1,
  });
  expect(page.props.children.props.initialBill).toEqual({
    id: bill,
    revision: 3,
    supplier: "A",
  });
});
it("does not fall back to another bill when an id is missing or malformed", async () => {
  expect((await load("bad")).props.children.props.initialMessage).toBeTruthy();
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: [] });
  expect((await load(bill)).props.children.props.initialBill).toBeUndefined();
});
it("rejects a viewer before fetching bill history", async () => {
  identity.mockResolvedValueOnce({
    membership: { role: "viewer", organization_id: "pilot" },
    service,
  });
  await expect(load(bill)).rejects.toThrow("not found");
  expect(rpc).not.toHaveBeenCalled();
});
