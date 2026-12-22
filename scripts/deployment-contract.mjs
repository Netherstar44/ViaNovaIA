// Shared by the build, Pages Function and QA runner. No provider credentials.
export class DeploymentError extends Error {}

export const canonical = {
  vercel: "https://via-nova-ia.vercel.app",
  cloudflare: "https://vianova.pages.dev",
};
const previews = {
  // Reject mutable branch aliases such as -git-main-.
  vercel: /^via-nova(?:-ia)?-[a-z0-9]+-netherstar44s-projects\.vercel\.app$/,
  cloudflare: /^[a-z0-9-]+\.vianova\.pages\.dev$/,
};

export function deploymentOrigin(value, platform, previewOnly = false) {
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password ||
      (value !== url.origin && value !== url.origin + "/") ||
      !(previews[platform]?.test(url.hostname) || (!previewOnly && url.origin === canonical[platform]))) {
    throw new DeploymentError("Se requiere un origen HTTPS de ViaNova permitido para el entorno.");
  }
  return url.origin;
}

export const entryPattern = /^\/assets\/index-[a-zA-Z0-9_-]+\.js$/;

export function frontendEntry(html) {
  const entry = html.match(/<script\b[^>]*\ssrc=["'](\/assets\/index-[a-zA-Z0-9_-]+\.js)["']/i);
  return entry?.[1] ?? null;
}
