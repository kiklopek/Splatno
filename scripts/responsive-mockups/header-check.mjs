// Position and size of the page title on every workspace page, so all pages start on one line.
//   node scripts/responsive-mockups/header-check.mjs [390 1024 1470 1920]
import { chromium } from "@playwright/test";
import { startHarness, installNetwork } from "../responsive-audit/harness.mjs";
import { fixtures, NOW } from "../responsive-audit/fixtures.mjs";
const routes = ["/dashboard", "/invoices", "/invoices/detail", "/invoices/new", "/invoices/create", "/invoices/import", "/invoices/received", "/invoices/recurring", "/invoices/payments", "/invoices/archive", "/invoices/payments/archive", "/customers", "/customers/detail", "/reminders", "/settings/email-template", "/reports", "/reports/finance", "/reports/pilot", "/settings", "/notifications", "/predplatne"];
const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const widths = sizes.length ? sizes : [390, 1024, 1470, 1920];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
const harness = await startHarness(process.cwd(), "header-check", 4397);
const data = await fixtures(process.cwd());
const out = {};
async function one(route) {
  const context = await browser.newContext({ locale: "cs-CZ", timezoneId: "Europe/Prague", reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript((d) => { window.__AUDIT_DATA__ = d; }, data);
  await installNetwork(page, data, "normal", []);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(harness.url + route, { waitUntil: "networkidle" });
    await page.locator("main h1").first().waitFor({ state: "attached" });
    (out[route] ??= []).push(await page.evaluate(() => {
      const main = document.querySelector("main");
      const h1 = main.querySelector("h1"), r = h1.getBoundingClientRect(), cs = getComputedStyle(h1);
      const card = [...main.querySelectorAll("*")].find((el) => { const b = el.getBoundingClientRect(), c = getComputedStyle(el); return b.top >= r.bottom && b.width > main.clientWidth * 0.5 && c.borderTopWidth !== "0px" && c.borderLeftWidth !== "0px"; });
      const c = card?.getBoundingClientRect();
      const zoom = r.width / (h1.offsetWidth || 1);
      return `x${Math.round(r.left)} y${Math.round(r.top + scrollY)} ${Math.round(parseFloat(cs.fontSize) * (zoom > 1.01 ? zoom : 1))}/${cs.fontWeight} | ${c ? `x${Math.round(c.left)}-${Math.round(innerWidth - c.right)} y${Math.round(c.top + scrollY)}` : "—"}`;
    }));
  }
  await context.close();
}
try {
  await one(routes[0]);
  const rest = routes.slice(1);
  await Promise.all(Array.from({ length: 5 }, async () => { for (let r; (r = rest.shift()); ) await one(r).catch((e) => (out[r] = [e.message.split("\n")[0]])); }));
} finally { await browser.close(); await harness.server.close(); }
console.log("stránka".padEnd(28) + widths.map((w) => String(w).padEnd(40)).join(""));
for (const r of routes) console.log(r.padEnd(28) + out[r].map((v) => v.padEnd(40)).join(""));
