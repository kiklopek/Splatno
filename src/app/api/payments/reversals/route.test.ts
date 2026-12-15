import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async () => ({
  ...(await import("@/lib/role-access")),
  getRequestIdentity: auth,
}));
const q = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  lt: vi.fn().mockReturnThis(),
  limit: vi.fn(),
  in: vi.fn(),
};
const identity = {
  membership: { organization_id: "own", role: "accounting" },
  service: { from: vi.fn(() => q) },
};
const get = (cursor = "") =>
  GET(new Request("https://test.invalid/?org=other" + cursor));
beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue(identity);
});
it("blocks anonymous, support, viewers and invalid pagination", async () => {
  auth
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...identity, support: true })
    .mockResolvedValueOnce({ ...identity, membership: { role: "viewer" } });
  for (const status of [401, 403, 403])
    expect((await get()).status).toBe(status);
  expect((await get("&before=-2")).status).toBe(400);
  expect(identity.service.from).not.toHaveBeenCalled();
});
it("restricts both queries to the signed-in company and redacts unrelated data", async () => {
  q.limit.mockResolvedValueOnce({
    data: Array.from({ length: 26 }, (_, i) => ({
      id: 40 - i,
      invoice_id: i ? "gone" : "A",
      amount: "250.50",
      currency: i ? null : "CZK",
      at: "now",
      snapshot: "private",
    })),
  });
  q.in.mockResolvedValueOnce({ data: [{ id: "A", invoice_number: "FV1" }] });
  const result = await get("&before=41");
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  const { items, next } = await result.json();
  expect(
    q.eq.mock.calls.filter(
      ([key, value]) => key === "organization_id" && value === "own",
    ),
  ).toHaveLength(2);
  expect(q.eq).toHaveBeenCalledWith("snapshot->>organization_id", "own");
  expect(q.eq).toHaveBeenCalledWith("operation", "DELETE");
  expect(q.eq).toHaveBeenCalledWith("snapshot->>is_committed", "true");
  expect(q.lt).toHaveBeenCalledWith("id", "41");
  expect(items).toHaveLength(25);
  expect(next).toBe(16);
  expect(items[0]).toMatchObject({
    invoice: { number: "FV1" },
    currency: "CZK",
    amount: 250.5,
  });
  expect(items[1]).toMatchObject({ invoice: null, currency: null });
  expect(JSON.stringify(items)).not.toContain("private");
});
it("distinguishes an empty history from failure", async () => {
  q.limit
    .mockResolvedValueOnce({ data: [] })
    .mockResolvedValueOnce({ error: true });
  expect(await (await get()).json()).toEqual({ items: [], next: null });
  expect((await get()).status).toBe(503);
  expect(q.in).not.toHaveBeenCalled();
});
