// Layout health of every page at the agreed sizes (docs/responsive/DESIGN_GUIDE.md).
// Real components, synthetic data, no login and no database.
//
//   node scripts/responsive-mockups/layout-check.mjs                    # compare with the baseline, exit 1 if anything got worse
//   node scripts/responsive-mockups/layout-check.mjs --update           # store the current counts
//   ... [--only=/invoices,/customers] [--sizes=390,1470] [--scenario=stress|empty|viewer] [--shots=dir] [--nav=rail] [--details]
//
// PLAYWRIGHT_CHROMIUM may point to an installed browser of another version.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { startHarness, installNetwork } from "../responsive-audit/harness.mjs";
import { fixtures, NOW } from "../responsive-audit/fixtures.mjs";

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const flag = (k) => process.argv.includes(`--${k}`);
const WORKSPACE = [
  "/dashboard", "/invoices", "/invoices/detail", "/invoices/new", "/invoices/create", "/invoices/import",
  "/invoices/received", "/invoices/recurring", "/invoices/payments", "/invoices/archive", "/invoices/payments/archive",
  "/customers", "/customers/detail", "/reminders", "/settings/email-template", "/reports", "/reports/pilot",
  "/settings", "/notifications", "/predplatne",
];
const PUBLIC = ["/login", "/register", "/forgot-password", "/reset-password", "/mfa", "/pozvanka/audit", "/onboarding", "/podminky", "/ochrana-osobnich-udaju"];
const HEIGHT = { 320: 740, 390: 844, 768: 1024, 820: 1180, 1024: 768, 1180: 820, 1366: 768, 1470: 830, 1920: 1080, 2560: 1440 };
const scenario = arg("scenario") ?? "normal";
const routes = arg("only")?.split(",") ?? [...WORKSPACE, ...PUBLIC];
const sizes = (arg("sizes") ?? "320,390,768,1024,1180,1470,1920,2560").split(",").map(Number);
const shots = arg("shots");
const BASELINE = resolve("scripts/responsive-mockups/layout-baseline.json");
// Overflow and cut amounts are defects; the rest measures how far a page is from the shared scale.
const METRICS = ["overflow", "cutAmount", "cutText", "smallText", "touch", "gap", "radius", "edge"];

function measure({ touch }) {
  const out = { overflow: [], cutAmount: [], cutText: [], smallText: [], touch: [], gap: [], radius: [], edge: [] };
  const root = document.querySelector("#root");
  const width = document.documentElement.clientWidth;
  const label = (el) => `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""} „${(el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 32)}“`;
  if (document.documentElement.scrollWidth > width + 1) out.overflow.push(`stránka ${document.documentElement.scrollWidth} > ${width}`);
  const lefts = new Map();
  const main = document.querySelector("main");
  for (const el of root.querySelectorAll("*")) {
    if (el.closest("svg, canvas, .textLayer") && el.tagName !== "svg") continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width <= 2 || r.height <= 2 || cs.clipPath.startsWith("inset(50%")) continue;
    let hidden = false, scrolls = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const c = getComputedStyle(a);
      if (["auto", "scroll"].includes(c.overflowX)) scrolls = true;
      if (["hidden", "clip"].includes(c.overflowX)) { const b = a.getBoundingClientRect(); if (r.left >= b.right || r.right <= b.left || b.width <= 2) hidden = true; }
    }
    if (hidden || el.closest("[aria-hidden='true']")) continue;
    if (!scrolls && cs.position !== "fixed" && r.right > width + 1 && r.left < width) out.overflow.push(`${label(el)} o ${Math.round(r.right - width)} px`);
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (own) {
      const clips = cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
      if (clips) {
        const text = el.textContent.trim();
        if (/^[-−]?[\d\s\u00a0]+(,\d+)?\s*(Kč|€|CZK|EUR|USD|\$|£)$|^[A-Z]{0,3}-?\d[\d/-]{4,}$/.test(text)) out.cutAmount.push(label(el));
        else if (cs.textOverflow !== "ellipsis") out.cutText.push(label(el));
      }
      const zoom = r.width / (el.offsetWidth || r.width) || 1;
      const size = parseFloat(cs.fontSize) * (zoom > 1.01 ? zoom : 1);
      const floor = el.closest(".sidebar .desktop-navigation") ? 11 : 12;
      if (size < floor - 0.05) out.smallText.push(`${Math.round(size * 10) / 10}px ${label(el)}`);
    }
    if (touch && !el.matches(".skip-link") && el.matches("button, a[href], select, summary, input:not([type=hidden]), [role=button], [role=tab]") && !(el.tagName === "A" && cs.display === "inline")) {
      const holder = el.matches("input[type=checkbox], input[type=radio]") ? el.closest("label") : null;
      let w = r.width, h = r.height;
      for (const box of [holder?.getBoundingClientRect()].filter(Boolean)) { w = Math.max(w, box.width); h = Math.max(h, box.height); }
      for (const pseudo of ["::before", "::after"]) { const c = getComputedStyle(el, pseudo); if (c.content !== "none" && c.position === "absolute") { w = Math.max(w, parseFloat(c.width) || 0); h = Math.max(h, parseFloat(c.height) || 0); } }
      if (h < 43.5 || w < 43.5) out.touch.push(`${Math.round(w)}×${Math.round(h)} ${label(el)}`);
    }
    if (main?.contains(el) || !main) {
      if (/flex|grid/.test(cs.display) && [...el.children].filter((c) => c.getBoundingClientRect().width > 0).length > 1)
        for (const g of new Set([cs.rowGap, cs.columnGap])) { const n = parseFloat(g); if (n && n > 2 && ![4, 6, 8, 12, 16, 20, 24, 32, 40, 48].some((x) => Math.abs(x - n) < 0.6)) out.gap.push(`${Math.round(n * 10) / 10} ${label(el)}`); }
      const painted = cs.borderTopWidth !== "0px" || cs.backgroundColor !== "rgba(0, 0, 0, 0)";
      const radius = parseFloat(cs.borderTopLeftRadius);
      if (painted && el.tagName !== "I" && radius && !cs.borderTopLeftRadius.includes("%") && radius < Math.min(r.width, r.height) / 2 - 1 && ![6, 10, 16].some((x) => Math.abs(x - radius) < 0.6)) out.radius.push(`${Math.round(radius)} ${label(el)}`);
      if (main && cs.borderLeftWidth !== "0px" && cs.position === "static" && r.width > main.clientWidth * 0.55 && !el.parentElement.closest("[data-edge]")) { el.dataset.edge = ""; lefts.set(Math.round(r.left), label(el)); }
    }
  }
  const h1 = main?.querySelector("h1");
  if (h1 && lefts.size > 1) out.edge.push(...[...lefts].sort((a, b) => a[0] - b[0]).filter(([x], i, all) => i && x - all[0][0] > 1).map(([x, l]) => `+${x - Math.min(...lefts.keys())} px ${l}`));
  for (const el of root.querySelectorAll("[data-edge]")) delete el.dataset.edge;
  return out;
}

