import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transfer } from "./pohoda-mserver.mjs";

const org = "11111111-1111-4111-8111-111111111111";
const prefix = "splatno-2026-12";
const draft = `<?xml version="1.0" encoding="Windows-1250"?>
<dat:dataPack id="${prefix}" ico="12345678" application="Splatno" version="2.0" xmlns:dat="http://www.stormware.cz/schema/version_2/data.xsd" xmlns:inv="http://www.stormware.cz/schema/version_2/invoice.xsd" xmlns:typ="http://www.stormware.cz/schema/version_2/type.xsd"><dat:dataPackItem id="fa1" version="2.0"><inv:invoice><inv:invoiceHeader><inv:invoiceType>issuedInvoice</inv:invoiceType><inv:number><typ:numberRequested>FV-1</typ:numberRequested></inv:number></inv:invoiceHeader></inv:invoice></dat:dataPackItem></dat:dataPack>`;
const pack =
  prefix +
  "-" +
  createHash("sha256")
    .update(org)
    .update("\0")
    .update(draft)
    .digest("hex")
    .slice(0, 32);
const xml = Buffer.from(draft.replace(prefix, pack));
const receipt = `<rsp:responsePack xmlns:rsp="http://www.stormware.cz/schema/version_2/response.xsd" version="2.0" id="${pack}" state="ok" ico="12345678"><rsp:responsePackItem id="fa1" state="ok"/></rsp:responsePack>`;

test("local mServer verifies target, preserves bytes, blocks replay and detects uncertain results", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "splatno-pohoda-"));
  let posts = 0,
    reply = receipt,
    status = "idle",
    period = "2026";
  const server = createServer(async (req, res) => {
    assert.equal(
      req.headers["stw-authorization"],
      "Basic " + Buffer.from("test:pass").toString("base64"),
    );
    res.setHeader("Content-Type", "text/xml");
    if (req.method === "GET" && req.url === "/status?companyDetail")
      return res.end(
        `<mserver><status>${status}</status><processing>0</processing><companyDetail><databaseName>test.mdb</databaseName><year>2026</year><period>${period}</period></companyDetail></mserver>`,
      );
    assert.equal(req.url, "/xml");
    assert.equal(req.method, "POST");
    assert.equal(req.headers["content-type"], "text/xml");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), xml);
    posts++;
    res.end(reply);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const config = {
    url: "http://127.0.0.1:" + server.address().port,
    user: "test",
    password: "pass",
    org,
    ico: "12345678",
    database: "test.mdb",
  };
  const run = (mode = "send", overrides = {}, file = xml, target = dir) =>
    transfer({ ...config, ...overrides }, file, target, mode, async () => true);
  await run("check");
  await assert.rejects(run("send", { url: "http://example.invalid" }));
  await assert.rejects(run("send", { database: "other.mdb" }));
  await assert.rejects(run("send", { ico: "11111111" }));
  await assert.rejects(
    run("send", {}, Buffer.from(xml.toString().replace("FV-1", "FV-2"))),
  );
  status = "busy";
  await assert.rejects(run());
  status = "idle";
  period = "2025";
  await assert.rejects(run());
  period = "2026";
  await assert.rejects(transfer(config, xml, dir, "send", async () => false));
  assert.equal(posts, 0);
  const result = await run();
  assert.equal(result.ok, true);
  assert.equal(await readFile(result.path, "utf8"), receipt);
  await assert.rejects(run());
  assert.equal(posts, 1);
  for (const [i, data] of [
    receipt.replace('id="fa1"', 'id="fa2"'),
    receipt.replaceAll('state="ok"', 'state="warning"'),
  ].entries()) {
    reply = data;
    assert.equal(
      (await run("send", {}, xml, join(dir, "extra" + i))).ok,
      false,
    );
  }
  reply = receipt.replace(pack, "wrong");
  await assert.rejects(run("send", {}, xml, join(dir, "wrong")));
  await assert.rejects(run("send", {}, xml, join(dir, "wrong")));
  reply = receipt.replace('ico="12345678"', 'ico="11111111"');
  await assert.rejects(run("send", {}, xml, join(dir, "company")));
  assert.equal(posts, 5);
});
