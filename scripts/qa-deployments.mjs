import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

import { canonical, DeploymentError, deploymentOrigin, entryPattern, frontendEntry } from "./deployment-contract.mjs";
export { deploymentOrigin };

const fullHash = /^[a-f0-9]{40}$/;

function failureReason(error) {
  return error instanceof DeploymentError ? error.message : "No se pudo verificar el despliegue.";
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
      if (size > maxBytes) throw new DeploymentError("Respuesta fuera del límite de QA.");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function fetchCheck(origin, path, fetchImpl, evaluate, headers = {}) {
  let status;
  let ttfbMs;
  try {
    const start = performance.now();
    const response = await fetchImpl(new URL(path, origin), {
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      credentials: "omit",
      headers: { "Cache-Control": "no-cache", ...headers },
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
  return response.status === 200 && response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === type;
}

export async function readRevision(origin, fetchImpl = fetch) {
  return fetchCheck(origin, "/release-revision.json", fetchImpl, (response, body) => {
    if (!contentKind(response, "application/json")) return { ok: false, revision: null };
    const marker = JSON.parse(body);
    const revision = typeof marker?.revision === "string" && fullHash.test(marker.revision) ? marker.revision : null;
    const entry = typeof marker?.entry === "string" && entryPattern.test(marker.entry) ? marker.entry : null;
    return { ok: Boolean(revision && entry), revision, entry };
  });
}

export async function smoke(origin, { expectedRevision, frontend, platform, fetchImpl = fetch } = {}) {
  const tests = {
    "/": (res, body) => ({
      ok: contentKind(res, "text/html") && /<div\b[^>]*\bid=["']root["']/i.test(body) &&
        res.headers.get("x-content-type-options")?.toLowerCase() === "nosniff" &&
        res.headers.get("x-frame-options")?.toUpperCase() === "DENY" &&
        /^max-age=[1-9]/i.test(res.headers.get("strict-transport-security") ?? "") &&
        Boolean(res.headers.get("referrer-policy")) &&
        Boolean(res.headers.get("permissions-policy")),
      entry: frontendEntry(body),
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
      const scope = res.headers.get("x-vianova-proxy");
      const proxy = ["canonical", "qa", "health-only"].includes(scope) ? scope : null;
      const eligible = platform !== "cloudflare" || proxy === (origin === canonical.cloudflare ? "canonical" : "qa");
      return { ok: healthy && (!expectedRevision || (revision === expectedRevision && noStore && eligible)),
        healthy, revision, noStore, proxy };
    },
  };
  // Sequence within a host to keep production load low; hosts run concurrently.
  const result = [];
  for (const [path, evaluate] of Object.entries(tests)) result.push(await fetchCheck(origin, path, fetchImpl, evaluate));
  const health = result.find((x) => x.path === "/api/health");
  if (expectedRevision && frontend?.ok && frontend.revision === expectedRevision && health.ok) {
    // Current builds serve this anonymous contract without touching a database.
    result.push(await fetchCheck(origin, "/api/auth/me", fetchImpl, (res, body) => {
      const originAllowed = res.headers.get("access-control-allow-origin") === origin &&
        res.headers.get("access-control-allow-credentials") === "true";
      const ok = contentKind(res, "application/json") && JSON.parse(body)?.user === null &&
        /\bno-store\b/i.test(res.headers.get("cache-control") ?? "") && originAllowed;
      return { ok, originAllowed };
    }, { Origin: origin }));
  }
  return result;
}

export async function pairedReport(origins, expectedRevision, { waitSeconds = 0, fetchImpl = fetch } = {}) {
  const entries = Object.keys(canonical).map((name) => [name, deploymentOrigin(origins[name], name)]);
  const productionCount = entries.filter(([name, url]) => url === canonical[name]).length;
  if (productionCount === 1) throw new DeploymentError("No se puede mezclar producción con una vista previa.");
  if (expectedRevision && !fullHash.test(expectedRevision)) throw new DeploymentError("SHA inválido.");
  const expires = Date.now() + waitSeconds * 1000;
  const getRevisions = () => Promise.all(entries.map(([, origin]) => readRevision(origin, fetchImpl)));
  let revisions = await getRevisions();
  while (expectedRevision && revisions.some((x) => x.revision !== expectedRevision) && Date.now() + 15_000 < expires) {
    await delay(15_000);
    revisions = await getRevisions();
  }
  const hosts = await Promise.all(entries.map(async ([platform, origin], i) => {
    const checks = await smoke(origin, { expectedRevision, frontend: revisions[i], platform, fetchImpl });
    const entryMatches = Boolean(revisions[i].entry) && revisions[i].entry === checks.find((x) => x.path === "/")?.entry;
    return {
      platform, origin,
      frontend: revisions[i],
      checks, entryMatches,
      smokePassed: checks.every((x) => x.ok) && (!expectedRevision || (entryMatches &&
        checks.some((x) => x.path === "/api/auth/me" && x.ok))),
    };
  }));
  const sameRevision = Boolean(expectedRevision) && hosts.every((host) => host.smokePassed && host.frontend.revision === expectedRevision &&
    host.checks.find((x) => x.path === "/api/health")?.revision === expectedRevision);
  return { testedAt: new Date().toISOString(), expectedRevision: expectedRevision ?? null, sameRevision, hosts };
}

export async function findVercelPreview(revision, { fetchImpl = fetch, token, waitSeconds = 0 } = {}) {
  if (!fullHash.test(revision)) throw new DeploymentError("SHA inválido para la vista previa de Vercel.");
  const repository = "https://api.github.com/repos/Netherstar44/ViaNovaIA";
  const headers = {
    Accept: "application/vnd.github+json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const readJson = async (relativePath) => {
    const response = await fetchImpl(repository + relativePath, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new DeploymentError(`GitHub no confirmó los despliegues de la revisión (HTTP ${response.status}).`);
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data)) throw new DeploymentError("GitHub no devolvió la lista de despliegues esperada.");
    return data;
  };
  const expires = Date.now() + waitSeconds * 1000;
  do {
    const builds = await readJson(`/deployments?sha=${revision}&per_page=20`);
    for (const build of builds) {
      if (build?.sha !== revision || build?.creator?.login !== "vercel[bot]" || !Number.isSafeInteger(build.id)) continue;
      if (build.production_environment === true || build.environment?.toLowerCase() !== "preview") continue;
      const [status] = await readJson(`/deployments/${build.id}/statuses?per_page=1`);
      if (status?.state !== "success" || status?.creator?.login !== "vercel[bot]" || !status.environment_url) continue;
      if (status.environment && status.environment.toLowerCase() !== "preview") continue;
      return deploymentOrigin(status.environment_url, "vercel", true);
    }
    if (Date.now() + 15_000 >= expires) break;
    await delay(15_000);
  } while (Date.now() < expires);
  throw new DeploymentError("No se confirmó una vista previa de Vercel exitosa para el SHA exacto.");
}

export function previewMarker(marker, revision, origin) {
  if (!fullHash.test(revision) || marker?.revision !== revision || typeof marker.entry !== "string" || !entryPattern.test(marker.entry)) {
    throw new DeploymentError("El marcador de Pages no corresponde al build de la revisión.");
  }
  return { revision, entry: marker.entry, healthOrigin: deploymentOrigin(origin, "vercel", true) };
}

async function main() {
  const expectedRevision = process.env.EXPECTED_REVISION;
  if (expectedRevision ? !fullHash.test(expectedRevision) : process.env.QA_BASELINE !== "1") {
    throw new DeploymentError("Define EXPECTED_REVISION con el SHA completo (o QA_BASELINE=1 para línea base sin paridad).");
  }
  const waitSeconds = Number(process.env.QA_WAIT_SECONDS ?? 0);
  if (!Number.isInteger(waitSeconds) || waitSeconds < 0 || waitSeconds > 300) throw new DeploymentError("QA_WAIT_SECONDS debe estar entre 0 y 300.");
  const reportFile = process.env.REPORT_FILE ?? "release-qa/deployments.json";
  await mkdir(dirname(reportFile), { recursive: true });
  let result;
  try {
    if (process.argv[2] === "--prepare-preview") {
      const origin = await findVercelPreview(expectedRevision, { token: process.env.GITHUB_TOKEN, waitSeconds });
      const file = "dist/public/release-revision.json";
      const marker = previewMarker(JSON.parse(await readFile(file, "utf8")), expectedRevision, origin);
      await writeFile(file, JSON.stringify(marker) + "\n");
      if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, "origin=" + origin + "\n");
      return;
    }
    const explicitVercel = process.env.VERCEL_SITE_URL;
    const explicitPages = process.env.CLOUDFLARE_SITE_URL;
    if (process.env.QA_FIND_VERCEL_PREVIEW === "1" && (!expectedRevision || !explicitPages)) {
      throw new DeploymentError("Falta SHA o URL de Pages para comprobar la vista previa.");
    }
    const origins = {
      vercel: explicitVercel ? deploymentOrigin(explicitVercel, "vercel")
        : process.env.QA_FIND_VERCEL_PREVIEW === "1"
          ? await findVercelPreview(expectedRevision, { token: process.env.GITHUB_TOKEN, waitSeconds })
          : canonical.vercel,
      cloudflare: deploymentOrigin(explicitPages || canonical.cloudflare, "cloudflare"),
    };
    result = await pairedReport(origins, expectedRevision, { waitSeconds });
  } catch (error) {
    await writeFile(reportFile, JSON.stringify({
      testedAt: new Date().toISOString(), expectedRevision, sameRevision: false, reason: failureReason(error),
    }, null, 2) + "\n");
    throw error;
  }
  await writeFile(reportFile, JSON.stringify(result, null, 2) + "\n");
  for (const host of result.hosts) {
    const api = host.checks.find((x) => x.path === "/api/health");
    console.log(`${host.platform}: frontend ${host.frontend.revision ?? "sin SHA"}, API ${api.revision ?? "sin SHA"}, smoke ${host.checks.filter((x) => x.ok).length}/${host.checks.length}`);
    if (expectedRevision && !host.entryMatches) console.log("  La entrada HTML no concuerda con el marcador de build.");
    if (api.proxy === "health-only") console.log("  El proxy solo admite salud. La API de QA está pendiente.");
    for (const check of host.checks.filter((x) => !x.ok)) console.log(`  ${check.path}: ${check.status ?? "sin respuesta"}`);
  }
  if (!result.hosts.every((host) => host.smokePassed) || (expectedRevision && !result.sameRevision)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(failureReason(error)); process.exitCode = 1; });
}
