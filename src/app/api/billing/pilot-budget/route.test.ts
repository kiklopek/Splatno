import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "./route";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ getRequestIdentity: auth }));
vi.mock("@/lib/reminders", () => ({ todayInTimeZone: () => "2026-12-15" }));
vi.mock("@/lib/pilot/policy", () => ({
  pilotOrg: (id: string) => id === "pilot",
}));
const rpc = vi.fn();
const identity = {
  user: { id: "actor" },
  membership: { organization_id: "pilot", role: "admin" },
  service: { rpc },
};
function save(
  fields: Record<string, unknown> = {},
  origin = "https://test.invalid",
) {
  return POST(
    new Request("https://test.invalid/api/billing/pilot-budget", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        month: "2026-12",
        organization: "pilot",
        budget: 490,
        revision: 0,
        ...fields,
      }),
    }),
  );
}
describe("simulation budget", () => {
  beforeEach(() => {
    rpc.mockReset();
    auth.mockReset().mockResolvedValue(identity);
  });
  it("accepts admin changes and clearing the budget", async () => {
    rpc.mockResolvedValue({ data: 1, error: null });
    expect(await (await save()).json()).toEqual({
      month: "2026-12",
      revision: 1,
      budget: 490,
      simulation: true,
    });
    expect(rpc).toHaveBeenCalledWith("save_pilot_budget", {
      actor_user: "actor",
      target_org: "pilot",
      target_month: "2026-12-01",
      new_budget: 490,
      expected_revision: 0,
    });
    expect((await save({ budget: null })).status).toBe(200);
  });
  it("rejects foreign requests, support and non-admins", async () => {
    expect((await save({}, "https://other.invalid")).status).toBe(403);
    auth
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...identity, support: true })
      .mockResolvedValueOnce({
        ...identity,
        membership: { ...identity.membership, role: "accountant" },
      })
      .mockResolvedValueOnce({
        ...identity,
        membership: { ...identity.membership, organization_id: "not-pilot" },
      });
    for (const status of [401, 403, 403, 403])
      expect((await save()).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("requires a matching company, current month and valid inputs", async () => {
    for (const bad of [
      { organization: "x" },
      { budget: 1.2 },
      { budget: "490" },
      { budget: undefined },
      { revision: -1 },
    ]) {
      expect((await save(bad)).status).toBe(400);
    }
    expect((await save({ month: "2026-11" })).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("reports concurrent updates without leaking SQL errors", async () => {
    for (const error of [
      { message: "budget_changed" },
      { message: "month_changed" },
      { code: "23505" },
    ]) {
      rpc.mockResolvedValueOnce({ error });
      expect((await save()).status).toBe(409);
    }
    rpc.mockResolvedValueOnce({ error: { message: "secret" } });
    const response = await save();
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });
});
