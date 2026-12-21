import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
const { identity, rpc, summary } = vi.hoisted(() => ({
  identity: vi.fn(),
  rpc: vi.fn(),
  summary: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getRequestIdentity: identity }));
vi.mock("@/lib/pilot/today", () => ({ today: summary }));
const org = "pilot";
const bill = {
  org,
  id: "f0000000-0000-4000-8000-000000000001",
  revision: 0,
  state: "open",
  number: "1",
  name: "ABC",
  amount: "121,40",
  currency: "CZK",
  due: "2027-01-03",
};
const url = "https://test.invalid/api/pilot/finance?org=pilot";
const write = (body: unknown, origin = "https://test.invalid") =>
  POST(
    new Request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const user = {
  user: { id: "actor" },
  membership: { organization_id: org, role: "accounting" },
  service: { rpc },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SPLATNO_PILOT_ORGS", org);
  identity.mockResolvedValue(user);
  rpc.mockResolvedValue({ data: 1, error: null });
});
it("only accepts the current pilot organization and authenticated writer", async () => {
  expect((await write(bill, "https://other.invalid")).status).toBe(403);
  expect((await write({ ...bill, org: "other" })).status).toBe(400);
  expect((await write({ ...bill, amount: "-1" })).status).toBe(400);
  identity.mockResolvedValue({ ...user, support: {} });
  expect((await write(bill)).status).toBe(403);
  identity.mockResolvedValue({
    ...user,
    membership: { organization_id: org, role: "viewer" },
  });
  expect((await GET(new Request(url))).status).toBe(403);
  expect((await write(bill)).status).toBe(403);
  identity.mockResolvedValue(null);
  expect((await write(bill)).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});
it("uses the session actor and exact minor units, reports duplicate and stale revisions", async () => {
  expect((await write({ ...bill, actor_user: "wrong" })).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    "record_pilot_bill",
    expect.objectContaining({
      minor: 12140,
      actor_user: "actor",
      target_org: org,
    }),
  );
  for (const code of ["23505", "40001"]) {
    rpc.mockResolvedValueOnce({ error: { code } });
    expect((await write(bill)).status).toBe(409);
  }
});
it("never substitutes zero for a missing account or truncated snapshot", async () => {
  const chain = {
    order() {
      return this;
    },
    range: vi.fn().mockResolvedValue({ count: 0, data: [], error: null }),
  };
  rpc.mockReturnValue(chain);
  summary.mockResolvedValue({
    accounts: [
      { currency: "CZK", closingMinor: 500, current: true },
      { currency: "CZK", closingMinor: null, current: false },
    ],
    review: 0,
    payments: 0,
  });
  expect(await (await GET(new Request(url))).json()).toMatchObject({
    openings: {},
  });
  chain.range.mockResolvedValue({ count: 1, data: [], error: null });
  expect((await GET(new Request(url))).status).toBe(503);
});
