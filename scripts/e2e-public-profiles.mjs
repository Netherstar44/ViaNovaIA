// Comprobar enlaces compartibles con sesiones locales. No se usan usuarios reales.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH ? resolve(process.env.PLAYWRIGHT_CORE_PATH) : "playwright-core");
const base = new URL(process.env.QA_UI_BASE ?? "http://127.0.0.1:5058");
assert.ok(base.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const login = "perfil@example.test";
const user = { name: "Perfil de prueba", username: login, role: "traveler", roleChangedAt: "2026-01-01T00:00:00Z" };
const handle = "vn_" + "ab".repeat(16);
const path = "/u/@" + handle;
let passed = 0;
try {
  for (const mode of ["propio", "historico", "visitante", "bloqueado", "desactivado"]) {
    const context = await browser.newContext({ viewport: { width: 360, height: 820 }, serviceWorkers: "block", reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [], directory = [];
    page.on("pageerror", error => errors.push(error.name));
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base.origin) return route.abort("blockedbyclient");
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const respond = (json, status = 200) => route.fulfill({ json, status });
      if (url.pathname === "/api/auth/me") return respond({ user: mode === "visitante" ? null : user });
      if (url.pathname.endsWith("/roles")) return respond({ roles: [{ role: user.role }] });
      if (url.pathname === "/api/user/profile") return respond({ user });
      if (url.pathname.startsWith("/api/public/")) {
        directory.push([request.method(), url.pathname + url.search, request.headers().referer]);
        if (mode === "desactivado" || mode === "bloqueado") return respond({}, 404);
        if (url.pathname === "/api/public/me/handle") return respond({ handle });
        if (url.pathname === "/api/public/profiles/" + handle)
          return respond({ profile: { handle, displayName: user.name } });
      }
      if (url.pathname.startsWith("/api/social/users/")) errors.push("legacy-read");
      return respond([]);
    });
    try {
      const target = mode === "propio" || mode === "desactivado" ? "/profile" :
        mode === "historico" ? "/u/" + encodeURIComponent(login) : path;
      await page.goto(new URL(target, base).href);
      if (mode === "desactivado") {
        const link = page.getByRole("link", { name: "Vista previa de mi perfil" });
        await link.waitFor();
        assert.equal(await link.getAttribute("href"), "/profile/preview");
        assert.equal(await page.getByRole("button", { name: "Copiar enlace" }).count(), 0);
      } else {
        if (mode === "propio") {
          const link = page.getByRole("link", { name: "Ver perfil público" });
          await link.waitFor();
          assert.equal(await link.getAttribute("href"), path);
          await link.click();
        }
        await page.getByRole("heading", { name: mode === "bloqueado" ? "Perfil no disponible" : user.name, exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, path);
        const html = await page.content();
        assert.ok(!html.includes(login) && !html.includes(encodeURIComponent(login)));
        assert.equal(await page.locator('meta[property="og:url"], link[rel="canonical"]').count(), 0);
        assert.match(await page.locator('meta[name="robots"]').getAttribute("content"), /noindex/);
      }
      assert.ok(directory.length > 0);
      for (const [method, route, ref] of directory) {
        assert.equal(method, "GET");
        assert.ok(["/api/public/me/handle", "/api/public/profiles/" + handle].includes(route));
        assert.equal(ref, undefined);
      }
      assert.deepEqual(errors, []);
      passed++;
    } finally {
      await context.close();
    }
  }
  console.log(JSON.stringify({ passed, data: "alias locales" }));
} finally {
  await browser.close();
}
