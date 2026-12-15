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
  const empty = page.getByText("Zatím žádní zákazníci", { exact: true });
  await expect(toggle.or(empty)).toBeVisible();
  test.skip(await empty.isVisible(), "Žádní zákazníci v testovací firmě");
  const row = page.locator(".customers-list-table tbody tr").first();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(row.locator(".customer-contact-cell")).toBeVisible();
  await expect(row.locator(".customer-identity")).toBeVisible();
  await toggle.click();
  await expect(row.locator(".customer-contact-cell")).toBeHidden();
  // Délka jména v testovací firmě není zaručena. Měníme pouze text v DOM.
  const overflow = await toggle.evaluate(async el => {
    const name = el.querySelector("strong")!;
    name.textContent = "Mezinárodní" + "společnost".repeat(10) + " s.r.o.";
    let worst = 0;
    for (let frame = 0; frame < 16; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      worst = Math.max(worst, el.scrollWidth - el.clientWidth);
    }
    return worst;
  });
  expect(overflow).toBeLessThanOrEqual(1);
});
