import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sandboxEnv, sampleTx, signedEvent } from "./wompi-fixture.js";
import { fetchCanonicalTransaction, gatewaySettings, makeCheckout, type CanonicalTransaction } from "../server/wompi-policy.js";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-0123456789-abcdef";
process.env.SESSION_SECRET = "test-session-secret-0123456789-abcd";
process.env.PAYMENT_ENCRYPTION_KEY = "test-payment-key-0123456789-abcdef";

const { validatePaymentMethodDetails, sanitizePaymentMethod } = await import(
  "../server/security.js"
);
const {
  handleWompiEvent,
  getPaymentConfig,
  computeWompiEventChecksum,
  verifyWompiEventChecksum,
  isAllowedWompiCheckoutUrl,
} = await import("../server/payments.js");

test("QR: solo acepta URL HTTPS sin credenciales", () => {
  assert.equal(validatePaymentMethodDetails("qr", "http://x.test/qr").ok, false);
  assert.equal(validatePaymentMethodDetails("qr", "javascript:alert(1)").ok, false);
  assert.equal(validatePaymentMethodDetails("qr", "https://user:pass@x.test/qr").ok, false);
  assert.equal(validatePaymentMethodDetails("qr", "000201010212").ok, false);
  assert.deepEqual(validatePaymentMethodDetails("qr", "https://checkout.wompi.co/l/test"), {
    ok: true,
    details: "https://checkout.wompi.co/l/test",
  });
});

test("tarjeta: nunca acepta PAN completo ni CVV", () => {
  assert.equal(validatePaymentMethodDetails("card", "4242424242424242").ok, false);
  assert.equal(validatePaymentMethodDetails("card", "123").ok, false);
  assert.equal(validatePaymentMethodDetails("card", "4242").ok, true);
  assert.deepEqual(validatePaymentMethodDetails("card", "**** 4242"), {
    ok: true,
    details: "4242",
  });
});

test("Nequi y Daviplata: normaliza celular colombiano y rechaza cuentas", () => {
  assert.deepEqual(validatePaymentMethodDetails("nequi", "+57 300 123 4567"), {
    ok: true,
    details: "3001234567",
  });
  assert.equal(validatePaymentMethodDetails("daviplata", "12345").ok, false);
  assert.equal(validatePaymentMethodDetails("nequi", "1234567890123456").ok, false);
});

test("Bre-B: celular, correo o llave alfanumérica; nunca cuentas largas", () => {
  assert.deepEqual(validatePaymentMethodDetails("breb", "3001234567"), {
    ok: true,
    details: "3001234567",
  });
  assert.deepEqual(validatePaymentMethodDetails("breb", "Pago@Ejemplo.com"), {
    ok: true,
    details: "pago@ejemplo.com",
  });
  assert.equal(validatePaymentMethodDetails("breb", "llaveviajera2026").ok, true);
  assert.equal(validatePaymentMethodDetails("breb", "12345678901234567890").ok, false);
});

test("PSE: solo nombre de banco, sin números de cuenta", () => {
  assert.deepEqual(validatePaymentMethodDetails("pse", "Bancolombia"), {
    ok: true,
    details: "Bancolombia",
  });
  assert.equal(validatePaymentMethodDetails("pse", "1234567890").ok, false);
  assert.equal(validatePaymentMethodDetails("pse", "A".repeat(61)).ok, false);
});

test("efectivo y Wompi no guardan detalles", () => {
  assert.deepEqual(validatePaymentMethodDetails("cash", "cualquier cosa"), {
    ok: true,
    details: null,
  });
  assert.deepEqual(validatePaymentMethodDetails("wompi", "4111111111111111"), {
    ok: true,
    details: null,
  });
});

test("sanitizePaymentMethod enmascara referencias y no expone el detalle", () => {
  const masked = sanitizePaymentMethod({
    id: "pm_1",
    type: "breb",
    label: "Mi Bre-B",
    details: "3001234567",
  });
  assert.notEqual(masked.details, "3001234567");
  assert.equal(masked.hasDetails, true);
  const qr = sanitizePaymentMethod({ id: "pm_2", type: "qr", details: "https://x.test" });
  assert.equal(qr.details, "QR vinculado");
});

test("checksum de Wompi: firma correcta, alterada y ausente fallan", () => {
  const secret = "test-events-secret";
  const payload = {
    event: "transaction.updated",
    data: {
      transaction: {
        id: "tx_123",
        status: "APPROVED",
        amount_in_cents: 150000,
        reference: "VN-TEST",
      },
    },
    signature: {
      properties: [
        "transaction.id",
        "transaction.status",
        "transaction.amount_in_cents",
        "transaction.reference",
      ],
    },
    timestamp: 1700000000,
  };

  const expected = crypto
    .createHash("sha256")
    .update(`tx_123APPROVED150000VN-TEST1700000000${secret}`)
    .digest("hex");

  assert.equal(computeWompiEventChecksum(payload, secret), expected);
  assert.equal(verifyWompiEventChecksum(payload, expected, secret), true);
  assert.equal(verifyWompiEventChecksum(payload, expected.replace(/.$/, "0"), secret), false);
  assert.equal(verifyWompiEventChecksum(payload, "", secret), false);
  assert.equal(verifyWompiEventChecksum({ ...payload, signature: {} }, expected, secret), false);
});

