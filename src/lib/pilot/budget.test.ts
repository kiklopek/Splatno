import { describe, expect, it } from "vitest";
import { budgetProjection, validBudget } from "./budget";
import { estimate } from "./model";

describe("monthly simulation", () => {
  it.each([
    [490, 50],
    [493, 50],
    [494, 51],
    [1289, 249],
    [1290, 250],
    [1291, 250],
    [1292, 251],
    [2789, 999],
    [2790, 1000],
    [2791, 1001],
    [2800, 1010],
  ])("fits %i CZK without rounding up", (budget, expected) => {
    const result = budgetProjection(1100, 1100, budget)!;
    expect(result.covered).toBe(expected);
    expect(result.manual + result.covered).toBe(1100);
    expect(result.price).toBe(estimate(expected, 1100).price);
    expect(result.price! + result.remaining).toBe(budget);
    expect(estimate(expected + 1, 1100).price).toBeGreaterThan(budget);
  });
  it("distinguishes no limit, zero, base and warning", () => {
    expect(budgetProjection(20, 50, null)).toBeNull();
    expect(budgetProjection(20, 50, 0)).toMatchObject({
      state: "below_base",
      price: null,
      manual: 20,
      shortfall: 490,
    });
    expect(budgetProjection(0, 0, 490)).toMatchObject({
      state: "near",
      price: 490,
      manual: 0,
    });
    expect(budgetProjection(0, 0, 613)?.state).toBe("ok");
    expect(budgetProjection(0, 0, 612)?.state).toBe("near");
  });
  it("rejects malformed or out of range values", () => {
    for (const value of [
      "490",
      null,
      undefined,
      NaN,
      Infinity,
      -1,
      1.5,
      10000001,
    ])
      expect(validBudget(value)).toBe(false);
  });
});
