import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeChain, fakeIdentity, fakeRequest } from "../__test-helpers__";

const mocks = vi.hoisted(() => ({ getRequestIdentity: vi.fn() }));

vi.mock("@/lib/auth", async () => {
  const roleAccess = await import("@/lib/role-access");
  return {
    getRequestIdentity: mocks.getRequestIdentity,
    canManageInvoices: roleAccess.canManageInvoices,
  };
});

const { GET, POST } = await import("./route");

const URL_ = "https://app.splatno.cz/api/payments/imports";

function uploadRequest(origin?: string) {
  const form = new FormData();
  form.set("file", new File(["074..."], "vypis.gpc"));
  return fakeRequest(URL_, { method: "POST", origin: origin ?? null, body: form as unknown as BodyInit });
}

describe("POST /api/payments/imports (upload a statement)", () => {
  beforeEach(() => mocks.getRequestIdentity.mockReset());
  afterEach(() => vi.unstubAllEnvs());

  it("rejects a cross-origin request before touching identity or the database", async () => {
    const response = await POST(uploadRequest("https://evil.example"));
    expect(response.status).toBe(403);
    expect(mocks.getRequestIdentity).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated request", async () => {
    mocks.getRequestIdentity.mockResolvedValue(null);
    const response = await POST(uploadRequest());
    expect(response.status).toBe(401);
  });

  it("rejects a viewer -- import requires accounting/admin", async () => {
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ role: "viewer" }));
    const response = await POST(uploadRequest());
    expect(response.status).toBe(403);
  });

  it("rejects accounting/admin alike when GPC_IMPORT_ENABLED=false, regardless of role", async () => {
    vi.stubEnv("GPC_IMPORT_ENABLED", "false");
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ role: "admin" }));
    const response = await POST(uploadRequest());
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error).toContain("GPC import");
  });

  it("rejects a role excluded by GPC_IMPORT_ROLES even though canManageInvoices would allow it", async () => {
    vi.stubEnv("GPC_IMPORT_ROLES", "admin");
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ role: "accounting" }));
    const response = await POST(uploadRequest());
    expect(response.status).toBe(403);
  });
});

describe("GET /api/payments/imports (archive list)", () => {
  beforeEach(() => mocks.getRequestIdentity.mockReset());

  it("rejects an unauthenticated request", async () => {
    mocks.getRequestIdentity.mockResolvedValue(null);
    const response = await GET(fakeRequest(URL_));
    expect(response.status).toBe(401);
  });
});

it("stages scoped CSV debits only as outgoing evidence", async () => {
  const account = "CZ6508000000192000145399";
  const rpc = vi.fn().mockResolvedValue({ data: { id: "statement", status: "review", revision: 1 }, error: null });
  const service = {
    from: (table: string) => fakeChain({ data: table === "organizations" ? { bank_account_czk: account } : [], error: null }),
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    rpc,
  };
  const identity = fakeIdentity({ service });
  mocks.getRequestIdentity.mockResolvedValue(identity);
  vi.stubEnv("SPLATNO_PILOT_ORGS", identity.membership.organization_id);
  try {
    const { csvSource } = await import("@/lib/bank-formats/mapped-csv");
    const text = "ID pohybu;Datum;Objem;Měna;VS;Název protiúčtu\nTX1;1.12.2026;-100;CZK;00123;Supplier";
    const form = new FormData();
    form.set("file", new File([text], "test.csv"));
    form.set("csvLayout", JSON.stringify({ account, headerLine: 1, map: csvSource(new TextEncoder().encode(text)).map }));
    const response = await POST(fakeRequest(URL_, { method: "POST", body: form }));
    expect(response.ok, await response.text()).toBe(true);
    expect(rpc.mock.calls[0][1].entry_rows[0]).toMatchObject({
      amount: -100, disposition: "ignored", external_id: expect.stringMatching(/^out:/),
      counterparty_name: "Supplier", variable_symbol: "123", proposed_invoice_ids: [],
    });
  } finally { vi.unstubAllEnvs(); }
});
