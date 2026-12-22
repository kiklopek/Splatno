// Quick contact sheet of chosen pages and widths.
//   node scripts/responsive-mockups/shot.mjs out.png /invoices,/customers 390,1470 [--nav=rail] [--scenario=stress] [--fold]
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { startHarness, installNetwork } from "../responsive-audit/harness.mjs";
import { fixtures, NOW } from "../responsive-audit/fixtures.mjs";
const [out, routes, widths] = process.argv.slice(2);
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const scenario = arg("scenario") ?? "normal";
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
const harness = await startHarness(process.cwd(), "shot", 4398);
const data = await fixtures(process.cwd(), scenario);
const height = 900, images = [];
try {
  for (const route of routes.split(",")) for (const width of widths.split(",").map(Number)) {
    const context = await browser.newContext({ viewport: { width, height }, locale: "cs-CZ", timezoneId: "Europe/Prague", reducedMotion: "reduce", isMobile: width < 1024, hasTouch: width < 1024 });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    await page.addInitScript(([d, nav]) => { window.__AUDIT_DATA__ = d; if (nav) document.cookie = `splatno-nav=${nav};path=/`; }, [data, arg("nav")]);
    await installNetwork(page, data, scenario, []);
    await page.goto(harness.url + route, { waitUntil: "networkidle" });
    await page.locator("h1, [data-audit-error]").first().waitFor({ state: "attached" });
    await page.waitForTimeout(150);
    images.push(await page.screenshot({ fullPage: !process.argv.includes("--fold"), animations: "disabled" }));
    await context.close();
  }
} finally { await browser.close(); await harness.server.close(); }
const h = Number(arg("height") ?? 1100);
const fit = await Promise.all(images.map((i) => sharp(i).resize({ height: h, width: 1000, fit: "inside", withoutEnlargement: true }).toBuffer({ resolveWithObject: true })));
let x = 0; const parts = fit.map((i) => { const o = { input: i.data, left: x, top: 0 }; x += i.info.width + 12; return o; });
await sharp({ create: { width: x, height: h, channels: 3, background: "#777" } }).composite(parts).png().toFile(out);
