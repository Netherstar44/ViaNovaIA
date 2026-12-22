// Tras npm run build, ejecutar node scripts/e2e-product-accessibility.mjs.
// PLAYWRIGHT_CORE_PATH y CHROMIUM_PATH pueden apuntar a las herramientas externas de QA.
import assert from "node:assert/strict";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import express from "express";

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE_PATH ? resolve(process.env.PLAYWRIGHT_CORE_PATH) : "playwright-core",
);
const root = resolve("dist/public");
await access(resolve(root, "index.html"));
const product = {
  id: "fixture", name: "Producto de prueba", role_category: "recreation", price: 30000,
  provider_handle: "vn_" + "ab".repeat(16),
  currency: "COP", provider_name: "Proveedor de prueba", stock: 4, media: [],
};
const app = express();
app.get("/explore", (_req, res) => res.sendFile(resolve(root, "index.html")));
app.get("/api/auth/me", (_req, res) => res.json({ user: null }));
app.get("/api/products", (_req, res) => res.json({ products: [product], total: 1, hasMore: false }));
app.get("/api/bookings/slots/fixture", (_req, res) => res.json([{
  id: "slot", startTime: "2026-09-15T17:00:00Z", endTime: "2026-09-15T18:00:00Z", capacity: 5, booked: 2,
}]));
app.use(express.static(root));

function luminance(rgb) {
  const [r, g, b] = rgb.map(value => value / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// El fondo más frecuente del recorte incluye transparencias y el degradado del modal.
// Se mide el color del texto sin el suavizado de los bordes de los glifos.
async function contrast(locator) {
  const foreground = await locator.evaluate(el => getComputedStyle(el).color);
  const image = await loadImage(await locator.screenshot({ animations: "disabled" }));
  const canvas = createCanvas(image.width, image.height).getContext("2d");
  canvas.drawImage(image, 0, 0);
  const pixels = canvas.getImageData(0, 0, image.width, image.height).data;
  const counts = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = pixels.slice(i, i + 3).join(",");
    counts.set(rgb, (counts.get(rgb) ?? 0) + 1);
  }
  const [background] = [...counts].sort((a, b) => b[1] - a[1])[0];
  canvas.fillStyle = foreground;
  canvas.fillRect(0, 0, 1, 1);
  const text = luminance([...canvas.getImageData(0, 0, 1, 1).data]);
  const surface = luminance(background.split(",").map(Number));
  return (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
}

async function measure(browser, base, width, theme) {
  const context = await browser.newContext({
    viewport: { width, height: 820 }, hasTouch: width === 360, isMobile: width === 360,
    reducedMotion: "reduce", serviceWorkers: "block", locale: "es-CO", timezoneId: "America/Bogota",
  });
  try {
    await context.route("**/*", route => {
      const request = route.request();
      return new URL(request.url()).origin === base && request.method() === "GET"
        ? route.continue() : route.abort("blockedbyclient");
    });
    await context.addInitScript(theme => localStorage.setItem("theme", theme), theme);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await page.clock.setFixedTime(new Date("2026-09-15T15:00:00Z"));
    await page.goto(base + "/explore");
    await page.getByRole("button", { name: product.name }).click();
    const modal = page.locator(".glass-scrim--deep").last();
    const badge = modal.getByText("3 cupos libres", { exact: true });
    await badge.waitFor();
    const provider = modal.getByRole("link", { name: product.provider_name });
    assert.equal(await provider.getAttribute("href"), "/u/@" + product.provider_handle);
    await page.bringToFront();
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.locator("html").evaluate((el, name) => el.classList.contains(name), theme));
    const calendar = modal.locator("[data-slot=calendar]");
    const days = calendar.locator("td button[data-day]");
    const arrows = calendar.locator("nav button");
    assert.ok(await days.count() >= 28);
    assert.equal(await arrows.count(), 2);
    const size = await calendar.locator("td button[data-day], nav button").evaluateAll(nodes =>
      Math.min(...nodes.map(node => Math.min(node.getBoundingClientRect().width, node.getBoundingClientRect().height))));
    assert.ok(size >= 24, "El calendario requiere controles de al menos 24 px");
    const today = calendar.locator('td button[data-day][data-selected-single="true"]');
    await today.press("ArrowRight");
    await page.keyboard.press("Enter");
    await modal.getByText("No hay horarios para este día.").waitFor();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await badge.waitFor();
    const amounts = modal.getByText(/30\.000/);
    assert.equal(await amounts.count(), 2);
    const ratios = {
      category: await contrast(modal.getByText(product.role_category, { exact: true })),
      price: await contrast(amounts.first()),
      total: await contrast(amounts.last()),
      available: await contrast(badge),
    };
    const slot = modal.getByRole("button", { name: /3 cupos libres/ });
    assert.equal(await slot.getAttribute("aria-pressed"), "false");
    if (width === 360) await slot.tap();
    else await slot.press("Enter");
    assert.equal(await slot.getAttribute("aria-pressed"), "true");
    ratios.selected = await contrast(badge);
    for (const [label, ratio] of Object.entries(ratios)) {
      assert.ok(ratio >= 4.5, [width, theme, label, ratio.toFixed(2)].join(" "));
    }
    await modal.getByRole("button", { name: "Aumentar cantidad" }).click();
    await modal.getByText(/60\.000/).waitFor();
    await modal.getByRole("button", { name: "Disminuir cantidad" }).click();
    assert.equal(await modal.locator(".overflow-y-auto").last().evaluate(el => el.scrollWidth - el.clientWidth), 0);
    assert.deepEqual(errors, []);
    return { width, theme, size, minContrast: +Math.min(...Object.values(ratios)).toFixed(2) };
  } finally {
    await context.close();
  }
}

const server = app.listen(0, "127.0.0.1");
let browser;
try {
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", headless: true });
  const checks = [];
  for (const width of [360, 768, 1440]) {
    for (const theme of ["light", "dark", "sunset", "ocean", "forest"]) {
      checks.push(await measure(browser, base, width, theme));
    }
  }
  console.log(JSON.stringify({ browser: browser.version(), checks }));
} finally {
  server.closeAllConnections();
  server.close();
  await browser?.close();
}
