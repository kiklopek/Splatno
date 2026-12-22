import { describe, expect, it } from "vitest";
import { emptyDashboardData } from "@/lib/dashboard-summary";
import {
  dashboardBeforeDue,
  dashboardComparisonRange,
  dashboardAmountSearchHref,
  dashboardMonthlyStatuses,
  dashboardTrendGroups,
  dashboardAxis,
  dashboardPaidShare,
} from "./dashboard-presentation";

describe("dashboard presentation contracts", () => {
  it("separates invoices before due from overdue counts and balances per currency", () => {
    const before = dashboardBeforeDue({
      ...emptyDashboardData, active_count: 5, overdue_count: 2,
      open_totals: { CZK: 1000.31, EUR: 250.15 },
      overdue_totals: { CZK: 300.1 },
    });
    expect(before).toEqual({ count: 3, totals: { CZK: 700.21, EUR: 250.15 } });
  });
  it("shows zero before due when all open invoices are overdue, without duplicating them", () => {
    expect(dashboardBeforeDue({
      ...emptyDashboardData, active_count: 35, overdue_count: 35,
      open_totals: { CZK: 1839570.23 }, overdue_totals: { CZK: 1839570.23 },
    })).toEqual({ count: 0, totals: { CZK: 0 } });
    expect(dashboardBeforeDue(emptyDashboardData)).toEqual({ count: 0, totals: {} });
  });

  it("reports the paid share and never rounds an open invoice away", () => {
    expect(dashboardPaidShare({ active_count: 25 }, 99)).toEqual({ paid: 99, total: 124, percent: 80 });
    expect(dashboardPaidShare({ active_count: 1 }, 999)?.percent).toBe(99);
    expect(dashboardPaidShare({ active_count: 0 }, 5)?.percent).toBe(100);
  });
  it("does not turn an unavailable or empty count into a percentage", () => {
    for (const count of [undefined, -1, 1.5, NaN]) expect(dashboardPaidShare({ active_count: 2 }, count)).toBeNull();
    expect(dashboardPaidShare({ active_count: 0 }, 0)).toBeNull();
  });
  it.each([0, 1, 7, 160, 9_999, 187_400, 200_000, 1_020_000, 4.2e9])("covers %s with a few round axis steps", (maximum) => {
    const { top, ticks } = dashboardAxis(maximum, "CZK");
    expect(top).toBeGreaterThanOrEqual(maximum);
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.length).toBeLessThanOrEqual(4);
    expect(ticks[0].label).toBe("0");
    expect(ticks.at(-1)!.value).toBe(top);
  });
  it("labels the axis in the unit and currency of the chart", () => {
    expect(dashboardAxis(187_400, "CZK").ticks.map((tick) => tick.label)).toEqual(["0", "100 tis. Kč", "200 tis. Kč"]);
    expect(dashboardAxis(1_020_000, "EUR").ticks.at(-1)!.label).toBe("1,5 mil. €");
  });
});

describe("monthly invoice balance composition", () => {
  const month = (key: string, issued: number, paid: number) => ({
    key,
    issued,
    paid,
    count: 1,
  });
  it("counts partial settlements once and excludes cancelled balances from the stack", () => {
    const result = dashboardMonthlyStatuses(
      { monthly: [month("2026-10", 150000, 55000)] },
      {
        paid: { monthly: [month("2026-10", 40000, 40000)] },
        pending: { monthly: [month("2026-10", 50000, 10000)] },
        overdue: { monthly: [month("2026-10", 35000, 5000)] },
      },
    );
    // Original totals retain a cancelled invoice (25,000 / 0); the stack does not.
    expect(result).toEqual([
      {
        key: "2026-10",
        issued: 150000,
        reportPaid: 55000,
        paid: 55000,
        pending: 40000,
        overdue: 30000,
        total: 125000,
      },
    ]);
  });
  it("joins by issue month rather than array position and retains months without live balances", () => {
    const result = dashboardMonthlyStatuses(
      { monthly: [month("2026-02", 200, 0), month("2026-01", 90, 10)] },
      {
        paid: { monthly: [] },
        pending: { monthly: [month("2026-01", 60, 10)] },
        overdue: { monthly: [month("2026-03", 30, 5)] },
      },
    );
    expect(
      result.map(({ key, paid, pending, overdue, total }) => ({
        key,
        paid,
        pending,
        overdue,
        total,
      })),
    ).toEqual([
      { key: "2026-01", paid: 10, pending: 50, overdue: 0, total: 60 },
      { key: "2026-02", paid: 0, pending: 0, overdue: 0, total: 0 },
      { key: "2026-03", paid: 5, pending: 0, overdue: 25, total: 30 },
    ]);
  });
  it("does not substitute invented zero values while a required report is unavailable", () => {
    expect(dashboardMonthlyStatuses({ monthly: [] }, undefined)).toEqual([]);
    expect(
      dashboardMonthlyStatuses(undefined, {
        paid: { monthly: [] },
        pending: { monthly: [] },
        overdue: { monthly: [] },
      }),
    ).toEqual([]);
  });
});

describe("dashboard amount search suggestion", () => {
  it.each([
    [
      "125 000,50 Kč",
      "/invoices?amount_min=125000.5&amount_max=125000.5&currency=CZK",
    ],
    ["10 EUR", "/invoices?amount_min=10&amount_max=10&currency=EUR"],
    ["0", "/invoices?amount_min=0&amount_max=0"],
  ])("uses existing filters for %s", (query, href) =>
    expect(dashboardAmountSearchHref(query)).toBe(href),
  );
  it.each([
    "",
    "ACME",
    "FV-2026-001",
    "1.2.3",
    "-100",
    "1e9",
    "99999999999999999999999999",
  ])("keeps %s as text search only", (query) =>
    expect(dashboardAmountSearchHref(query)).toBeNull(),
  );
});

describe("KPI count comparison", () => {
  it("uses disjoint 30-day windows across a leap day", () =>
    expect(dashboardComparisonRange("2024-03-01")).toEqual({
      current: { from: "2024-02-01", to: "2024-03-01" },
      previous: { from: "2024-01-02", to: "2024-01-31" },
    }));
});

describe("complete-history chart grouping", () => {
  it("retains all monthly values while grouping a long history into readable bars", () => {
    const rows = Array.from({ length: 240 }, (_, index) => ({
      key: `${2007 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`,
      issued: 100,
      reportPaid: 50,
      paid: 50,
      pending: 30,
      overdue: 20,
      total: 100,
    }));
    const grouped = dashboardTrendGroups(rows);
    expect(grouped.length).toBeLessThanOrEqual(12);
    expect(grouped.reduce((sum, row) => sum + row.total, 0)).toBe(24000);
    expect(grouped.reduce((sum, row) => sum + row.paid, 0)).toBe(12000);
    expect(rows).toHaveLength(240);
    expect(rows[0].total).toBe(100);
  });
  it("keeps the reference monthly layout for up to twelve months", () => {
    const rows = [
      {
        key: "2026-10",
        issued: 100,
        reportPaid: 50,
        paid: 50,
        pending: 30,
        overdue: 20,
        total: 100,
      },
    ];
    expect(dashboardTrendGroups(rows)).toBe(rows);
  });
});
