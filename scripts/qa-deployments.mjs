import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const fullHash = /^[a-f0-9]{40}$/;
const knownHosts = {
  vercel: /^(?:via-nova-ia|via-nova(?:-ia)?-[a-z0-9-]+-netherstar44s-projects)\.vercel\.app$/,
  cloudflare: /^(?:[a-z0-9-]+\.)?vianova\.pages\.dev$/,
};

export function deploymentOrigin(value, platform) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !knownHosts[platform]?.test(url.hostname) || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("La dirección debe ser un origen HTTPS del proyecto ViaNovaIA.");
  }
  return url.origin;
}

async function readResponse(response, maxBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return body + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Respuesta fuera del límite de QA.");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function fetchCheck(origin, path, fetchImpl, evaluate) {
  let status;
  let ttfbMs;
  try {
    const start = performance.now();
    const response = await fetchImpl(new URL(path, origin), {
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: { "Cache-Control": "no-cache" },
    });
    status = response.status;
    ttfbMs = Math.round(performance.now() - start);
    const body = await readResponse(response, 750_000);
    const result = evaluate(response, body);
    return { path, status, ttfbMs, ...result };
  } catch (error) {
    // Never persist response bodies, cookies, or URLs from exception payloads.
    return { path, status, ttfbMs, ok: false, reason: error?.name === "TimeoutError" ? "timeout" : "respuesta no verificable" };
  }
}

function contentKind(response, type) {
  return response.status === 200 && (response.headers.get("content-type") ?? "").includes(type);
}

export async function readRevision(origin, fetchImpl = fetch) {
  return fetchCheck(origin, "/release-revision.json", fetchImpl, (response, body) => {
    if (!contentKind(response, "application/json")) return { ok: false, revision: null };
    const sha = JSON.parse(body)?.revision;
    return { ok: typeof sha === "string" && fullHash.test(sha), revision: typeof sha === "string" && fullHash.test(sha) ? sha : null };
  });
}

