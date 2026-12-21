import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { POST } from "./route";
import { getRequestIdentity } from "@/lib/auth";
import { isSameOriginMutation } from "@/lib/request-security";
vi.mock("@/lib/auth", () => ({ getRequestIdentity: vi.fn() }));
vi.mock("@/lib/request-security", () => ({ isSameOriginMutation: vi.fn() }));
const query = {
  update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  not: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn().mockResolvedValue({ data: { id: "org" } }),
};
const service = { from: vi.fn(() => query) };
function login(role = "admin", support = false) {
  vi.mocked(getRequestIdentity).mockResolvedValue({
    user: { id: "admin" },
    membership: { organization_id: "org", role },
    support,
    service,
  } as unknown as Awaited<ReturnType<typeof getRequestIdentity>>);
}
function change(enable = true, organization = "org", confirm = "exact-kb") {
  return POST(
    new Request("https://localhost/api/automation", {
      method: "POST",
      body: JSON.stringify({ enable, organization, confirm }),
    }),
  );
}
beforeEach(() => {
  vi.stubEnv("SPLATNO_PILOT_ORGS", "org");
  vi.stubEnv("SPLATNO_PILOT_READY", "org");
  vi.stubEnv("PAYMENT_RECONCILIATION_MODE", "automatic");
  vi.mocked(isSameOriginMutation).mockReturnValue(true);
  login();
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
it("refuses other firms, support sessions and non-admins before data access", async () => {
  expect((await change(true, "different")).status).toBe(400);
  login("admin", true);
  expect((await change()).status).toBe(403);
  login("accounting");
  expect((await change()).status).toBe(403);
  vi.mocked(isSameOriginMutation).mockReturnValue(false);
  expect((await change()).status).toBe(403);
  expect(service.from).not.toHaveBeenCalled();
});
it("requires approval and provisioning and allows disabling after shutdown", async () => {
  expect((await change(true, "org", "")).status).toBe(409);
  vi.stubEnv("SPLATNO_PILOT_READY", "");
  expect((await change()).status).toBe(409);
  expect(service.from).not.toHaveBeenCalled();
  expect((await change(false)).status).toBe(200);
  expect(query.update).toHaveBeenCalledWith({
    auto_booking: "off",
    pilot_approved_at: null,
    pilot_approved_by: null,
  });
});
it("binds consent to current user and company", async () => {
  expect((await change()).status).toBe(200);
  expect(query.eq).toHaveBeenCalledWith("id", "org");
  expect(query.is).toHaveBeenCalledWith("pilot_approved_at", null);
  expect(query.update).toHaveBeenCalledWith(
    expect.objectContaining({ auto_booking: "vs", pilot_approved_by: "admin" }),
  );
});