test("checkout: solo se permiten URLs HTTPS del dominio Wompi", () => {
  assert.equal(isAllowedWompiCheckoutUrl("https://checkout.wompi.co/l/test_VPOS"), true);
  assert.equal(isAllowedWompiCheckoutUrl("https://evil.test/checkout"), false);
  assert.equal(isAllowedWompiCheckoutUrl("http://checkout.wompi.co/l/test"), false);
  assert.equal(isAllowedWompiCheckoutUrl("blob:https://checkout.wompi.co/test"), false);
  assert.equal(isAllowedWompiCheckoutUrl("https://checkout.wompi.co.evil.test/"), false);
  assert.equal(isAllowedWompiCheckoutUrl("https://user:pass@checkout.wompi.co/l/test"), false);
});

const config = gatewaySettings(sandboxEnv);
const checkoutInput = {
  reference: sampleTx.reference,
  amountInCents: sampleTx.amount_in_cents,
  currency: sampleTx.currency,
  redirectUrl: "https://via.example.test/payments?reference=" + sampleTx.reference,
  expirationTime: "2099-01-01T00:00:00.000Z",
};

test("configuración cerrada ante llaves incompletas, mezcladas o producción sin autorización", () => {
  assert.equal(gatewaySettings({}).ready, false);
  assert.equal(config.environment, "test");
  assert.equal(config.ready, true);
  for (const key of ["WOMPI_PUBLIC_KEY", "WOMPI_PRIVATE_KEY", "WOMPI_INTEGRITY_SECRET", "WOMPI_EVENTS_SECRET"]) {
    const cfg = gatewaySettings({ ...sandboxEnv, [key]: "" });
    assert.equal(cfg.ready, false);
    assert.equal(makeCheckout(checkoutInput, cfg).url, null);
  }
  assert.equal(gatewaySettings({ ...sandboxEnv, WOMPI_EVENTS_SECRET: "prod_events_" + "fixture" }).ready, false);
  const live = Object.fromEntries(Object.entries(sandboxEnv).map(([k, v]) => [k, v.replace("test_", "prod_")]));
  assert.equal(gatewaySettings({ ...live, PAYMENT_SANDBOX_MODE: "false" }).ready, false);
  assert.equal(gatewaySettings({ ...live, WOMPI_ENABLE_LIVE: "true" }).ready, false);
  assert.equal(gatewaySettings({ ...sandboxEnv, PAYMENT_SANDBOX_MODE: "false", WOMPI_ENABLE_LIVE: "true" }).ready, false);
  assert.equal(gatewaySettings({ ...live, PAYMENT_SANDBOX_MODE: "false", WOMPI_ENABLE_LIVE: "true" }).ready, true);
});

test("checkout firmado incluye hora exacta en UTC y nunca publica secretos", () => {
  const result = makeCheckout(checkoutInput, config);
  assert.equal(result.mode, "signed");
  assert.equal(result.sandbox, true);
  const url = new URL(result.url!);
  assert.equal(url.origin + url.pathname, "https://checkout.wompi.co/p/");
  const expected = crypto.createHash("sha256").update(
    sampleTx.reference + sampleTx.amount_in_cents + "COP" + checkoutInput.expirationTime + config.integritySecret
  ).digest("hex");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    "public-key": config.publicKey, currency: "COP", "amount-in-cents": String(sampleTx.amount_in_cents),
    reference: sampleTx.reference, "signature:integrity": expected, "expiration-time": checkoutInput.expirationTime,
    "redirect-url": checkoutInput.redirectUrl,
  });
  const saved = process.env;
  try {
    process.env = { ...saved, ...sandboxEnv };
    const safe = getPaymentConfig();
    assert.equal(safe.mode, "sandbox");
    for (const key of [config.privateKey, config.integritySecret, config.eventsSecret]) {
      assert.equal(JSON.stringify([result, safe]).includes(key), false);
    }
    process.env.WOMPI_PRIVATE_KEY = "";
    assert.equal(getPaymentConfig().mode, "unavailable");
    assert.deepEqual(getPaymentConfig().supports, ["cash"]);
  } finally {
    process.env = saved;
  }
  for (const invalid of [
    { currency: "USD" }, { amountInCents: 0 }, { amountInCents: 1.5 }, { amountInCents: Number.MAX_SAFE_INTEGER },
    { reference: "" }, { expirationTime: "ayer" }, { expirationTime: "2000-01-01T00:00:00.000Z" },
    { redirectUrl: "http://site.invalid/" }, { redirectUrl: "https://user:pass@site.invalid/" },
  ]) assert.equal(makeCheckout({ ...checkoutInput, ...invalid }, config).url, null);
});

