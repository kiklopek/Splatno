import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { getRequestIdentity } from "@/lib/auth";
import { followupLabel } from "@/lib/pilot/followup";
vi.mock("@/lib/auth", () => ({
  getRequestIdentity: vi.fn(),
  canManageInvoices: (role: string) => role === "accounting",
}));
vi.mock("@/lib/request-security", () => ({ isSameOriginMutation: () => true }));
const rpc = vi.fn();
function identity(role = "accounting", support = false) {
  vi.mocked(getRequestIdentity).mockResolvedValue({
    membership: { role, organization_id: "org" },
    user: { id: "actor" },
    service: { rpc },
    support,
  } as unknown as Awaited<ReturnType<typeof getRequestIdentity>>);
}
function save(changes: Record<string, unknown> = {}) {
  return POST(
    new Request("https://localhost/api/work-items", {
      method: "POST",
      body: JSON.stringify({
        organization: "org",
        revision: 0,
        updated: "2026-07-01T10:00:00Z",
        id: "aaaaaaaa-0000-0000-0000-000000000001",
        kind: "promise",
        date: "2099-01-01",
        note: "",
        ...changes,
      }),
    }),
  );
}
beforeEach(() => {
  identity();
  vi.stubEnv("SPLATNO_PILOT_ORGS", "org");
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
it("vynucuje oprávnění a oddělení firem", async () => {
  expect((await save({ organization: "other" })).status).toBe(400);
  identity("viewer");
  expect((await save()).status).toBe(403);
  identity("accounting", true);
  expect((await save()).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});
it("odmítá neplatné termíny a spor bez popisu", async () => {
  for (const bad of [
    { date: "2099-02-29" },
    { date: "2001-01-01" },
    { kind: "dispute" },
    { kind: "resolved" },
    { revision: -1 },
  ])
    expect((await save(bad)).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it("chrání před souběžnými úpravami", async () => {
  rpc
    .mockResolvedValueOnce({ data: 1 })
    .mockResolvedValueOnce({ error: { code: "40001" } });
  expect((await save()).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    "save_pilot_followup",
    expect.objectContaining({
      target_org: "org",
      actor_user: "actor",
      expected_revision: 0,
    }),
  );
  expect((await save()).status).toBe(409);
});
it("rozlišuje termín kontroly, zpoždění a vyřešení", () => {
  const event = {
    revision: 1,
    kind: "promise",
    created_at: "",
    follow_on: "2026-11-02",
    note: "",
  };
  expect(followupLabel(event, "2026-11-02")).toBe("Slíbeno na dnes");
  expect(followupLabel(event, "2026-11-03")).toBe("Slib po termínu");
  expect(followupLabel({ ...event, kind: "dispute" }, "2026-11-03")).toBe(
    "Prověřit spor",
  );
  expect(
    followupLabel({ ...event, kind: "resolved" }, "2026-11-03"),
  ).toBeNull();
});
