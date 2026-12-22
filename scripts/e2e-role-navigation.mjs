// Verificación de navegación de la SPA contra fixtures locales; no usa una cuenta ni base real.
// Requiere playwright-core instalado en el entorno de QA y Chromium local.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const { chromium } = createRequire(pathToFileURL(resolve("package.json")))(
  process.env.PLAYWRIGHT_CORE_PATH ? resolve(process.env.PLAYWRIGHT_CORE_PATH) : "playwright-core",
);
const base = new URL(process.env.QA_UI_BASE ?? "http://127.0.0.1:5058");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Usa exclusivamente una compilación local.");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const assertUrl = (page, target) => page.waitForURL(new URL(target, base).href, { timeout: 20_000 });
const fixture = (role, roleChangedAt = "2026-12-01T09:00:00Z") => ({
  username: "route-fixture", role, roleChangedAt, roles: [role], name: "Perfil de prueba",
});

const panels = new Map([
  ["traveler", "/dashboard"], ["hotel", "/dashboard"], ["restaurant", "/dashboard"],
  ["recreation", "/dashboard"], ["translator", "/dashboard"], ["taxi", "/taxi-dashboard"], ["admin", "/admin"],
]);
const themes = ["light", "dark", "sunset", "ocean", "forest"];
let checks = 0;

async function scenario(username, theme, width, run, opts = {}) {
  const context = await browser.newContext({ viewport: { width, height: 860 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  const apiCalls = [];
  let user = username;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(({ preferredTheme, cached }) => {
    localStorage.setItem("theme", preferredTheme);
    if (cached) localStorage.setItem("user", JSON.stringify(cached));
  }, { preferredTheme: theme, cached: opts.cached ?? null });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    apiCalls.push([route.request().method(), url.pathname]);
    if (url.pathname === "/api/auth/me") {
      if (opts.delayMe) await delay(opts.delayMe);
      return route.fulfill({ status: user || process.env.QA_ANONYMOUS_RESPONSE === "null" ? 200 : 401, json: { user } });
    }
    if (url.pathname === "/api/auth/login") {
      user = fixture("hotel");
      return route.fulfill({ json: { user } });
    }
    if (url.pathname === "/api/auth/verify-reset-token") {
      return route.fulfill({ json: { valid: true } });
    }
    if (url.pathname === "/api/users/role") {
      if (opts.rejectRoleChange) return route.fulfill({ status: 429, json: { message: "Intenta nuevamente más tarde." } });
      user = fixture(route.request().postDataJSON().role);
      return route.fulfill({ json: { user } });
    }
    if (url.pathname.endsWith("/roles")) return route.fulfill({ json: { roles: [{ role: user?.role ?? "traveler" }] } });
    if (url.pathname.startsWith("/api/notifications") || url.pathname.endsWith("/nearby")) return route.fulfill({ json: [] });
    return route.fulfill({ json: { products: [], services: [], orders: [], rides: [], earnings: [], withdrawals: [] } });
  });
  try {
    await run(page, apiCalls);
    assert.equal(await page.locator("html").evaluate((root, value) => root.classList.contains(value), theme), true);
    assert.deepEqual(errors, []);
    checks++;
  } finally {
    await context.close();
  }
}

try {
  for (const [index, [role, panel]] of Array.from(panels.entries()).entries()) {
    await scenario(fixture(role), themes[index % themes.length], [360, 768, 1440][index % 3], async (page) => {
      await page.goto(new URL("/login", base).href);
      await assertUrl(page, panel);
      await page.locator("h1").first().waitFor({ state: "visible", timeout: 20_000 });
      await page.goto(new URL(role === "admin" ? "/taxi-dashboard" : "/admin", base).href);
      await assertUrl(page, panel);
      await page.goto(new URL("/products", base).href);
      if (role === "taxi" || role === "traveler" || role === "admin") {
        await assertUrl(page, role === "taxi" ? "/taxi-dashboard" : "/dashboard");
      } else {
        await page.getByRole("heading", { name: "Mis Productos", exact: true }).waitFor({ timeout: 20_000 });
        await page.getByRole("link", { name: "Mis servicios", exact: true }).click();
        await assertUrl(page, "/products?seccion=servicios");
      }
      await page.goto(new URL("/my-products", base).href);
      const canEdit = role !== "traveler" && role !== "admin";
      await assertUrl(page, canEdit ? "/products?seccion=servicios" : "/settings");
      if (canEdit) await page.getByRole("link", { name: "Volver al panel" }).waitFor({ timeout: 20_000 });
    });
  }
  await scenario(null, "dark", 360, async (page, requests) => {
    await page.goto(new URL("/admin", base).href);
    await assertUrl(page, "/login");
    assert.equal(requests.some(([, path]) => path === "/api/admin/stats"), false);
    await page.locator("#login-username").fill("route-fixture");
    await page.locator("#login-password").fill("fixture-input-not-a-real-password");
    await page.locator("#login-password").press("Enter");
    await assertUrl(page, "/dashboard");
  }, { cached: fixture("admin"), delayMe: 600 });
  await scenario(fixture("traveler", null), "sunset", 768, async (page) => {
    await page.goto(new URL("/login", base).href);
    await assertUrl(page, "/select-role");
    await page.getByRole("button", { name: /Transporte/ }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await assertUrl(page, "/taxi-dashboard");
    await page.getByRole("heading", { name: "Panel del Taxista" }).waitFor({ timeout: 20_000 });
  });
  await scenario(fixture("traveler", null), "ocean", 1440, async (page) => {
    await page.goto(new URL("/select-role", base).href);
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByRole("alert").getByText("Intenta nuevamente más tarde.").waitFor({ timeout: 20_000 });
    await assertUrl(page, "/select-role");
  }, { rejectRoleChange: true });
  await scenario(fixture("taxi"), "forest", 360, async (page) => {
    await page.goto(new URL("/login#google=1", base).href);
    await assertUrl(page, "/taxi-dashboard");
    await page.getByRole("heading", { name: "Panel del Taxista" }).waitFor({ timeout: 20_000 });
    await page.getByRole("navigation", { name: "Menú principal" }).getByRole("link", { name: "Perfil" }).waitFor();
    assert.equal(new URL(page.url()).hash, "");
  });
  await scenario(fixture("hotel"), "light", 768, async (page) => {
    await page.goto(new URL("/login#reset_token=local-test-fixture", base).href);
    await page.getByText("Código verificado. Crea tu nueva contraseña.", { exact: true }).waitFor({ timeout: 20_000 });
    await assertUrl(page, "/login");
  });
  await scenario(null, "dark", 1440, async (page) => {
    await page.goto(new URL("/", base).href);
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 20_000 });
    await assertUrl(page, "/");
  });
  console.log(JSON.stringify({ checks, themes, widths: [360, 768, 1440], api: "fixtures locales" }));
} finally {
  await browser.close();
}
