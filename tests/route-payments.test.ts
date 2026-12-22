import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutFor, paymentConfig, paymentReturn } from "../client/src/lib/route-payments";

const sandbox = paymentConfig({ provider: "wompi", mode: "sandbox", sandbox: true, hostedCheckout: true });
const expiresAt = "2030-05-04T15:20:11.000Z";
const now = Date.parse(expiresAt) - 1000;
const link = new URL("https://checkout.wompi.co/p/");
link.search = new URLSearchParams({
  "public-key": ["pub", "test", "fixture"].join("_"),
  "amount-in-cents": "12300", currency: "COP", reference: "VN-CASE",
  "expiration-time": expiresAt, "signature:integrity": "a".repeat(64),
}).toString();
const intent = {
  id: "sample", tripId: "trip", amount: 123, amountInCents: 12300, currency: "COP",
  provider: "wompi", reference: "VN-CASE", status: "pending", method: "wompi",
  checkoutUrl: link.href, sandbox: true, expiresAt, instructions: null, createdAt: null,
};

test("el navegador exige proveedor, modo y disponibilidad coherentes", () => {
  assert.equal(sandbox?.mode, "sandbox");
  assert.equal(paymentConfig({ ...sandbox, mode: "live" }), null);
  assert.equal(paymentConfig({ ...sandbox, mode: "sandbox_link" }), null);
  assert.equal(paymentConfig({ ...sandbox, hostedCheckout: false }), null);
  assert.equal(paymentConfig({ ...sandbox, provider: "desconocido" }), null);
  assert.equal(paymentConfig({ ...sandbox, mode: "unavailable", hostedCheckout: false })?.mode, "unavailable");
});

test("solo ofrece el checkout hospedado de una intención vigente del mismo ambiente", () => {
  assert.equal(checkoutFor(intent, sandbox, now), link.href);
  assert.equal(checkoutFor(intent, null, now), null);
  assert.equal(checkoutFor(intent, sandbox, now + 1000), null);
  for (const change of [
    { provider: "cash" }, { status: "requires_review" }, { status: "paid" }, { sandbox: false },
    { amountInCents: 12000 }, { currency: "USD" }, { reference: "VN-OTHER" },
    { checkoutUrl: "https://checkout.wompi.co/l/fixture" }, { checkoutUrl: "fuera de servicio" },
    { checkoutUrl: link.href.replace("checkout.wompi.co", "example.test") },
    { checkoutUrl: link.href + "&reference=VN-OTHER" }, { checkoutUrl: link.href.replace("a".repeat(64), "") },
  ]) assert.equal(checkoutFor({ ...intent, ...change }, sandbox, now), null);
});

test("el retorno pasa solo los identificadores al servidor y rechaza parámetros ambiguos", () => {
  const read = (query: string) => paymentReturn(new URLSearchParams(query));
  assert.deepEqual(read("reference=VN-CASE&id=501-01&status=APPROVED&amount=1"), {
    reference: "VN-CASE", transactionId: "501-01",
  });
  for (const query of ["status=APPROVED", "reference=VN-CASE", "id=a&reference=otro", "id=a&id=b&reference=VN-A", "id=a%2Fb&reference=VN-A"])
    assert.equal(read(query), null);
});
