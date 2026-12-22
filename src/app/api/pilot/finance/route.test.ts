import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
const { identity, rpc, summary } = vi.hoisted(() => ({
  identity: vi.fn(),
  rpc: vi.fn(),
  summary: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getRequestIdentity: identity }));
vi.mock("@/lib/pilot/today", () => ({ today: summary }));
const count = vi.fn();
const due: Record<string, unknown> = {};
for (const step of ["select", "eq"]) due[step] = () => due;
due.lte = () => count();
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
  service: { rpc, from: () => due },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SPLATNO_PILOT_ORGS", org);
  identity.mockResolvedValue(user);
  rpc.mockResolvedValue({ data: 1, error: null });
  count.mockResolvedValue({ count: 2, error: null });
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
    "save_received_bill",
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
  const recurring = async () =>
    (await (await GET(new Request(url))).json()).recurring;
  expect(await recurring()).toBe(2);
  count.mockResolvedValue({ count: null, error: { message: "missing table" } });
  expect(await recurring()).toBeNull();
  count.mockRejectedValue(Error("offline"));
  expect(await recurring()).toBeNull();
  chain.range.mockResolvedValue({ count: 1, data: [], error: null });
  expect((await GET(new Request(url))).status).toBe(503);
});
it("limits bill queries to the active organization and valid pages", async () => {
  const read = (query: string) => GET(new Request(url + "&" + query));
  expect((await read("view=bills&page=0")).status).toBe(400);
  expect((await read("view=history&id=x")).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  await read("view=bills&scope=overdue&q=ABC&page=2");
  expect(rpc).toHaveBeenCalledWith("list_pilot_bills", {
    target_org: org,
    scope: "overdue",
    search_text: "ABC",
    page_number: 2,
  });
  await read("view=history&id=" + bill.id);
  expect(rpc).toHaveBeenCalledWith("pilot_bill_history", {
    target_org: org,
    bill: bill.id,
    page_number: 1,
  });
  expect(summary).not.toHaveBeenCalled();
});
it("validates partial payments and rejects overpayments", async () => {
  const payment = { ...bill, revision: 1, state: "payment" };
  expect((await write({ ...payment, amount: "-1" })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ error: { code: "22023" } });
  expect((await write(payment)).status).toBe(400);
  expect(rpc).toHaveBeenCalledWith(
    "record_pilot_bill",
    expect.objectContaining({ minor: 12140, next_state: "payment" }),
  );
});

it("revalidates bank matches using the session, entry and bill revision", async () => {
  const match = { ...bill, state: "bank", revision: 3, entry: "bad" };
  expect((await write(match)).status).toBe(400);
  const entry = "e0000000-0000-4000-8000-000000000001";
  expect((await write({ ...match, entry, amount: "999" })).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("confirm_outgoing", {
    target_org: org,
    actor_user: "actor",
    entry,
    bill: bill.id,
    expected_revision: 3,
  });
  identity.mockResolvedValue({ ...user, support: {} });
  expect((await write({ ...match, entry })).status).toBe(403);
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("validates optional supplier identifiers and preserves leading zeros", async () => {
  expect((await write({ ...bill, supplierIco: "ABC12345" })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect((await write({ ...bill, supplierIco: "00123456" })).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    "save_received_bill",
    expect.objectContaining({ vendor_ico: "00123456" }),
  );
});
it("checks allocations, derives the actor and rejects replay", async () => {
  const part = { id: bill.id, revision: 1, amount: "12,30" };
  const batch = {
    org,
    state: "allocate",
    entry: crypto.randomUUID(),
    parts: [part],
  };
  for (const parts of [
    [],
    [part, part],
    [{ ...part, amount: "-1" }],
    [{ ...part, revision: 0 }],
  ]) {
    expect((await write({ ...batch, parts })).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
  expect((await write(batch)).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("allocate_debit", {
    target_org: org,
    actor_user: "actor",
    entry: batch.entry,
    parts: [{ id: part.id, revision: 1, minor: 1230 }],
  });
  rpc.mockResolvedValueOnce({ error: { code: "40001" } });
  expect((await write(batch)).status).toBe(409);
});
