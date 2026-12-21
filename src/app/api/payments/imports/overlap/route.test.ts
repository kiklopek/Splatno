import { beforeEach, describe, it, expect, vi } from "vitest";
import { GET } from "./route";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async () => ({
  ...(await import("@/lib/role-access")),
  getRequestIdentity: auth,
}));
const id = "00000000-0000-4000-8000-000000000001";
const rpc = vi.fn();
const user = {
  membership: { organization_id: "own", role: "accounting" },
  user: { id: "actor" },
  service: { rpc },
};
const get = (entry = id) =>
  GET(
    new Request(
      "https://example.invalid/?organization=other&entry_id=" + entry,
    ),
  );
describe("statement comparisons", () => {
  beforeEach(() => {
    rpc.mockReset();
    auth.mockReset().mockResolvedValue(user);
  });
  it("bounds the response and derives both IDs from the session", async () => {
    rpc.mockResolvedValue({
      data: Array.from({ length: 6 }, (_, i) => ({ external_id: String(i) })),
    });
    const res = await get();
    expect(rpc).toHaveBeenCalledWith("statement_overlap_details", {
      target_org: "own",
      actor_user: "actor",
      target_entry: id,
    });
    expect(res.headers.get("cache-control")).toContain("no-store");
    const result = await res.json();
    expect(result.more).toBe(true);
    expect(result.items).toHaveLength(5);
  });
  it("refuses unsupported callers and malformed input", async () => {
    auth
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...user, support: true })
      .mockResolvedValueOnce({
        ...user,
        membership: { ...user.membership, role: "viewer" },
      });
    for (const status of [401, 403, 403])
      expect((await get()).status).toBe(status);
    expect((await get("bad")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("hides inaccessible rows and internal database failures", async () => {
    rpc
      .mockResolvedValueOnce({ error: { message: "invalid_overlap_entry" } })
      .mockRejectedValueOnce(Error("private"));
    expect((await get()).status).toBe(404);
    const res = await get();
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("private");
  });
});
