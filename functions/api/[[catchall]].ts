import { canonical, deploymentOrigin } from "../../scripts/deployment-contract.mjs";

interface Env {
  ASSETS: { fetch: (url: string) => Promise<Response> };
  BACKEND_URL?: string;
}

function splitCookiesString(str: string): string[] {
  if (!str) return [];
  const cookies: string[] = [];
  let start = 0;
  let inExpires = false;
  for (let i = 0; i < str.length; i++) {
    if (str.slice(i, i + 8).toLowerCase() === "expires=") inExpires = true;
    if (inExpires && str[i] === ";") inExpires = false;
    if (!inExpires && str[i] === "," && str[i + 1] === " ") {
      cookies.push(str.slice(start, i).trim());
      start = i + 2;
    }
  }
  if (start < str.length) cookies.push(str.slice(start).trim());
  return cookies;
}

function unavailable(status = 503) {
  return Response.json({ error: "API no disponible para este despliegue." }, {
    status, headers: { "Cache-Control": "no-store" },
  });
}

// Only CI-selected Vercel previews may answer anonymous health checks.
// Neither request credentials nor response cookies cross this boundary.
async function previewHealth(url: URL, env: Env) {
  const marker = await env.ASSETS.fetch(url.origin + "/release-revision.json");
  if (!marker.ok || !marker.headers.get("Content-Type")?.includes("application/json")) return unavailable();
  const { healthOrigin } = await marker.json() as { healthOrigin?: string };
  const preview = deploymentOrigin(healthOrigin, "vercel", true);
  const upstream = await fetch(preview + "/api/health", {
    headers: { "Cache-Control": "no-cache" }, redirect: "error", credentials: "omit",
  });
  if (upstream.status !== 200 || upstream.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
    return unavailable(502);
  }
  const headers = new Headers({ "X-ViaNova-Proxy": "health-only" });
  for (const key of ["Content-Type", "Cache-Control", "X-ViaNova-Revision"]) {
    const value = upstream.headers.get(key);
    if (value) headers.set(key, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);
  const isPreview = url.origin !== canonical.cloudflare;
  let backendBase: string;
  try {
    deploymentOrigin(url.origin, "cloudflare");
    backendBase = deploymentOrigin(context.env.BACKEND_URL || canonical.vercel, "vercel");
    if (isPreview && backendBase === canonical.vercel) {
      if (context.request.method !== "GET" || url.pathname !== "/api/health" || url.search) return unavailable();
      return await previewHealth(url, context.env);
    }
    if (!isPreview && backendBase !== canonical.vercel) return unavailable();
  } catch {
    return unavailable();
  }
  const targetUrl = new URL(backendBase);
  targetUrl.pathname = url.pathname;
  targetUrl.search = url.search;

  const requestHeaders = new Headers(context.request.headers);
  requestHeaders.set("Host", targetUrl.host);
  requestHeaders.set("X-Forwarded-Host", url.host);
  requestHeaders.set("X-Forwarded-Proto", url.protocol.replace(":", ""));

  try {
    const response = await fetch(targetUrl.toString(), {
      method: context.request.method,
      headers: requestHeaders,
      body: context.request.body,
      redirect: "manual",
    });

    const responseHeaders = new Headers(response.headers);
    // Preserve the API's own origin decision, including a denied origin.
    responseHeaders.set("X-ViaNova-Proxy", isPreview ? "qa" : "canonical");

    // Interceptar cualquier redirección (3xx), tanto URLs directas como parámetros codificados en OAuth
    const location = responseHeaders.get("Location");
    if (location) {
      const originDecoded = url.origin;
      const originEncoded = encodeURIComponent(url.origin);
      const rewritten = location
        .replaceAll(backendBase, originDecoded)
        .replaceAll(encodeURIComponent(backendBase), originEncoded);
      responseHeaders.set("Location", rewritten);
    }

    // Preservar múltiples cookies individuales y eliminar Domain para que pertenezcan a Pages
    const rawCookies: string[] =
      typeof (response.headers as any).getSetCookie === "function"
        ? (response.headers as any).getSetCookie()
        : splitCookiesString(response.headers.get("Set-Cookie") || "");

    if (rawCookies.length > 0) {
      responseHeaders.delete("Set-Cookie");
      for (const cookie of rawCookies) {
        const rewrittenCookie = cookie.replace(/Domain=[^;]+;?/gi, "").trim();
        if (rewrittenCookie) {
          responseHeaders.append("Set-Cookie", rewrittenCookie);
        }
      }
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch {
    return unavailable(502);
  }
};
