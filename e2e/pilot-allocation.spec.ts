import { expect, test } from "@playwright/test";
import { requireWorkspaceSession } from "./session";

test("split a simulated outgoing payment between two bills on mobile", async ({
  page,
}) => {
  test.skip(
    process.env.E2E_PILOT !== "1",
    "Requires an enabled pilot organization",
  );
  const entry = "079b6cf6-c810-47a6-a308-573b1d105518";
  const rows = [1, 2].map((n) => ({
    id: "00000000-0000-4000-8000-00000000000" + n,
    revision: n,
    supplier: "Test",
    document_number: "FP" + n,
    amount_minor: 8000,
    paid_minor: 0,
    currency: "CZK",
    due_date: "2026-12-01",
    state: "open",
  }));
  let submitted: unknown;
  await page.route("**/api/pilot/finance**", (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      submitted = req.postDataJSON();
      return route.fulfill({ json: { count: 2 } });
    }
    const view = new URL(req.url()).searchParams.get("view");
    if (view === "bills") return route.fulfill({ json: { rows, total: 2 } });
    if (view === "debits" && !submitted)
      return route.fulfill({
        json: [
          {
            id: entry,
            counterparty_name: "Test",
            currency: "CZK",
            booked_on: "2026-12-01",
            minor: 10000,
          },
        ],
      });
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/invoices/received");
  if (await requireWorkspaceSession(page, "přijaté faktury")) return;
  await page.getByText("Ručně spárovat odchozí platbu").click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Vybrat platbu").click();
  await button("Přiřadit").first().click();
  const submit = button("Spárovat platbu");
  await expect(submit).toBeDisabled();
  await page.getByLabel(/Test · FP1/).fill("40,01");
  await button("Přiřadit").click();
  await expect(submit).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  await submit.click();
  await button("Potvrdit rozdělení").click();
  await expect(page.getByText(/Platba spárována/)).toBeVisible();
  expect(submitted).toMatchObject({
    state: "allocate",
    entry,
    parts: [
      { id: rows[0].id, revision: 1, amount: "40,01" },
      { id: rows[1].id, revision: 2, amount: "59.99" },
    ],
  });
});
