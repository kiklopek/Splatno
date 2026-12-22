// Runs on the accounting workstation. No mServer credentials in the web app.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { SaxesParser } from "saxes";
import {
  parsePohodaExport,
  reconcilePohoda,
} from "../src/lib/pohoda-reconciliation.ts";
import { parsePohodaResponse } from "../src/lib/pohoda-response.ts";

const limit = 5 * 1024 * 1024;
function validatePack(bytes, config) {
  const pack = parsePohodaExport(bytes);
  const prefix = /^(splatno-([0-9]{4})-(?:0[1-9]|1[0-2]))-[a-f0-9]{32}$/.exec(
    pack.id,
  );
  const raw = bytes.toString("latin1"); // lossless byte mapping, including Windows-1250
  if (
    !prefix ||
    !pack.items.length ||
    !raw.startsWith(
      '<?xml version="1.0" encoding="Windows-1250"?>\n<dat:dataPack id="' +
        pack.id +
        '" ico="' +
        config.ico +
        '" application="Splatno"',
    ) ||
    raw.split("<inv:invoiceType>issuedInvoice</inv:invoiceType>").length - 1 !==
      pack.items.length
  )
    throw Error(
      "Vyberte původní export vydaných faktur Splatna pro nastavené IČO.",
    );
  // Same byte sequence used by /api/invoices/pohoda-export before finalizing its id.
  const hash = createHash("sha256")
    .update(config.org)
    .update("\0")
    .update(Buffer.from(raw.replace(pack.id, prefix[1]), "latin1"))
    .digest("hex")
    .slice(0, 32);
  if (pack.id !== prefix[1] + "-" + hash)
    throw Error("Soubor se změnil nebo patří jiné organizaci.");
  return { pack, year: prefix[2] };
}
async function request(config, path, body) {
  const url = new URL(config.url);
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error(
      "Konektor vyžaduje místní adresu mServeru bez cesty a přihlašovacích údajů.",
    );
  const auth = Buffer.from(
    config.user + ":" + config.password,
    "utf8",
  ).toString("base64");
  const response = await fetch(new URL(path, url), {
    method: body ? "POST" : "GET",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(body ? 90000 : 8000),
    headers: {
      "STW-Authorization": "Basic " + auth,
      "STW-Application": "Splatno",
      ...(body ? { "Content-Type": "text/xml" } : {}),
    },
  });
  if (!response.ok || !response.body)
    throw Error("mServer HTTP " + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > (body ? limit : 65536))
      throw Error("Odpověď mServeru je příliš velká.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function verifyStatus(bytes, database, year) {
  const head = bytes.subarray(0, 256).toString("ascii");
  const text = new TextDecoder(
    /encoding=["'](?:windows-|cp)1250/i.test(head) ? "windows-1250" : "utf-8",
    { fatal: true },
  ).decode(bytes);
  const values = new Map(),
    stack = [];
  const parser = new SaxesParser();
  parser.on("doctype", () => {
    throw Error("DTD není povoleno.");
  });
  parser.on("opentag", (tag) => {
    stack.push(tag.name);
    const key = stack.join("/");
    if (stack.length > 8 || values.has(key))
      throw Error("Nejednoznačný stav mServeru.");
    values.set(key, "");
  });
  parser.on("closetag", () => stack.pop());
  const append = (s) => {
    const key = stack.join("/");
    values.set(key, (values.get(key) ?? "") + s);
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.write(text).close();
  const get = (key) => values.get("mserver/" + key)?.trim();
  if (get("status") !== "idle" || get("processing") !== "0")
    throw Error("mServer není připravený.");
  if (
    get("companyDetail/databaseName") !== database ||
    get("companyDetail/year") !== year ||
    get("companyDetail/period") !== year
  )
    throw Error("Nesouhlasí účetní jednotka, rok nebo období POHODY.");
}
export async function transfer(config, bytes, dir, mode, confirm) {
  if (
    !["check", "send"].includes(mode) ||
    !config.user ||
    config.user.includes(":") ||
    !config.password ||
    !config.database ||
    !config.org ||
    !/^\d{8}$/.test(config.ico)
  )
    throw Error("Zkontrolujte režim a nastavení konektoru POHODA.");
  const { pack, year } = validatePack(bytes, config);
  const check = async () =>
    verifyStatus(
      await request(config, "/status?companyDetail"),
      config.database,
      year,
    );
  await check();
  const summary =
    pack.items.length +
    " vydaných faktur · IČO " +
    config.ico +
    " · " +
    year +
    " · " +
    config.database;
  if (mode === "check") return { ok: true, summary };
  if (!(await confirm(summary))) throw Error("Odeslání zrušeno.");
  await check();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, pack.id + ".xml");
  // Reserve before POST. Even a timeout can mean the server processed the request.
  try {
    await writeFile(join(dir, pack.id + ".attempt"), new Date().toISOString(), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if (error.code === "EEXIST")
      throw Error("Dávka už byla odesílána. Ověřte její stav v POHODĚ.");
    throw error;
  }
  let response;
  try {
    response = await request(config, "/xml", bytes);
    await writeFile(path, response, { flag: "wx", mode: 0o600 });
  } catch {
    throw Error(
      "Výsledek importu není jistý. Před dalším přenosem zkontrolujte POHODU.",
    );
  }
  const receipt = parsePohodaResponse(response);
  if (receipt.ico && receipt.ico !== config.ico)
    throw Error("Odpověď je pro jiné IČO. Zkontrolujte účetní jednotku v POHODĚ.");
  const { items, unexpectedIds } = reconcilePohoda(pack, receipt);
  const failed = items.filter((item) => item.state !== "ok").length;
  return {
    path,
    ok: receipt.state === "ok" && !failed && !unexpectedIds.length,
    summary:
      summary +
      " · stav dávky " +
      receipt.state +
      " · k ověření " +
      failed +
      " · cizí položky " +
      unexpectedIds.length,
  };
}
async function main() {
  const [mode, file] = process.argv.slice(2);
  if (!file || !["check", "send"].includes(mode))
    throw Error("Použití: check nebo send a cesta k XML.");
  if ((await stat(file)).size > limit) throw Error("Export přesahuje 5 MB.");
  const env = process.env;
  const config = {
    url: env.POHODA_URL,
    user: env.POHODA_USER,
    password: env.POHODA_PASSWORD,
    database: env.POHODA_DATABASE,
    ico: env.POHODA_ICO,
    org: env.SPLATNO_ORG_ID,
  };
  const result = await transfer(
    config,
    await readFile(file),
    join(homedir(), ".splatno", "pohoda"),
    mode,
    async (summary) => {
      if (!process.stdin.isTTY) return false;
      const rl = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        return (
          (await rl.question(
            summary + "\nImportovat do účetnictví? Napište ODESLAT: ",
          )) === "ODESLAT"
        );
      } finally {
        rl.close();
      }
    },
  );
  console.log(result.summary);
  if (result.path) console.log("Odpověď pro kontrolu ve Splatnu:", result.path);
  else console.log("Kontrola proběhla bez importu.");
  if (!result.ok) process.exitCode = 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
