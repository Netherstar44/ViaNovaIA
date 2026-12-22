import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

test("las reescrituras /api de Vercel omiten extensiones con cleanUrls", () => {
  assert.equal(config.cleanUrls, true, "cleanUrls debe seguir activo");
  const apiRewrites = (config.rewrites ?? []).filter(
    (rewrite: { source?: string }) =>
      typeof rewrite.source === "string" && rewrite.source.startsWith("/api"),
  );
  assert.ok(apiRewrites.length > 0, "debe existir al menos una reescritura /api");
  for (const rewrite of apiRewrites) {
    assert.equal(typeof rewrite.destination, "string");
    assert.doesNotMatch(
      rewrite.destination,
      /\.[a-z0-9]+$/i,
      `cleanUrls elimina la extensión de ${rewrite.destination}; el rewrite caería en la SPA`,
    );
  }
});

test("el despliegue facial fija Node 22 e incluye sus pesos locales", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.engines.node, "22.x");
  const included = config.functions?.["api/index.ts"]?.includeFiles;
  assert.ok(included.includes("@vladmandic/face-api"));
  assert.ok(included.includes("model/**"));
  assert.ok(included.includes("@tensorflow/tfjs-backend-wasm/dist/*.wasm"));
});

const pages = "https://a1.vianova.pages.dev";
const production = "https://via-nova-ia.vercel.app";
const preview = "https://via-nova-qa123-netherstar44s-projects.vercel.app";

test("Pages separa la API canónica, la vista previa solo de salud y la QA configurada", async (t) => {
  const { onRequest } = await import("../functions/api/[[catchall]].ts");
  const calls: { url: string; headers: Headers }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(options.headers) });
    return Response.json({ ok: true }, { headers: {
      "X-ViaNova-Revision": "a".repeat(40), "Cache-Control": "no-store", "Set-Cookie": "fixture=1",
    } });
  });
  const run = (origin: string, path: string, backend = production, method = "GET", healthOrigin = preview) =>
    onRequest({
      request: new Request(origin + path, { method, headers: { "X-Fixture": "private" } }),
      env: {
        BACKEND_URL: backend,
        ASSETS: { fetch: async () => Response.json({ healthOrigin }) },
      },
    });

  assert.equal((await run(pages, "/api/auth/me")).status, 503);
  assert.equal((await run(pages, "/api/health", production, "POST")).status, 503);
  assert.equal((await run(pages, "/api/health", production, "GET", production)).status, 503);
  assert.equal((await run(pages, "/api/health", production, "GET", "https://other.example")).status, 503);
  assert.equal(calls.length, 0);

  const limited = await run(pages, "/api/health");
  assert.equal(limited.headers.get("X-ViaNova-Proxy"), "health-only");
  assert.equal(limited.headers.get("X-ViaNova-Revision"), "a".repeat(40));
  assert.equal(limited.headers.get("set-cookie"), null);
  assert.equal(calls[0].url, preview + "/api/health");
  assert.equal(calls[0].headers.has("X-Fixture"), false);
  assert.equal((await run(pages, "/api/auth/me", preview)).headers.get("X-ViaNova-Proxy"), "qa");
  assert.equal(calls[1].url, preview + "/api/auth/me");
  assert.equal((await run("https://vianova.pages.dev", "/api/health")).headers.get("X-ViaNova-Proxy"), "canonical");
  assert.equal(calls[2].url, production + "/api/health");
});

test("Vercel sirve salud y sesión anónima con el contrato público, sin inicializar tablas", async () => {
  const { randomBytes } = await import("node:crypto");
  const { once } = await import("node:events");
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.VERCEL_GIT_COMMIT_SHA = "a".repeat(40);
  delete process.env.DATABASE_URL;
  const { default: app } = await import("../api/index.js");
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = "http://127.0.0.1:" + address.port;
    const health = await fetch(base + "/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("X-ViaNova-Revision"), "a".repeat(40));
    assert.equal(health.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await health.json(), { ok: true });
    const session = await fetch(base + "/api/auth/me");
    assert.equal(session.status, 200);
    assert.equal(session.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await session.json(), { user: null });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
