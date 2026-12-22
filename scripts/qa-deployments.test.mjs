import test from "node:test";
import assert from "node:assert/strict";
import { deploymentOrigin, findVercelPreview, pairedReport } from "./qa-deployments.mjs";

const revision = "a".repeat(40);
const otherRevision = "b".repeat(40);
const origins = {
  vercel: "https://via-nova-ia.vercel.app",
  cloudflare: "https://vianova.pages.dev",
};

function response(body, contentType, headers = {}) {
  return new Response(body, { headers: { "Content-Type": contentType, ...headers } });
}

function deploymentFixture({ pagesRevision = revision, pagesApiRevision = revision, googleRedirect = false } = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, "error");
    const isPages = url.origin === origins.cloudflare;
    switch (url.pathname) {
      case "/release-revision.json":
        return response(JSON.stringify({ revision: isPages ? pagesRevision : revision }), "application/json");
      case "/api/health":
        return response('{"ok":true}', "application/json", {
          "Cache-Control": "no-store",
          "X-ViaNova-Revision": isPages ? pagesApiRevision : revision,
        });
      case "/":
        return response('<div id="root"></div>', "text/html", {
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
  const preview = "https://via-nova-qa123-netherstar44s-projects.vercel.app";
  const calls = [];
  const found = await findVercelPreview(revision, {
    fetchImpl: async (url) => {
      calls.push(url);
      const prefix = "https://api.github.com/repos/Netherstar44/ViaNovaIA/deployments";
      if (url.startsWith(prefix + "?")) {
        return Response.json([
          { sha: otherRevision, id: 1, creator: { login: "vercel[bot]" } },
          { sha: revision, id: 2, creator: { login: "other-bot[bot]" } },
          { sha: revision, id: 3, creator: { login: "vercel[bot]" } },
        ]);
      }
      assert.equal(url, prefix + "/3/statuses?per_page=1");
      return Response.json([{ state: "success", creator: { login: "vercel[bot]" }, environment_url: preview }]);
    },
  });
  assert.equal(found, preview);
  assert.equal(calls.length, 2);
});
