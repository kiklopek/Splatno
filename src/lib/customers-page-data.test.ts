import { expect, it, vi } from "vitest";
import type { RequestIdentity } from "./auth";
import { loadCustomersPageData } from "./customers-page-data";

const balance = {
  currency: "CZK",
  total_invoiced: 1000,
  outstanding: 1000,
  overdue_amount: 0,
};
function fixture(rows: object[], count = rows.length) {
  const range = vi.fn((start: number, end: number) => ({
    data: rows.slice(start, end + 1),
    count,
    error: null,
  }));
  const rpc = vi.fn(() => ({ order: () => ({ range }) }));
  const identity = {
    service: { rpc },
    membership: { organization_id: "owner", role: "accounting" },
  } as unknown as RequestIdentity;
  return { rpc, range, identity };
}
it("keeps all customer currencies across response pages", async () => {
  const balances = [
    balance,
    { ...balance, currency: "EUR", outstanding: 70, total_invoiced: 100 },
  ];
  const { rpc, range, identity } = fixture(
    Array.from({ length: 501 }, (_, n) => ({ id: String(n), balances })),
  );
  const result = await loadCustomersPageData(identity);
  expect(result.customers[500].balances).toEqual(balances);
  expect(range).toHaveBeenLastCalledWith(500, 999);
  expect(rpc).toHaveBeenCalledWith(
    "customer_balances",
    { target_org: "owner" },
    { count: "exact" },
  );
});
it("rejects incomplete or invalid aggregates and prevents anonymous reads", async () => {
  await expect(loadCustomersPageData(null)).rejects.toMatchObject({
    status: 401,
  });
  await expect(
    loadCustomersPageData(fixture([], 2).identity),
  ).rejects.toMatchObject({ status: 503 });
  for (const row of [
    { ...balance, currency: "bad" },
    { ...balance, outstanding: null },
    { ...balance, overdue_amount: 1.101 },
  ])
    await expect(
      loadCustomersPageData(fixture([{ id: "a", balances: [row] }]).identity),
    ).rejects.toMatchObject({ status: 503 });
});
