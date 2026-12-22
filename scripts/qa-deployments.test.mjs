import test from "node:test";
import assert from "node:assert/strict";
import { deploymentOrigin, findVercelPreview, pairedReport, previewMarker } from "./qa-deployments.mjs";

const revision = "a".repeat(40);
const otherRevision = "b".repeat(40);
const origins = {
  vercel: "https://via-nova-ia.vercel.app",
  cloudflare: "https://vianova.pages.dev",
};

function response(body, contentType, headers = {}) {
  return new Response(body, { headers: { "Content-Type": contentType, ...headers } });
}

const preview = "https://via-nova-qa123-netherstar44s-projects.vercel.app";
const entry = "/assets/index-abc123.js";

function deploymentFixture({
  pagesRevision = revision, pagesApiRevision = revision, googleRedirect = false,
  pagesEntry = entry, cacheControl = "no-store", proxy = "canonical",
  anonymous = true, allowOrigin = true,
} = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(new Headers(options.headers).has("authorization"), false);
    const isPages = url.hostname.endsWith(".pages.dev");
    switch (url.pathname) {
      case "/release-revision.json":
        return response(JSON.stringify({ revision: isPages ? pagesRevision : revision, entry: isPages ? pagesEntry : entry }), "application/json");
      case "/api/health":
        return response('{"ok":true}', "application/json", {
          "Cache-Control": cacheControl,
          ...(isPages ? { "X-ViaNova-Proxy": proxy } : {}),
          "X-ViaNova-Revision": isPages ? pagesApiRevision : revision,
        });
      case "/api/auth/me":
        assert.equal(new Headers(options.headers).get("origin"), url.origin);
        if (!anonymous) return new Response(null, { status: 503 });
        return response('{"user":null}', "application/json", {
          "Cache-Control": "no-store",
          ...(allowOrigin ? { "Access-Control-Allow-Origin": url.origin, "Access-Control-Allow-Credentials": "true" } : {}),
        });
      case "/":
        return response('<div id="root"></div><script type="module" src="/assets/index-abc123.js"></script>', "text/html", {
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Strict-Transport-Security": "max-age=31536000",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "Permissions-Policy": "camera=(self)",
        });
      case "/explore":
        return response("<title>Explorar</title>", "text/html");
      case "/que-hacer-en-neiva":
        return response('<link rel="canonical" href="https://vianova.pages.dev/que-hacer-en-neiva"><h1>Qué hacer en Neiva</h1>', "text/html");
      case "/login":
        return googleRedirect ? Response.redirect("https://example.com") : response("<title>Login</title>", "text/html", { "X-Robots-Tag": "noindex, nofollow" });
      default:
        throw new Error("Unexpected QA path");
    }
  };
}

test("accepts only the two ViaNovaIA projects and their preview hosts", () => {
  assert.equal(deploymentOrigin("https://via-nova-ia-a1-netherstar44s-projects.vercel.app", "vercel"), "https://via-nova-ia-a1-netherstar44s-projects.vercel.app");
  assert.equal(deploymentOrigin("https://via-nova-eelhatok3-netherstar44s-projects.vercel.app", "vercel"), "https://via-nova-eelhatok3-netherstar44s-projects.vercel.app");
  assert.equal(deploymentOrigin("https://qa-pr.vianova.pages.dev", "cloudflare"), "https://qa-pr.vianova.pages.dev");
  assert.throws(() => deploymentOrigin("https://vianova.pages.dev.other.example", "cloudflare"));
  assert.throws(() => deploymentOrigin("https://vianova.pages.dev/path", "cloudflare"));
  assert.throws(() => deploymentOrigin("https://via-nova-ia.vercel.app@other.example", "vercel"));
});

test("passes only when both targets expose the exact frontend and API SHA", async () => {
  const result = await pairedReport(origins, revision, { fetchImpl: deploymentFixture() });
  assert.equal(result.sameRevision, true);
  assert.equal(result.hosts[1].checks.find((c) => c.path === "/api/auth/me")?.ok, true);
  assert.deepEqual(result.hosts.map((host) => host.smokePassed), [true, true]);
});

test("a healthy stale frontend is not equivalent to the candidate", async () => {
  const result = await pairedReport(origins, revision, { fetchImpl: deploymentFixture({ pagesRevision: otherRevision }) });
  assert.equal(result.sameRevision, false);
});

test("a healthy proxy to a different API revision fails parity", async () => {
  const result = await pairedReport(origins, revision, { fetchImpl: deploymentFixture({ pagesApiRevision: otherRevision }) });
  assert.equal(result.sameRevision, false);
  assert.equal(result.hosts[1].smokePassed, false);
  assert.equal(result.hosts[1].checks.find((check) => check.path === "/api/health").healthy, true);
});

