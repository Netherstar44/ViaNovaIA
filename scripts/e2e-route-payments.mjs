// Solo loopback. No se abre Wompi ni se utiliza una cuenta de la pasarela.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH ? resolve(process.env.PLAYWRIGHT_CORE_PATH) : "playwright-core");
const base = new URL(process.env.QA_UI_BASE || "http://127.0.0.1:5058");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) && base.protocol === "http:");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const user = { username: "fixture", name: "Prueba", role: "traveler", roles: ["traveler"], roleChangedAt: "2026-01-01T00:00:00Z" };
const reference = "VN-CASE-11111111-2222-3333-4444-555555555555";
const transactionId = "fixture-1";
const modes = ["unavailable", "pending", "retry", "requires_review", "sandbox_paid", "checkout", "pending_retry"];
let passed = 0;

try {
  for (const [index, mode] of modes.entries()) {
    const width = [360, 768, 1440, 360, 768, 360, 768][index];
    const theme = ["light", "dark", "sunset", "ocean", "forest", "light", "dark"][index];
    const context = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: "block", reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [], returns = [], creates = [], unexpected = [];
    const available = mode !== "unavailable";
    const status = ["retry", "checkout", "pending_retry"].includes(mode) ? "pending" : mode;
    const trip = {
      id: "trip-fixture", username: user.username, destinationCity: "Prueba", currency: "COP",
      summary: "Ruta local", days: 1, travelers: 1, totalEstimate: 1000, status: "routed", stops: [],
      paymentStatus: available ? status : "none", paymentIntentId: available ? "intent-fixture" : null,
    };
    const intent = {
      id: "intent-fixture", tripId: trip.id, reference, currency: "COP", amount: 1000, amountInCents: 100000,
      method: "wompi", provider: "wompi", sandbox: true, status, expiresAt: new Date(Date.now() + 60_000).toISOString(),
      checkoutUrl: "https://checkout.wompi.co/l/fixture",
    };
    if (mode === "checkout") {
      const fields = new URLSearchParams({
        reference, currency: "COP", "amount-in-cents": String(intent.amountInCents), "expiration-time": intent.expiresAt,
        "public-key": "pub_test_" + "fixture", "signature:integrity": "a".repeat(64),
      });
      intent.checkoutUrl = "https://checkout.wompi.co/p/?" + fields;
    }
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    page.on("pageerror", error => errors.push(error.name));
    await context.route("**/*", async route => {
      const request = route.request();
      const { origin, pathname } = new URL(request.url());
      if (origin !== base.origin) return route.abort("blockedbyclient");
      if (!pathname.startsWith("/api/")) return route.continue();
      const respond = (json, status = 200) => route.fulfill({ json, status });
      if (request.method() === "POST" && pathname === "/api/payments/reconcile") {
        returns.push(request.postDataJSON());
        if (mode === "retry" && returns.length === 1) return respond({}, 503);
        if (mode === "pending_retry" && returns.length === 2) {
          intent.status = trip.paymentStatus = "sandbox_paid";
        }
        return respond({ intent });
      }
      if (request.method() === "POST" && pathname === "/api/payments/intents") {
        creates.push(request.postDataJSON());
        if (creates.length === 1) return respond({ message: "Servicio temporalmente ocupado" }, 503);
        return respond({ intent: { ...intent, provider: "cash", method: "cash", status: "pending", checkoutUrl: null } }, 201);
      }
      if (request.method() !== "GET" && pathname.startsWith("/api/payments/")) unexpected.push(pathname);
      if (pathname === "/api/auth/me") return respond({ user });
      if (pathname.endsWith("/roles")) return respond({ roles: [{ role: user.role }] });
      if (pathname === "/api/payments/config") return respond({
        provider: "wompi", sandbox: true, hostedCheckout: available, mode: available ? "sandbox" : "unavailable",
      });
      if (pathname === "/api/payments/intents") return respond({ intents: available ? [intent] : [] });
      if (pathname === "/api/trips/latest") return respond({ trip });
      if (pathname.startsWith("/api/payment-methods/")) return respond({ methods: [] });
      return respond([]);
    });
    try {
      const target = new URL("/payments", base);
      if (available) target.search = new URLSearchParams({ reference, id: transactionId, status: "APPROVED" });
      await page.goto(target.href);
      const find = text => page.getByText(text, { exact: true }).first();
      await find(available ? "Modo sandbox." : "Pasarela no disponible.").waitFor();
      if (mode === "pending_retry") {
        await page.getByText("Wompi aún no confirma", { exact: false }).waitFor();
        await page.getByRole("button", { name: "Reintentar", exact: true }).click();
        await find("Pago aprobado en sandbox").waitFor();
        assert.equal(creates.length, 0);
      }
      if (mode === "retry") {
        await page.getByRole("button", { name: "Reintentar", exact: true }).click();
        await find("Modo sandbox.").waitFor();
        await page.getByText("El retorno de Wompi", { exact: false }).waitFor({ state: "hidden" });
      }
      if (mode === "sandbox_paid" || mode === "pending_retry") {
        await find("Pago aprobado en sandbox").waitFor();
        assert.equal(await find("Ruta pagada").count(), 0);
      } else {
        const pay = page.getByRole("button", { name: mode === "checkout" ? "Reabrir pago" : "Revisar y pagar", exact: true });
        await pay.waitFor();
        assert.equal(await pay.isEnabled(), available && mode !== "requires_review");
        assert.equal(await find("Pago aprobado en sandbox").count(), 0);
        assert.equal(await find("Ruta pagada").count(), 0);
        if (mode === "requires_review") await page.getByText("No vuelvas a pagar", { exact: false }).waitFor();
        if (mode === "unavailable") {
          await page.getByLabel("Método de pago", { exact: true }).selectOption("cash");
          const cash = page.getByRole("button", { name: "Elegir efectivo", exact: true });
          await cash.click();
          await find("Servicio temporalmente ocupado").waitFor();
          await cash.click();
          await find("Pendiente de pago").waitFor();
          assert.equal(creates.length, 2);
          assert.ok(creates[0].idempotencyKey);
          assert.deepEqual(creates[0], creates[1]);
        }
      }
      assert.deepEqual(returns, Array.from({ length: available ? ["retry", "pending_retry"].includes(mode) ? 2 : 1 : 0 }, () => ({ reference, transactionId })));
      assert.equal(new URL(page.url()).search, "");
      const links = await page.locator('a[href*="checkout.wompi.co"]').evaluateAll(nodes => nodes.map(a => a.href));
      if (mode === "checkout") {
        assert.ok(links.length > 0 && links.every(url => url === intent.checkoutUrl));
      } else {
        assert.deepEqual(links, []);
      }
      assert.equal(await page.getByText("Simular pago sandbox").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.ok(await page.locator("html").evaluate((el, css) => el.classList.contains(css), theme));
      assert.deepEqual([unexpected, errors], [[], []]);
      passed++;
    } finally {
      await context.close();
    }
  }
  console.log(JSON.stringify({ passed, modes, source: "fixtures locales" }));
} finally {
  await browser.close();
}
