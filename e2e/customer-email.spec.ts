import { expect, test } from "@playwright/test";
import { requireWorkspaceSession } from "./session";

// Seznam zákazníků se vykresluje na serveru (customers/page.tsx), takže mock
// /api/customers v prohlížeči se ho nedotkne. Spec proto pracuje s prvním
// skutečným zákazníkem firmy a zachytí jen ukládání: žádný zákazník, faktura
// ani e-mail se nezmění. Bez zákazníka se přeskočí.
//
// Oprávnění čtenáře hlídá server (src/app/api/customers/[id]/route.test.ts:
// role viewer dostane 403) a rozhraní čtenáři tlačítko úpravy vůbec
// nevykreslí (customers-client.tsx), proto tu samostatný test nemá.
test("úprava kontaktu zákazníka: zrušení, chyba a uložení e-mailu", async ({ page }) => {
  await page.goto("/customers");
  if (await requireWorkspaceSession(page, "úprava e-mailu zákazníka")) return;
  const row = page.locator(".customers-list-table tbody tr").first();
  const empty = page.getByText("Zatím žádní zákazníci", { exact: true });
  await expect(row.or(empty)).toBeVisible();
  test.skip(await empty.isVisible(), "Testovací firma nemá žádného zákazníka");
  const overview = row.locator(".customer-overview");
  if (await overview.isVisible() && await overview.getAttribute("aria-expanded") === "false") {
    await overview.click();
    await expect(overview).toHaveAttribute("aria-expanded", "true");
  }
  const edit = row.getByRole("button", { name: /^Upravit e-mail zákazníka / });
  await expect(edit).toBeEnabled();
  const label = (await edit.getAttribute("aria-label"))!;
  const name = label.replace("Upravit e-mail zákazníka ", "");

  let fail = true;
  const requests: unknown[] = [];
  await page.route("**/api/customers/*", async (route) => {
    if (route.request().method() === "GET") return route.fallback();
    requests.push(route.request().postDataJSON());
    if (fail) return route.fulfill({ status: 400, json: { error: "Testovací chyba kontaktu." } });
    const { email } = route.request().postDataJSON();
    return route.fulfill({ json: { customer: { id: "mock", email }, updated_invoice_count: 2 } });
  });

  await edit.click();
  const input = page.getByRole("textbox", { name: `E-mail zákazníka ${name}`, exact: true });
  await input.fill("discard@example.cz");
  const contact = row.locator(".customer-contact-cell");
  await expect(contact).toBeVisible();
  expect(await contact.evaluate(cell => cell.scrollWidth - cell.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Zrušit úpravu e-mailu", exact: true }).click();
  await expect(page.getByText("discard@example.cz")).toHaveCount(0);
  expect(requests).toHaveLength(0);

  await edit.click();
  await input.fill("adam@example.cz");
  await expect(page.getByText("Změní se i příjemce upomínek u neuhrazených faktur.")).toBeVisible();
  await page.getByRole("button", { name: "Uložit e-mail", exact: true }).click();
  await expect(page.locator(".customer-email-form").getByRole("alert")).toHaveText("Testovací chyba kontaktu.");
  await expect(input).toHaveValue("adam@example.cz");

  fail = false;
  await input.press("Enter");
  // Seznam se po uložení znovu načte ze serveru; ukládání je tu zachycené,
  // takže se ověřuje potvrzení a odeslaná data, ne zobrazený e-mail.
  await expect(page.getByRole("status")).toContainText("Aktualizované neuhrazené faktury: 2");
  expect(requests).toEqual([{ email: "adam@example.cz" }, { email: "adam@example.cz" }]);
});
