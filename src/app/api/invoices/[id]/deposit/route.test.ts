import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const org = "10000000-0000-4000-8000-000000000001";
const mocks = vi.hoisted(() => ({ identity: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/auth", async () => ({
  getRequestIdentity: mocks.identity,
  canManageInvoices: (await import("@/lib/role-access")).canManageInvoices,
}));
vi.mock("@/lib/pilot/policy", () => ({ pilotOrg: (id: string) => id === org }));
import { POST } from "./route";

const id = "650e8400-e29b-41d4-a716-446655440000";
const post = (action = "issue_tax", origin = "https://example.test") =>
  POST(new Request(`https://example.test/api/invoices/${id}/deposit`, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ action }),
  }), { params: Promise.resolve({ id }) });
const as = (role: string, over = {}) => mocks.identity.mockResolvedValue({
  user: { id: "actor" }, membership: { organization_id: org, role }, service: { rpc: mocks.rpc }, support: null, ...over,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ error: null });
  as("accounting");
});

it("issues and withdraws the tax document for the signed-in company", async () => {
  expect((await post()).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("issue_deposit_tax", { target_org: org, actor_user: "actor", target_deposit: id });
  expect((await post("withdraw_tax")).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("withdraw_deposit_tax", expect.anything());
});
it("refuses viewers, support, companies outside the pilot, other sites and unknown actions", async () => {
  as("viewer");
  expect((await post()).status).toBe(403);
  as("admin", { support: { expiresAt: "2099-01-01", reason: "x" } });
  expect((await post()).status).toBe(403);
  as("admin", { membership: { organization_id: "other", role: "admin" } });
  expect((await post()).status).toBe(403);
  as("admin");
  expect((await post("issue_tax", "https://evil.test")).status).toBe(403);
  expect((await post("delete")).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("explains a known refusal and hides an unknown one", async () => {
  mocks.rpc.mockResolvedValueOnce({ error: { message: "deposit_settled" } });
  expect((await post("withdraw_tax")).status).toBe(409);
  mocks.rpc.mockResolvedValueOnce({ error: { message: "private diagnostics" } });
  const response = await post();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private");
});
