// Desde la raíz, con Node 22 y tras npm run build:
// EXPECTED_REVISION=$(git rev-parse HEAD) node --import tsx scripts/qa-deployments-local.mjs
// Simulación en memoria. No demuestra que los proveedores hayan publicado esta revisión.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const read = (file) => readFileSync(file, "utf8");
const load = (file) => import(pathToFileURL(resolve(file)).href);
const expected = process.env.EXPECTED_REVISION;
const sha = /^[a-f0-9]{40}$/;
const preview = {
  vercel: "https://via-nova-qa123-netherstar44s-projects.vercel.app",
  cloudflare: "https://a1.vianova.pages.dev",
};

// Este proceso de prueba no hereda conexiones, cuentas ni claves de la aplicación.
for (const key of Object.keys(process.env)) {
  if (!["PATH", "SystemRoot", "TSX_DISABLE_CACHE"].includes(key)) delete process.env[key];
}
process.env.NODE_ENV = "test";
const offline = () => { throw new Error("Red deshabilitada."); };
globalThis.fetch = offline;
Socket.prototype.connect = offline;

function staticHeaders() {
  const vercel = JSON.parse(read("vercel.json")).headers;
  const pages = read("dist/public/_headers").trim().split(/\r?\n\r?\n/).map((s) => s.split(/\r?\n/));
  return (path, isPages) => {
    const headers = new Headers({ "Content-Type": "text/html" });
    if (isPages) {
      for (const [pattern, ...list] of pages) {
        if (pattern !== "/*" && pattern !== path) continue;
        for (const line of list) {
          const i = line.indexOf(":");
          if (i > 0) headers.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
        }
      }
    } else {
      for (const rule of vercel) {
        if (rule.source !== "/(.*)" && rule.source !== path) continue;
        for (const { key, value } of rule.headers) headers.set(key, value);
      }
    }
    return headers;
  };
}

// Express procesa dos lecturas anónimas sin abrir puertos ni resolver DNS.
function inMemoryApi(app, url, options) {
  assert.ok(["/api/health", "/api/auth/me"].includes(url.pathname));
  assert.equal(options.method ?? "GET", "GET");
  const headers = new Headers(options.headers);
  assert.ok(!headers.has("authorization") && !headers.has("cookie"));
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = url.pathname;
  req.headers = { ...Object.fromEntries(headers), host: url.host };
  req.push(null);
  return new Promise((resolveResponse, reject) => {
    const res = new ServerResponse(req);
    res.end = (body) => {
      resolveResponse(new Response(body, { status: res.statusCode, headers: res.getHeaders() }));
      return res;
    };
    app.handle(req, res, reject);
  });
}

let stage = "marcador del build o SHA esperado";
async function main() {
  const { canonical, frontendEntry } = await load("scripts/deployment-contract.mjs");
  const { pairedReport, previewMarker } = await load("scripts/qa-deployments.mjs");
  const marker = JSON.parse(read("dist/public/release-revision.json"));
  assert.ok(typeof marker.revision === "string" && sha.test(marker.revision));
  if (expected !== undefined) {
    assert.ok(sha.test(expected));
    assert.equal(marker.revision, expected);
  }
  stage = "entrada HTML o archivos compilados";
  const html = read("dist/public/index.html");
  const seo = read("dist/public/que-hacer-en-neiva.html");
  const entry = frontendEntry(html);
  assert.ok(entry && entry === marker.entry);
  assert.ok(statSync("dist/public" + entry).size > 0);
  const headersFor = staticHeaders();

  stage = "inicio local de la API o del proxy";
  process.env.VERCEL_GIT_COMMIT_SHA = marker.revision;
  for (const key of ["JWT_SECRET", "SESSION_SECRET"]) process.env[key] = randomBytes(32).toString("hex");
  const { default: app } = await load("api/index.ts");
  const { onRequest } = await load("functions/api/[[catchall]].ts");
  const summary = [];
  for (const mode of ["canonical", "health-only", "qa", "origin-denied"]) {
    stage = mode;
    const origins = mode === "canonical" ? canonical : preview;
    const expectedPass = mode === "canonical" || mode === "qa";
    process.env.CORS_ALLOWED_ORIGINS = mode === "origin-denied" ? origins.vercel : Object.values(origins).join(",");
    const pagesMarker = mode === "canonical" ? marker : previewMarker(marker, marker.revision, origins.vercel);
    const env = {
      BACKEND_URL: mode === "health-only" ? canonical.vercel : origins.vercel,
      ASSETS: { fetch: async () => Response.json(pagesMarker) },
    };
    globalThis.fetch = (target, opts) => {
      const url = new URL(target);
      assert.equal(url.origin, origins.vercel);
      return inMemoryApi(app, url, opts);
    };
    const fetchImpl = async (url, opts) => {
      const pages = url.origin === origins.cloudflare;
      const path = url.pathname;
      if (path === "/release-revision.json") return Response.json(pages ? pagesMarker : marker);
      if (path.startsWith("/api/")) {
        if (pages) return onRequest({ env, request: new Request(url, opts) });
        return globalThis.fetch(url, opts);
      }
      return new Response(path === "/que-hacer-en-neiva" ? seo : html, { headers: headersFor(path, pages) });
    };
    const result = await pairedReport(origins, marker.revision, { fetchImpl });
    const hosts = result.hosts.map(({ platform, checks, entryMatches }) => ({
      platform, passed: checks.filter((c) => c.ok).length, total: checks.length,
      matchEntry: entryMatches, failures: checks.filter((c) => !c.ok).map((c) => c.path),
    }));
    assert.equal(result.sameRevision, expectedPass);
    assert.deepEqual(hosts.map((h) => h.matchEntry), [true, true]);
    assert.deepEqual(hosts.map((h) => h.total), [6, mode === "health-only" ? 5 : 6]);
    const failure = mode === "health-only" ? "/api/health" : "/api/auth/me";
    assert.deepEqual(hosts.map((h) => h.failures), [[], expectedPass ? [] : [failure]]);
    const health = result.hosts[1].checks.find((c) => c.path === "/api/health");
    assert.ok(health.healthy && health.noStore && health.revision === marker.revision);
    assert.equal(health.proxy, mode === "origin-denied" ? "qa" : mode);
    if (mode === "origin-denied") {
      const me = result.hosts[1].checks.find((c) => c.path === "/api/auth/me");
      assert.ok(me.status === 200 && me.originAllowed === false);
    }
    summary.push({ mode, expected: expectedPass, accepted: result.sameRevision, hosts });
  }
  process.stdout.write(JSON.stringify({
    testedAt: new Date().toISOString(), scope: "Simulación local sin red, API y proxy en memoria.",
    revision: marker.revision, entry, summary,
  }, null, 2) + "\n");
}

main().catch(() => {
  process.stderr.write("Falló la comprobación local de despliegue (" + stage + ").\n");
  process.exitCode = 1;
});