test("consulta solo al origen de sandbox por ID con credencial del servidor, sin reenvíos", async () => {
  let calls = 0;
  const server: typeof fetch = async (target, init) => {
    calls++;
    assert.equal(String(target), "https://sandbox.wompi.co/v1/transactions/" + sampleTx.id);
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    assert.ok(init?.signal);
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + config.privateKey);
    return Response.json({ data: { ...sampleTx, customer_email: "fixture@example.test" } });
  };
  assert.deepEqual(await fetchCanonicalTransaction(sampleTx.id, config, server), sampleTx);
  await assert.rejects(fetchCanonicalTransaction("sin/id", config, server));
  await assert.rejects(fetchCanonicalTransaction(sampleTx.id, gatewaySettings({}), server));
  assert.equal(calls, 1);
  for (const invalid of [
    { id: "otra" }, { amount_in_cents: 1.2 }, { currency: "USD" }, { status: "UNKNOWN" }, { environment: "prod" },
  ]) {
    await assert.rejects(fetchCanonicalTransaction(sampleTx.id, config, async () => Response.json({ data: { ...sampleTx, ...invalid } })));
  }
  await assert.rejects(fetchCanonicalTransaction(sampleTx.id, config, async () => new Response(null, { status: 503 })));
});

test("evento validado por propiedades dinámicas y consulta independiente antes de conciliar", async () => {
  const event = signedEvent();
  let lookups = 0;
  let writes = 0;
  const deps = {
    config,
    lookup: async (id: string) => { lookups++; assert.equal(id, sampleTx.id); return sampleTx; },
    settle: async (tx: CanonicalTransaction, sandbox: boolean) => {
      writes++;
      assert.deepEqual(tx, sampleTx);
      assert.equal(sandbox, true);
      return { received: true as const };
    },
  };
  const checksum = event.signature.checksum;
  assert.equal((await handleWompiEvent(event, checksum, { ...deps, config: gatewaySettings({}) })).code, 503);
  for (const invalid of ["", "0".repeat(64), checksum.slice(1), undefined]) {
    assert.equal((await handleWompiEvent(event, invalid, deps)).code, 401);
  }
  assert.equal((await handleWompiEvent({ ...event, environment: "prod" }, checksum, deps)).code, 200);
  assert.equal((await handleWompiEvent({ ...event, event: "other.updated" }, checksum, deps)).code, 200);
  const unsignedId = signedEvent();
  unsignedId.signature.properties = ["transaction.status"];
  const partial = computeWompiEventChecksum(unsignedId, config.eventsSecret)!;
  unsignedId.signature.checksum = partial;
  assert.equal((await handleWompiEvent(unsignedId, partial, deps)).code, 400);
  assert.equal(lookups, 0);
  assert.equal(writes, 0);
  assert.equal((await handleWompiEvent(event, checksum.toUpperCase(), deps)).code, 200);
  assert.equal(lookups, 1);
  assert.equal(writes, 1);
});

test("un evento discordante, incompleto o no final no acredita una ruta", async () => {
  let writes = 0;
  const settle = async () => { writes++; return { received: true as const }; };
  const event = signedEvent();
  const checksum = event.signature.checksum;
  for (const patch of [
    { reference: "VN-OTRA" }, { amount_in_cents: 1 }, { currency: "USD" }, { status: "DECLINED" },
  ]) {
    const different = signedEvent(patch);
    await handleWompiEvent(different, different.signature.checksum, { config, lookup: async () => sampleTx, settle });
  }
  const pending = { ...sampleTx, status: "PENDING" as const };
  const delayed = await handleWompiEvent(event, checksum, { config, lookup: async () => pending, settle });
  assert.equal(delayed.code, 503);
  const same = signedEvent(pending);
  assert.equal((await handleWompiEvent(same, same.signature.checksum, { config, lookup: async () => pending, settle })).code, 200);
  const conflicting = { ...event, signature: { ...event.signature, checksum: "0".repeat(64) } };
  assert.equal((await handleWompiEvent(conflicting, checksum, { config, lookup: async () => sampleTx, settle })).code, 401);
  assert.equal(writes, 0);
});

test("firma rechaza marcas temporales y propiedades no válidas", () => {
  const event = signedEvent();
  for (const properties of [[], ["transaction.missing"], ["transaction"], ["transaction..id"], ["transaction.toString"], Array(33).fill("transaction.id")]) {
    assert.equal(computeWompiEventChecksum({ ...event, signature: { properties } }, config.eventsSecret), null);
  }
  assert.equal(computeWompiEventChecksum({ ...event, timestamp: 0 }, config.eventsSecret), null);
  assert.equal(computeWompiEventChecksum({ ...event, timestamp: 1.1 }, config.eventsSecret), null);
});
