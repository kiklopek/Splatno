import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async () => ({
  getRequestIdentity: auth,
  ...(await import("@/lib/role-access")),
}));
const query = {
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  gte: vi.fn().mockReturnThis(),
  lt: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  range: vi.fn(),
  single: vi.fn(),
};
const identity = { membership: { organization_id: "mine", role: "accounting" }, service: query };
const request = (month = "2026-12") =>
  GET(new Request("https://test.invalid/api/invoices/pohoda-export?organization=other&month=" + month));

const issued = (number: string, gross = 1210) => ({
  version: 1, request_id: "r", request_hash: "h", customer_id: "c",
  supplier: { name: "D", ico: "27082440", dic: "CZ27082440", address: "", email: "", vat_payer: true },
  customer: { name: "O", ico: "25596641", dic: "", address: "", email: "" },
  invoice_number: number, variable_symbol: number, issue_date: "2026-12-01", tax_date: "2026-12-01", due_date: "2026-12-15",
  currency: "CZK", payment_method: "bank", payment_account: "2100000007/2010",
  totals: { lines: [], net: 1000, tax: 210, gross, discounts: 0, breakdown: [{ rate: 21, net: 1000, tax: 210, gross: 1210 }] },
  public_note: "", internal_note: "", attachment: null,
});
const row = (number: string, extra: Record<string, unknown> = {}) => ({
  id: number, invoice_number: number, status: "pending", amount: 1210,
  money_evidence: { issued_document: issued(number) }, ...extra,
});

describe("POHODA export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue(identity);
    query.single.mockResolvedValue({ data: { ico: "27082440" }, error: null });
  });

  it("passes the exact Windows-1250 export to the workstation connector in check mode", async () => {
    const { transfer } = await import("../../../../../scripts/pohoda-mserver.mjs");
    query.range.mockResolvedValueOnce({ count: 1, data: [row("FV-2026-01")] });
    const file = Buffer.from(await (await request()).arrayBuffer());
    const status = "<mserver><status>idle</status><processing>0</processing><companyDetail><databaseName>demo.mdb</databaseName><year>2026</year><period>2026</period></companyDetail></mserver>";
    const fetch = vi.fn(async () => new Response(status));
    vi.stubGlobal("fetch", fetch);
    try {
      const result = await transfer({ org: "mine", ico: "27082440", database: "demo.mdb",
        url: "http://127.0.0.1:444", user: "test", password: "example" }, file, "", "check", async () => false);
      expect(result.ok).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ method: "GET" }));
    } finally { vi.unstubAllGlobals(); }
  });

  it("blocks viewers, support sessions and bad months before reading data", async () => {
    auth
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...identity, membership: { role: "viewer" } })
      .mockResolvedValueOnce({ ...identity, support: true });
    for (const status of [401, 403, 403]) expect((await request()).status).toBe(status);
    expect((await request("2026-13")).status).toBe(400);
    expect(query.from).not.toHaveBeenCalled();
  });

  it("reads only the signed-in company, exports Splatno-issued invoices and reports what it skipped", async () => {
    query.range.mockResolvedValueOnce({
      count: 4,
      data: [
        row("A1"),
        row("PDF", { money_evidence: null }),
        row("ST", { status: "cancelled" }),
        row("CH", { amount: 999 }),
      ],
    });
    const result = await request();
    expect(result.status).toBe(200);
    expect(query.eq).toHaveBeenCalledWith("organization_id", "mine");
    expect(query.eq).toHaveBeenCalledWith("id", "mine");
    expect(query.eq).not.toHaveBeenCalledWith(expect.anything(), "other");
    expect(result.headers.get("Content-Disposition")).toContain("splatno-pohoda-faktury-2026-12.xml");
    expect(result.headers.get("X-Splatno-Exported")).toBe("1");
    const skipped = JSON.parse(decodeURIComponent(result.headers.get("X-Splatno-Skipped")!));
    expect(skipped.map((s: { invoice_number: string }) => s.invoice_number)).toEqual(["ST", "CH"]);
    const xml = new TextDecoder("windows-1250").decode(await result.arrayBuffer());
    expect(xml).toContain("<typ:numberRequested>A1</typ:numberRequested>");
    expect(xml).not.toContain(">PDF<");
  });

  it("includes every exception with the same XML even past the header limit", async () => {
    const data = [row("A1"), ...Array.from({ length: 75 }, (_, i) => row("ST" + i, { status: "cancelled" }))];
    query.range.mockResolvedValue({ count: data.length, data });
    const direct = await request();
    expect(direct.headers.get("X-Splatno-Skipped-Count")).toBe("75");
    expect(direct.headers.get("X-Splatno-Skipped")!.length).toBeLessThanOrEqual(4096);
    const report = await request("2026-12&report=full");
    const body = await report.formData();
    expect(body.get("exported")).toBe("1");
    const skipped = JSON.parse(String(body.get("skipped")));
    expect(skipped).toHaveLength(75);
    expect(skipped[74].invoice_number).toBe("ST74");
    expect(new Uint8Array(await (body.get("xml") as Blob).arrayBuffer()))
      .toEqual(new Uint8Array(await direct.arrayBuffer()));
  });

  it("changes batch identity when the exported invoices for the same month change", async () => {
    query.range
      .mockResolvedValueOnce({ count: 1, data: [row("A1")] })
      .mockResolvedValueOnce({ count: 1, data: [row("B1")] });
    const batch = async () => /<dat:dataPack id="([^"]+)"/.exec(await (await request()).text())?.[1];
    const first = await batch();
    expect(first).toMatch(/^splatno-2026-12-[a-f0-9]{32}$/);
    expect(await batch()).not.toBe(first);
  });

  it("refuses without the company's IČO and when the data changes between pages", async () => {
    query.single.mockResolvedValueOnce({ data: { ico: null }, error: null });
    expect((await request()).status).toBe(409);
    query.range
      .mockResolvedValueOnce({ count: 501, data: Array.from({ length: 500 }, (_, i) => row("N" + i)) })
      .mockResolvedValueOnce({ count: 502, data: [row("X")] });
    expect((await request()).status).toBe(409);
  });

  it("returns 404 with reasons when nothing can be exported", async () => {
    query.range.mockResolvedValueOnce({ count: 1, data: [row("EUR", { money_evidence: { issued_document: { ...issued("EUR"), currency: "EUR" } } })] });
    const result = await request();
    expect(result.status).toBe(404);
    expect((await result.json()).skipped[0].invoice_number).toBe("EUR");
  });
});
