import { expect, test } from "@playwright/test";
import { requireWorkspaceSession } from "./session";

test("mobile invoice review stays reachable without issuing an invoice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/invoices/create");
  if (await requireWorkspaceSession(page, "náhled faktury")) return;
  const review = page.getByRole("button", { name: "Ke kontrole" });
  await expect(review).toBeInViewport({ ratio: 1 });
  const item = page.getByLabel("Název položky 1", { exact: true });
  const previous = await item.inputValue();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(review).toBeHidden();
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(review).toBeInViewport({ ratio: 1 });
  await review.click();
  await expect(page.getByRole("complementary", { name: "Náhled a dokončení faktury" })).toBeFocused();
  await expect(item).toHaveValue(previous);
});

test("customer card reveals contacts and wraps a long company name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/customers");
  if (await requireWorkspaceSession(page, "detail zákazníka")) return;
  const toggle = page.locator(".customer-overview").first();
  if (!await toggle.count()) return test.skip(true, "Žádní zákazníci v testovací firmě");
  const row = page.locator(".customers-list-table tbody tr").first();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(row.locator(".customer-contact-cell")).toBeVisible();
  await expect(row.locator(".customer-identity")).toBeVisible();
  await toggle.click();
  await expect(row.locator(".customer-contact-cell")).toBeHidden();
  expect(await toggle.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
