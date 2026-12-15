import { test, expect } from "@playwright/test";
test.use({ storageState: { cookies: [], origins: [] } });
test("simulace je lokální i po změně šířky", async ({ page }) => {
  await page.goto("/simulace");
  const writes: string[] = [];
  page.on("request", (req) => {
    if (
      req.method() !== "GET" &&
      new URL(req.url()).pathname.startsWith("/api/")
    )
      writes.push(req.url());
  });
  for (const width of [320, 390, 768, 1440, 2560]) {
    await page.setViewportSize({ width, height: 850 });
    await page.getByText("Zkusit ukázková data").click();
    await expect(
      page.getByText("2 přesných shod", { exact: false }),
    ).toBeVisible();
    await page.getByRole("checkbox").first().check();
    await page.getByText("Faktury bez potvrzené shody (2)").click();
    await page.getByRole("checkbox").last().check();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByText("Vymazat data").click();
  }
  const upload = async (label: string, data: string) =>
    page.getByLabel(label, { exact: true }).setInputFiles({
      name: "test.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(data),
    });
  await upload(
    "Faktury",
    "Číslo faktury;VS;Částka;Měna;Vystaveno;Splatnost;Odběratel\nA;1;123;CZK;1.3.2026;15.3.2026;Studio\nB;2;500;CZK;1.3.2026;15.3.2026;Test",
  );
  await upload("Výpis", "ID;VS;Amount;Currency;Datum\nP1;1;123;CZK;1.3.2026");
  await expect(page.getByText("Přiřazení sloupců")).toHaveCount(2);
  await page.getByText("Porovnat soubory").click();
  await expect(page.getByText("Přesná shoda", { exact: true })).toBeVisible();
  await page.getByText("Faktury bez potvrzené shody (1)").click();
  await page.getByLabel("B · Test", { exact: false }).check();
  const download = page.waitForEvent("download");
  await page.getByText("Stáhnout výběr").click();
  const content = await (
    await import("node:fs/promises")
  ).readFile(await (await download).path(), "utf8");
  expect(content).toContain('"B";"Test"');
  expect(content).not.toContain("Studio");
  expect(writes).toEqual([]);
});