test("baseline does not claim parity, and an unexpected route redirect fails smoke", async () => {
  const result = await pairedReport(origins, undefined, { fetchImpl: deploymentFixture({ googleRedirect: true }) });
  assert.equal(result.sameRevision, false);
  assert.deepEqual(result.hosts.map((host) => host.smokePassed), [false, false]);
});


test("selects a successful Vercel deployment by exact revision and provider", async () => {
  const calls = [];
  const found = await findVercelPreview(revision, {
    fetchImpl: async (url) => {
      calls.push(url);
      const prefix = "https://api.github.com/repos/Netherstar44/ViaNovaIA/deployments";
      if (url.startsWith(prefix + "?")) {
        return Response.json([
          { sha: otherRevision, id: 1, creator: { login: "vercel[bot]" } },
          { sha: revision, id: 2, creator: { login: "other-bot[bot]" } },
          { sha: revision, id: 3, environment: "Preview", production_environment: false, creator: { login: "vercel[bot]" } },
        ]);
      }
      assert.equal(url, prefix + "/3/statuses?per_page=1");
      return Response.json([{ state: "success", creator: { login: "vercel[bot]" }, environment_url: preview }]);
    },
  });
  assert.equal(found, preview);
  assert.equal(calls.length, 2);
});

test("a mismatched HTML entry or cacheable health cannot prove revision parity", async () => {
  for (const change of [{ pagesEntry: "/assets/index-stale.js" }, { cacheControl: "max-age=60" }]) {
    const result = await pairedReport(origins, revision, { fetchImpl: deploymentFixture(change) });
    assert.equal(result.sameRevision, false);
  }
});

test("a health-only proxy, missing anonymous API or denied app origin cannot pass", async () => {
  const targets = { vercel: preview, cloudflare: "https://abc123.vianova.pages.dev" };
  for (const change of [{ proxy: "health-only" }, { anonymous: false }, { allowOrigin: false }]) {
    const result = await pairedReport(targets, revision, { fetchImpl: deploymentFixture({ proxy: "qa", ...change }) });
    assert.equal(result.sameRevision, false);
    assert.equal(result.hosts[1].smokePassed, false);
  }
  const ok = await pairedReport(targets, revision, { fetchImpl: deploymentFixture({ proxy: "qa" }) });
  assert.equal(ok.sameRevision, true);
});

test("rejects an incomplete pair and a mixed production/preview pair before fetching", async () => {
  let calls = 0;
  for (const invalid of [{}, { vercel: origins.vercel }, { ...origins, vercel: preview }]) {
    await assert.rejects(pairedReport(invalid, revision, { fetchImpl: () => { calls++; } }));
  }
  assert.equal(calls, 0);
});

test("never binds Pages preview to a production deployment, alias or unrelated project", async () => {
  for (const [environment, url] of [
    ["Production", preview], ["Preview", origins.vercel], ["Preview", "https://other.vercel.app"],
    ["Preview", "https://via-nova-ia-git-main-netherstar44s-projects.vercel.app"],
  ]) {
    await assert.rejects(findVercelPreview(revision, {
      fetchImpl: async (path) => path.includes("/statuses?")
        ? Response.json([{ state: "success", creator: { login: "vercel[bot]" }, environment_url: url }])
        : Response.json([{ sha: revision, id: 3, creator: { login: "vercel[bot]" }, environment, production_environment: environment === "Production" }]),
    }));
  }
});

test("preview marker carries only the matching build entry, SHA and validated public origin", () => {
  assert.deepEqual(previewMarker({ revision, entry, ignored: "discard" }, revision, preview), { revision, entry, healthOrigin: preview });
  assert.throws(() => previewMarker({ revision, entry }, otherRevision, preview));
  assert.throws(() => previewMarker({ revision, entry }, revision, origins.vercel));
  assert.throws(() => previewMarker({ revision, entry: "invalid" }, revision, preview));
});

test("invalid provider payloads never become report or console text", async () => {
  await assert.rejects(findVercelPreview(revision, {
    fetchImpl: async () => new Response("unexpected-provider-content"),
  }), (error) => !error.message.includes("unexpected"));
});

test("a marker for another revision never triggers a session request", async () => {
  const fixture = deploymentFixture({ pagesRevision: otherRevision });
  let calls = 0;
  const result = await pairedReport(origins, revision, {
    fetchImpl: (url, options) => {
      if (url.origin === origins.cloudflare && url.pathname === "/api/auth/me") calls++;
      return fixture(url, options);
    },
  });
  assert.equal(result.sameRevision, false);
  assert.equal(calls, 0);
});