export async function smoke(origin, { expectedRevision, fetchImpl = fetch } = {}) {
  const tests = {
    "/": (res, body) => ({
      ok: contentKind(res, "text/html") && /<div\b[^>]*\bid=["']root["']/i.test(body) &&
        res.headers.get("x-content-type-options")?.toLowerCase() === "nosniff" &&
        res.headers.get("x-frame-options")?.toUpperCase() === "DENY" &&
        /^max-age=[1-9]/i.test(res.headers.get("strict-transport-security") ?? "") &&
        Boolean(res.headers.get("referrer-policy")) &&
        Boolean(res.headers.get("permissions-policy")),
      entry: body.match(/\/assets\/index-[a-zA-Z0-9_-]+\.js/)?.[0] ?? null,
    }),
    "/explore": (res, body) => ({ ok: contentKind(res, "text/html") && /<title[ >]/i.test(body) }),
    "/que-hacer-en-neiva": (res, body) => ({
      ok: contentKind(res, "text/html") && /<h1[ >]/i.test(body) &&
        /rel=["']canonical["'][^>]*href=["']https:\/\/vianova\.pages\.dev\/que-hacer-en-neiva["']/i.test(body),
    }),
    "/login": (res) => ({
      ok: contentKind(res, "text/html") && /\bnoindex\b/i.test(res.headers.get("x-robots-tag") ?? ""),
    }),
    "/api/health": (res, body) => {
      const value = res.headers.get("x-vianova-revision");
      const revision = typeof value === "string" && fullHash.test(value) ? value : null;
      const healthy = contentKind(res, "application/json") && JSON.parse(body)?.ok === true;
      const noStore = /\bno-store\b/i.test(res.headers.get("cache-control") ?? "");
      return { ok: healthy && (!expectedRevision || (revision === expectedRevision && noStore)), healthy, revision };
    },
  };
  // Sequence within a host to keep production load low; hosts run concurrently.
  const result = [];
  for (const [path, evaluate] of Object.entries(tests)) result.push(await fetchCheck(origin, path, fetchImpl, evaluate));
  return result;
}

export async function pairedReport(origins, expectedRevision, { waitSeconds = 0, fetchImpl = fetch } = {}) {
  const entries = Object.entries(origins);
  const expires = Date.now() + waitSeconds * 1000;
  const getRevisions = () => Promise.all(entries.map(([, origin]) => readRevision(origin, fetchImpl)));
  let revisions = await getRevisions();
  while (expectedRevision && revisions.some((x) => x.revision !== expectedRevision) && Date.now() + 15_000 < expires) {
    await delay(15_000);
    revisions = await getRevisions();
  }
  const hosts = await Promise.all(entries.map(async ([platform, origin], i) => {
    const checks = await smoke(origin, { expectedRevision, fetchImpl });
    return {
      platform, origin,
      frontend: revisions[i],
      checks,
      smokePassed: checks.every((x) => x.ok),
    };
  }));
  const sameRevision = Boolean(expectedRevision) && hosts.every((host) => host.frontend.revision === expectedRevision &&
    host.checks.find((x) => x.path === "/api/health")?.revision === expectedRevision);
  return { testedAt: new Date().toISOString(), expectedRevision: expectedRevision ?? null, sameRevision, hosts };
}

export async function findVercelPreview(revision, { fetchImpl = fetch, token, waitSeconds = 0 } = {}) {
  if (!fullHash.test(revision)) throw new Error("SHA inválido para la vista previa de Vercel.");
  const repository = "https://api.github.com/repos/Netherstar44/ViaNovaIA";
  const headers = {
    Accept: "application/vnd.github+json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const readJson = async (relativePath) => {
    const response = await fetchImpl(repository + relativePath, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`GitHub no confirmó los despliegues de la revisión (HTTP ${response.status}).`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error("GitHub no devolvió la lista de despliegues esperada.");
    return data;
  };
  const expires = Date.now() + waitSeconds * 1000;
  do {
    const builds = await readJson(`/deployments?sha=${revision}&per_page=20`);
    for (const build of builds) {
      if (build?.sha !== revision || build?.creator?.login !== "vercel[bot]" || !Number.isSafeInteger(build.id)) continue;
      const [status] = await readJson(`/deployments/${build.id}/statuses?per_page=1`);
      if (status?.state !== "success" || status?.creator?.login !== "vercel[bot]" || !status.environment_url) continue;
      return deploymentOrigin(status.environment_url, "vercel");
    }
    if (Date.now() + 15_000 >= expires) break;
    await delay(15_000);
  } while (Date.now() < expires);
  throw new Error("No se confirmó una vista previa de Vercel exitosa para el SHA exacto.");
}

async function main() {
  const expectedRevision = process.env.EXPECTED_REVISION;
  if (expectedRevision ? !fullHash.test(expectedRevision) : process.env.QA_BASELINE !== "1") {
    throw new Error("Define EXPECTED_REVISION con el SHA completo (o QA_BASELINE=1 para línea base sin paridad).");
  }
  const waitSeconds = Number(process.env.QA_WAIT_SECONDS ?? 0);
  if (!Number.isInteger(waitSeconds) || waitSeconds < 0 || waitSeconds > 300) throw new Error("QA_WAIT_SECONDS debe estar entre 0 y 300.");
  const reportFile = process.env.REPORT_FILE ?? "release-qa/deployments.json";
  await mkdir(dirname(reportFile), { recursive: true });
  let origins;
  try {
    const explicitVercel = process.env.VERCEL_SITE_URL;
    const explicitPages = process.env.CLOUDFLARE_SITE_URL;
    if (process.env.QA_FIND_VERCEL_PREVIEW === "1" && (!expectedRevision || !explicitPages)) {
      throw new Error("Falta SHA o URL de Pages para comprobar la vista previa.");
    }
    origins = {
      vercel: explicitVercel ? deploymentOrigin(explicitVercel, "vercel")
        : process.env.QA_FIND_VERCEL_PREVIEW === "1"
          ? await findVercelPreview(expectedRevision, { token: process.env.GITHUB_TOKEN, waitSeconds })
          : "https://via-nova-ia.vercel.app",
      cloudflare: deploymentOrigin(explicitPages || "https://vianova.pages.dev", "cloudflare"),
    };
  } catch (error) {
    await writeFile(reportFile, JSON.stringify({
      testedAt: new Date().toISOString(), expectedRevision, sameRevision: false, reason: error.message,
    }, null, 2) + "\n");
    throw error;
  }
  const result = await pairedReport(origins, expectedRevision, { waitSeconds });
  await writeFile(reportFile, JSON.stringify(result, null, 2) + "\n");
  for (const host of result.hosts) {
    const api = host.checks.find((x) => x.path === "/api/health");
    console.log(`${host.platform}: frontend ${host.frontend.revision ?? "sin SHA"}, API ${api.revision ?? "sin SHA"}, smoke ${host.checks.filter((x) => x.ok).length}/${host.checks.length}`);
    for (const check of host.checks.filter((x) => !x.ok)) console.log(`  ${check.path}: ${check.status ?? "sin respuesta"}`);
  }
  if (!result.hosts.every((host) => host.smokePassed) || (expectedRevision && !result.sameRevision)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
