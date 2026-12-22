// Regresión con el worker real y una página sintética sin conexiones externas.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import express from "express";

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE_PATH ? resolve(process.env.PLAYWRIGHT_CORE_PATH) : "playwright-core",
);
const app = express();
app.get("/sw.js", (_req, res) => res.sendFile(resolve("dist/public/sw.js")));
app.get("*", (_req, res) => res.type("html").send("<!doctype html><title>QA</title>"));
const server = app.listen(0, "127.0.0.1");
let browser;
try {
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", headless: true });
  const page = await browser.newPage();
  await page.goto(base);
  await page.evaluate(async () => {
    await (await caches.open("vianova-v6")).put("/payments?reference=previous", new Response("fixture"));
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
  await page.goto(base + "/payments?reference=VN-TEST&id=fixture");
  await page.goto(base + "/u/@vn_fixture");
  await page.goto(base + "/explore");
  await page.waitForFunction(async () => !!await caches.match("/explore"), null, { timeout: 10000 });
  const result = await page.evaluate(async () => {
    const keys = await caches.keys();
    const requests = await Promise.all(keys.map(async k => (await caches.open(k)).keys()));
    return {
      previous: keys.includes("vianova-v6"),
      privateEntry: requests.flat().some(r => /^\/(payments|u)(\/|$)/.test(new URL(r.url).pathname)),
      shell: !!await caches.match("/"),
    };
  });
  assert.deepEqual(result, { previous: false, privateEntry: false, shell: true });
  console.log(JSON.stringify({ privateEntries: 0, previousCacheRemoved: true, offlineShell: true }));
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
