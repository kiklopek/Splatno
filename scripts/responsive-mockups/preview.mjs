// The workspace in a normal browser: real components, synthetic data, no login,
// no database. Every write is refused.
//
//   node scripts/responsive-mockups/preview.mjs [port]      # http://localhost:4310/dashboard
//
// /dashboard?basic shows the dashboard without the finance snapshot.
import { createServer, request } from "node:http";
import { startHarness, installNetwork } from "../responsive-audit/harness.mjs";
import { fixtures, NOW } from "../responsive-audit/fixtures.mjs";

const port = Number(process.argv[2] ?? 4310);
const inner = port + 1;
const data = await fixtures(process.cwd(), "normal");
const { finance } = data;
const [first] = finance.items;
const row = (id, direction, due, crowns, extra = {}) => ({ ...first, id, name: direction === "in" ? "Ukázkový odběratel a.s." : first.name, number: `2026/10/${id}`, direction, due, amount_minor: crowns * 100, ...extra });
finance.payments = finance.review = 0;
finance.openings = { CZK: 48250000 };
finance.accounts = finance.accounts.map((account) => ({ ...account, current: true, closingMinor: 48250000, through: finance.day, reason: "Výpis ověřen" }));
finance.items = [
  ...[60000, 45000, 52000, 38000].map((crowns, i) => row(`11${i}`, "in", `2026-10-0${i + 2}`, crowns)),
  row("115", "in", "2026-10-06", 41000, { kind: "promise", follow_on: "2026-10-23" }),
  row("116", "in", "2026-10-08", 39000, { kind: "promise", follow_on: "2026-10-27" }),
  row("117", "in", "2026-10-09", 45000, { kind: "dispute" }),
  row("121", "in", "2026-11-02", 94000), row("122", "in", "2026-11-10", 112000),
  row("201", "out", "2026-10-19", 12490), row("202", "out", "2026-10-30", 12490),
];

let respond;
await installNetwork({ route: async (_pattern, handler) => { respond = handler; } }, data, "normal", []);
const harness = await startHarness(process.cwd(), "preview", inner);
const boot = `<script>window.__AUDIT_DATA__=${JSON.stringify(data).replaceAll("<", "\\u003c")};(()=>{const D=Date,shift=D.parse(${JSON.stringify(NOW)})-D.now();window.Date=class extends D{constructor(...a){if(a.length)super(...a);else super(D.now()+shift)}static now(){return D.now()+shift}}})()</script>`;

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${inner}`);
  if (url.pathname === "/") return res.writeHead(302, { location: "/dashboard" }).end();
  if (url.pathname.startsWith("/api/"))
    return void respond({
      request: () => ({ url: () => url.href, method: () => req.method }),
      abort: () => res.writeHead(502).end(),
      fulfill: ({ status = 200, json }) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json)),
    });
  const headers = { ...req.headers, host: `127.0.0.1:${inner}`, "accept-encoding": "identity" };
  request({ host: "127.0.0.1", port: inner, path: req.url, method: req.method, headers }, (reply) => {
    if (!reply.headers["content-type"]?.startsWith("text/html")) { res.writeHead(reply.statusCode, reply.headers); return void reply.pipe(res); }
    let html = "";
    reply.setEncoding("utf8").on("data", (part) => { html += part; }).on("end", () =>
      res.writeHead(reply.statusCode, { "content-type": "text/html; charset=utf-8" }).end(html.replace('<div id="root">', boot + '<div id="root">')));
  }).on("error", () => res.writeHead(502).end()).end();
});
server.listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/dashboard`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { server.close(); await harness.server.close(); process.exit(0); });
