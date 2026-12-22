import { creationDocument, creationInput } from "@/lib/invoice-creation";
import { fixture, supplier } from "@/test/invoice-creation-fixtures";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeChain, fakeIdentity, fakeRequest, SOME_UUID } from "../../payments/__test-helpers__";

const mocks = vi.hoisted(() => ({ getRequestIdentity: vi.fn() }));
vi.mock("@/lib/auth", async () => ({
  getRequestIdentity: mocks.getRequestIdentity,
  canManageInvoices: (await import("@/lib/role-access")).canManageInvoices,
}));
const { PATCH, DELETE } = await import("./route");
const invoice = {
  id: SOME_UUID, invoice_number: "9001", counterparty_name: "Test",
  counterparty_email: "test@example.cz", amount: 100, amount_without_vat: 100,
  vat_rate: 0, currency: "CZK", issue_date: "2026-09-01", due_date: "2026-09-30",
  status: "paid", paid_amount: 100, money_evidence: null,
};
const patch = (body: unknown) => PATCH(fakeRequest(`https://app.splatno.cz/api/invoices/${SOME_UUID}`, {
  method: "PATCH", body: JSON.stringify(body),
}), { params: Promise.resolve({ id: SOME_UUID }) });

describe("invoice edit monetary guards", () => {
  beforeEach(() => {
    mocks.getRequestIdentity.mockReset();
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ service: {
      from: () => fakeChain({ data: invoice, error: null }),
    } }));
  });
  it("keeps an issued document instead of deleting its history", async () => {
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ service: { from: () => fakeChain({ data: { id: SOME_UUID, ...creationInput(creationDocument(fixture(), supplier)) }, error: null }), rpc: () => { throw new Error("Issued documents must not reach deletion"); } } }));
    const response = await DELETE(fakeRequest(`https://app.splatno.cz/api/invoices/${SOME_UUID}`, { method: "DELETE" }), { params: Promise.resolve({ id: SOME_UUID }) });
    expect(response.status).toBe(409);
  });
  it("cannot invent another payment when increasing an already paid total", async () => {
    const response = await patch({ amount: 200, amount_without_vat: 200 });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("Úprava faktury nesmí vytvářet platby");
  });
  it("cannot create an initial payment via invoice edit", async () => {
    const response = await patch({ money_evidence: {
      original_total:100,total_source:"manual",adjustment:0,adjustment_reason:"",
      adjustment_confirmed:false,initial_paid:50,initial_paid_confirmed:true,multi_rate:false,
    } });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("Počáteční úhradu");
  });
  it("rejects malformed monetary inputs without a server exception", async () => {
    expect((await patch({ amount: "not a number" })).status).toBe(400);
  });
  it("lets a final invoice covered by a deposit only be cancelled", async () => {
    const depositId = "650e8400-e29b-41d4-a716-446655440000";
    const part = { id: depositId, number: "ZF-1", net: 50000, tax: 10500, gross: 60500, breakdown: [{ rate: 21, net: 50000, tax: 10500, gross: 60500 }], tax_number: "DP-ZF-1" };
    const covered = { ...invoice, ...creationInput(creationDocument({ ...fixture(), customer_id: depositId, deposit_ids: [depositId] }, supplier, "", [part])), paid_amount: 0 };
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ service: { from: () => fakeChain({ data: covered, error: null }) } }));
    for (const body of [{ status: "pending" }, { status: "cancelled", paid_on: "2026-10-01" }, { reminders_paused: true }]) expect((await patch(body)).status).toBe(409);
    expect((await patch({ status: "cancelled" })).status).toBe(200);
  });
  it("explains why a used deposit cannot be reopened", async () => {
    mocks.getRequestIdentity.mockResolvedValue(fakeIdentity({ service: {
      from: () => fakeChain({ data: invoice, error: null }),
      rpc: async () => ({ data: null, error: { message: "deposit_settled" } }),
    } }));
    const response = await patch({ status: "pending" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "deposit_settled" });
  });
});
