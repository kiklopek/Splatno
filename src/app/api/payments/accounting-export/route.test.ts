import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { csvIdentity } from "@/lib/bank-formats/csv-identity";
import { czechAccountToIban } from "@/lib/czech-payment";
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
};
const identity = {
  membership: { organization_id: "mine", role: "accounting" },
  service: query,
};
const request = (month = "2026-12") =>
  GET(
    new Request(
      "https://test.invalid/api/payments/accounting-export?organization=other&month=" +
        month,
    ),
  );
const pay = {
  id: "1",
  amount: 123,
  currency: "CZK",
  external_id: "ref",
  booked_on: "2026-12-02",
  match_status: "unmatched",
  source: "bank_import",
  allocations: [],
};
describe("export scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue(identity);
  });
  it("blocks viewers, support sessions and unknown months before selecting data", async () => {
    auth
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...identity, membership: { role: "viewer" } })
      .mockResolvedValueOnce({ ...identity, support: true });
    for (const status of [401, 403, 403])
      expect((await request()).status).toBe(status);
    expect((await request("2026-00")).status).toBe(400);
    expect(query.from).not.toHaveBeenCalled();
  });
  it("uses only the authenticated firm and returns all pages", async () => {
    query.range
      .mockResolvedValueOnce({ count: 2, data: [pay] })
      .mockResolvedValueOnce({ count: 2, data: [{ ...pay, id: "2" }] });
    const result = await request();
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(query.eq).toHaveBeenCalledWith("organization_id", "mine");
    expect(query.eq).toHaveBeenCalledWith(
      "allocations.organization_id",
      "mine",
    );
    expect(query.eq).toHaveBeenCalledWith("allocations.is_committed", true);
    expect(query.gte).toHaveBeenCalledWith("booked_on", "2026-12-01");
    expect(query.lt).toHaveBeenCalledWith("booked_on", "2027-01-01");
    expect((await result.text()).split("\r\n")).toHaveLength(3);
  });
  it("never returns a partial file", async () => {
    query.range
      .mockResolvedValueOnce({ count: 2, data: [pay] })
      .mockResolvedValueOnce({ count: 1, data: [] })
      .mockResolvedValueOnce({ count: 0, data: [] })
      .mockResolvedValueOnce({ count: 10001, data: [pay] })
      .mockResolvedValueOnce({ error: true });
    for (const status of [409, 404, 413, 503])
      expect((await request()).status).toBe(status);
  });
});

describe("export – původní ID scoped CSV", () => {
  const account = czechAccountToIban("6786420257/0100")!;
  const id = (() => {
    const r = csvIdentity({ account, accountVerified: true, currency: "CZK", rawId: "77" });
    if (!r.ok) throw Error(r.reason);
    return r.externalId;
  })();
  const entry = (org = "mine", importOrg = org, original: string | null = "77") => ({
    organization_id: org,
    csv_original_id: original,
    import: { organization_id: importOrg, statement_account: account },
  });
  const scoped = (sources: unknown[]) => ({ ...pay, external_id: id, sources });
  const lines = async (r: Response) => (await r.text()).replace(/^\uFEFF/, "").split("\r\n");

  beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue(identity);
  });
  it("načte zdroj jen z vlastní firmy a ukáže původní ID i účet", async () => {
    query.range.mockResolvedValueOnce({ count: 1, data: [scoped([entry()])] });
    const r = await request();
    expect(r.status).toBe(200);
    expect(query.eq).toHaveBeenCalledWith("sources.organization_id", "mine");
    expect(query.select.mock.calls[0][0]).toContain("csv_original_id");
    const [head, row] = await lines(r);
    expect(head).toContain('"Interní reference";"Účet výpisu"');
    expect(row).toContain('"1";"77";"Banka"');
    expect(row).toContain(`"${id}";"${account}"`);
  });
  it.each([
    ["záznam výpisu z cizí firmy", entry("other", "other")],
    ["import z cizí firmy", entry("mine", "other")],
  ])("%s → 503, žádný soubor", async (_l, bad) => {
    query.range.mockResolvedValueOnce({ count: 1, data: [scoped([bad])] });
    expect((await request()).status).toBe(503);
  });
  it("nesoulad hashe a původního ID → 503, žádný soubor", async () => {
    query.range.mockResolvedValueOnce({ count: 1, data: [scoped([entry("mine", "mine", "78")])] });
    expect((await request()).status).toBe(503);
  });
  it("pohyb bez zdroje zachová starší ID a prázdný účet", async () => {
    query.range.mockResolvedValueOnce({ count: 1, data: [{ ...pay, sources: [] }] });
    const [, row] = await lines(await request());
    expect(row).toContain('"1";"ref";"Banka"');
    expect(row).toMatch(/"ref";""$/);
  });
  it.each(["42703", "PGRST200", "PGRST204"])(
    "chybí-li sloupec ve zdroji (%s), export se vrátí ke staršímu formátu",
    async (code) => {
      query.range
        .mockResolvedValueOnce({ error: { code } })
        .mockResolvedValueOnce({ count: 1, data: [pay] });
      const r = await request();
      expect(r.status).toBe(200);
      expect(query.select.mock.calls[1][0]).not.toContain("csv_original_id");
      // filtr zdroje jen v prvním (neúspěšném) dotazu, ne v opakovaném
      expect(
        query.eq.mock.calls.filter(([k]) => k === "sources.organization_id"),
      ).toHaveLength(1);
      expect(query.eq).toHaveBeenCalledWith("allocations.organization_id", "mine");
      const [head] = await lines(r);
      expect(head).not.toContain("Interní reference");
      expect(head.endsWith('"Stav platby"')).toBe(true);
    },
  );
  it("jiná chyba se za chybějící sloupec nevydává", async () => {
    query.range.mockResolvedValueOnce({ error: { code: "57014" } });
    expect((await request()).status).toBe(503);
    expect(query.range).toHaveBeenCalledTimes(1);
  });
  it("starší formát nevznikne uprostřed stránkování", async () => {
    query.range
      .mockResolvedValueOnce({ count: 2, data: [{ ...pay, sources: [] }] })
      .mockResolvedValueOnce({ error: { code: "42703" } });
    expect((await request()).status).toBe(503);
    expect(query.range).toHaveBeenCalledTimes(2);
  });
});