if (shots) await mkdir(resolve(shots), { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
const harness = await startHarness(process.cwd(), "layout-check", 4396);
const data = await fixtures(process.cwd(), scenario);
const results = {};
const failures = [];
const queue = routes.flatMap((route) => sizes.map((width) => ({ route, width })));
async function run({ route, width }) {
  const touch = width < 1024;
  const context = await browser.newContext({
    viewport: { width, height: HEIGHT[width] ?? 900 }, locale: "cs-CZ", timezoneId: "Europe/Prague", reducedMotion: "reduce", hasTouch: touch, isMobile: touch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.clock.setFixedTime(new Date(NOW));
    await page.addInitScript(([d, nav]) => { window.__AUDIT_DATA__ = d; if (nav) document.cookie = `splatno-nav=${nav};path=/`; }, [data, arg("nav")]);
    await installNetwork(page, data, scenario, []);
    await page.goto(harness.url + route, { waitUntil: "networkidle" });
    await page.locator("h1, [data-audit-error]").first().waitFor({ state: "attached", timeout: 20000 });
    const crash = await page.locator("[data-audit-error]").count();
    if (crash) throw Error(await page.locator("[data-audit-error]").innerText());
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(100);
    results[`${route} ${width}`] = await page.evaluate(measure, { touch });
    if (shots) await page.screenshot({ path: resolve(shots, `${route.slice(1).replaceAll("/", "_")}--${width}.png`), fullPage: true, animations: "disabled", caret: "hide" });
    if (errors.length) failures.push(`${route} ${width}: ${errors[0]}`);
  } catch (error) {
    failures.push(`${route} ${width}: ${String(error.message).split("\n")[0]}`);
  } finally { await context.close(); }
}
try {
  // One request first, so the dev server compiles shared modules only once.
  await run(queue.shift());
  await Promise.all(Array.from({ length: 6 }, async () => { for (let next; (next = queue.shift()); ) await run(next); }));
} finally { await browser.close(); await harness.server.close(); }

const count = (r) => Object.fromEntries(METRICS.map((m) => [m, r[m].length]));
console.log(`${"stránka".padEnd(28)}${METRICS.map((m) => m.padStart(10)).join("")}`);
const totals = Object.fromEntries(METRICS.map((m) => [m, 0]));
for (const route of routes) {
  const sum = METRICS.map((m) => sizes.reduce((n, w) => n + (results[`${route} ${w}`]?.[m].length ?? 0), 0));
  METRICS.forEach((m, i) => (totals[m] += sum[i]));
  console.log(route.padEnd(28) + sum.map((n) => String(n || "·").padStart(10)).join(""));
}
console.log("celkem".padEnd(28) + METRICS.map((m) => String(totals[m]).padStart(10)).join(""));
const wanted = arg("metric")?.split(",") ?? (flag("details") ? METRICS : ["overflow", "cutAmount"]);
for (const [key, r] of Object.entries(results).sort())
  for (const m of wanted) if (r[m].length) console.log(`${key} ${m}: ${[...new Set(r[m])].slice(0, flag("details") ? 12 : 3).join(" | ")}`);
if (failures.length) { console.error("\nNevykreslené stránky:\n" + failures.join("\n")); process.exitCode = 1; }

const key = (k) => (scenario === "normal" ? k : `${scenario}:${k}`);
const stored = JSON.parse(await readFile(BASELINE, "utf8").catch(() => "{}"));
if (flag("update")) {
  for (const [k, r] of Object.entries(results)) stored[key(k)] = METRICS.map((m) => r[m].length);
  await writeFile(BASELINE, `{\n${Object.keys(stored).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(stored[k])}`).join(",\n")}\n}\n`);
  console.log("Výchozí stav uložen.");
} else {
  // Other scenarios have no baseline: they must simply never overflow or cut anything.
  const strict = ["overflow", "cutAmount", "cutText"];
  const worse = Object.entries(results).flatMap(([k, r]) => (scenario === "normal" ? METRICS : strict).filter((m) => count(r)[m] > (stored[key(k)]?.[METRICS.indexOf(m)] ?? 0)).map((m) => `${k} ${m}: ${stored[key(k)]?.[METRICS.indexOf(m)] ?? 0} → ${r[m].length}`));
  if (worse.length) { console.error("\nHorší než výchozí stav:\n" + worse.slice(0, 40).join("\n")); process.exitCode = 1; }
}
