/**
 * Node 22 y @electric-sql/pglite@0.6.4 en un prefijo temporal.
 * PGLITE_PATH=<prefijo>/node_modules/@electric-sql/pglite node --import tsx --test tests/wompi-postgres.integration.mts
 * PGlite serializa consultas en una conexión. No mide contención entre procesos.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import { sandboxEnv, sampleTx, signedEvent } from "./wompi-fixture.js";

const { PGlite } = createRequire(import.meta.url)(process.env.PGLITE_PATH || "@electric-sql/pglite");
const db = await PGlite.create();
const originalEnv = process.env;
const originalFetch = globalThis.fetch;
const originalNeonFetch = neonConfig.fetchFunction;
process.env = {
  NODE_ENV: "test", NODE_TEST_CONTEXT: originalEnv.NODE_TEST_CONTEXT, ...sandboxEnv,
  DATABASE_URL: "postgresql://fixture@local.invalid/fixture",
  PUBLIC_URL: "https://via.example.test",
};

// Adaptar el transporte de Neon, sin reemplazar el esquema, SQL ni parámetros de la aplicación.
neonConfig.fetchFunction = async (_url: string, init: RequestInit) => {
  const { query, params } = JSON.parse(String(init.body));
  try {
    // Los timestamp sin zona ya están en UTC. Neon envía el texto crudo.
    const raw = await db.query(query, params, { rowMode: "array", parsers: { 1114: (value: string) => value } });
    const rows = raw.rows.map((row: unknown[]) => row.map((value) => {
      if (value === null) return null;
      if (value instanceof Date) return value.toISOString().replace(/Z$/, "");
      if (typeof value === "object") return JSON.stringify(value);
      return String(value);
    }));
    return Response.json({ ...raw, rows });
  } catch (error: any) {
    return Response.json({ code: error.code, message: error.message }, { status: 400 });
  }
};
let providerCalls = 0;
let providerReply: Record<string, unknown> | null = null;
globalThis.fetch = async (url, init) => {
  providerCalls++;
  assert.ok(String(url).startsWith("https://sandbox.wompi.co/v1/transactions/"));
  assert.equal(init?.method, "GET");
  assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + sandboxEnv.WOMPI_PRIVATE_KEY);
  return providerReply ? Response.json({ data: providerReply }) : new Response(null, { status: 503 });
};

const {
  ensurePaymentSchema, createPaymentIntent, getPaymentIntent, listPaymentIntents,
  handleWompiEvent, reconcilePaymentReturn, settleIntent,
} = await import("../server/payments.js");
const owner = { id: "user-1", username: "fixture1" };
const stranger = { id: "user-2", username: "fixture2" };
const create = (tripId: string, key = tripId, method: "wompi" | "cash" = "wompi") =>
  createPaymentIntent({ username: owner.username, userId: owner.id, method, tripId, idempotencyKey: key });
async function snapshot(id: string) {
  const result = await db.query(
    "SELECT p.status, t.payment_status, p.paid_at, t.paid_at AS trip_paid_at, p.metadata->>'wompiTransactionId' AS tx, " +
    "t.payment_intent_id AS current_id FROM payment_intents p JOIN trips t ON t.id=p.trip_id WHERE p.id=$1",
    [id],
  );
  return result.rows[0];
}
async function webhook(tx: Record<string, unknown>) {
  providerReply = tx;
  const event = signedEvent(tx);
  return handleWompiEvent(event, event.signature.checksum);
}

before(async () => {
  await db.exec(
    "CREATE TABLE users (id varchar PRIMARY KEY, username text NOT NULL UNIQUE);" +
    "INSERT INTO users VALUES ('user-1','fixture1'), ('user-2','fixture2');" +
    "CREATE TYPE service_category AS ENUM ('fixture');" +
    "CREATE TABLE services (id varchar PRIMARY KEY, category service_category, name text, description text, " +
    "image_url text, price numeric, currency text, rating numeric, location_lat text, location_lng text, " +
    "provider_username text, duration text, schedule text, price_type text, created_at timestamp);"
  );
  await ensurePaymentSchema();
  await db.exec(
    "INSERT INTO trips (id,user_id,username,destination_city,status,total_estimate) " +
    "SELECT 'trip-000' || i, 'user-1', 'fixture1', 'Fixture', 'routed', 12345 FROM generate_series(1,20) i;"
  );
});

after(async () => {
  globalThis.fetch = originalFetch;
  neonConfig.fetchFunction = originalNeonFetch;
  process.env = originalEnv;
  await db.close();
});

test("creación concurrente, reintentos y comprobación de propietario", async () => {
  const intents = await Promise.all([create("trip-0001"), create("trip-0001"), create("trip-0001", "otra")]);
  assert.equal(new Set(intents.map(i => i.id)).size, 1);
  const [intent] = intents;
  assert.equal(intent.amountInCents, 1234500);
  assert.equal(intent.sandbox, true);
  assert.equal(new URL(intent.checkoutUrl!).searchParams.get("expiration-time"), intent.expiresAt);
  assert.equal(new URL(intent.checkoutUrl!).searchParams.get("reference"), intent.reference);
  assert.equal((await snapshot(intent.id)).current_id, intent.id);
  assert.equal((await listPaymentIntents(owner, { tripId: "trip-0001" })).length, 1);
  await assert.rejects(create("trip-0002", "trip-0001"), { status: 409 });
  await assert.rejects(create("trip-0001", "trip-0001", "cash"), { status: 409 });
  await assert.rejects(getPaymentIntent(intent.id, stranger), { status: 404 });
  assert.deepEqual(await listPaymentIntents(stranger), []);
  assert.equal((await getPaymentIntent(intent.id, stranger, true)).checkoutUrl, null);
  await assert.rejects(reconcilePaymentReturn(stranger, intent.reference, "fixture-1"), { status: 404 });
  assert.equal(providerCalls, 0);
  assert.equal((await db.query("SELECT count(*)::int n FROM payment_intents")).rows[0].n, 1);
});

test("evento y retorno concurrentes producen un solo recibo sandbox, sin fecha de pago real", async () => {
  const intent = await create("trip-0002");
  const tx = { ...sampleTx, reference: intent.reference, id: "tx-2" };
  const [event, result] = await Promise.all([webhook(tx), reconcilePaymentReturn(owner, tx.reference, tx.id)]);
  assert.equal(event.code, 200);
  assert.equal(result.status, "sandbox_paid");
  assert.equal(result.checkoutUrl, null);
  assert.deepEqual(await snapshot(intent.id), {
    status: "sandbox_paid", payment_status: "sandbox_paid", paid_at: null, trip_paid_at: null, tx: tx.id, current_id: intent.id,
  });
  assert.deepEqual((await webhook(tx)).body, { received: true, ignored: "duplicate_or_unmatched" });
  assert.equal((await create("trip-0002")).id, intent.id);
  await assert.rejects(create("trip-0002", "otro"), { status: 409 });
  await webhook({ ...tx, status: "DECLINED" });
  assert.equal((await snapshot(intent.id)).status, "sandbox_paid");
  await webhook({ ...tx, status: "VOIDED" });
  assert.equal((await snapshot(intent.id)).payment_status, "requires_review");
  await webhook(tx);
  assert.equal((await snapshot(intent.id)).status, "requires_review");
});

test("sin coincidencia exacta de transacción, importe, referencia, moneda y ambiente no hay abono", async () => {
  const intent = await create("trip-0003");
  const tx = { ...sampleTx, reference: intent.reference, id: "tx-3" };
  await webhook({ ...tx, amount_in_cents: 5000 });
  await webhook({ ...tx, reference: "VN-DESCONOCIDA" });
  await webhook({ ...tx, currency: "USD" });
  await settleIntent(tx, false);
  await webhook({ ...tx, status: "PENDING" });
  providerReply = null;
  await assert.rejects(reconcilePaymentReturn(owner, tx.reference, tx.id), { status: 503 });
  providerReply = { ...tx, reference: "VN-DISTINTA" };
  await assert.rejects(reconcilePaymentReturn(owner, tx.reference, tx.id), { status: 409 });
  providerReply = { ...tx, id: "tx-diferente" };
  await assert.rejects(reconcilePaymentReturn(owner, tx.reference, tx.id), { status: 503 });
  assert.equal((await snapshot(intent.id)).payment_status, "pending");
  assert.equal((await snapshot(intent.id)).tx, null);
  await webhook({ ...tx, status: "DECLINED" });
  assert.equal((await snapshot(intent.id)).payment_status, "failed");
  assert.equal((await getPaymentIntent(intent.id, owner)).checkoutUrl, null);
  assert.notEqual((await create("trip-0003", "nueva-3")).id, intent.id);
});

test("un abono tras la sustitución suspende el checkout sin acreditar el recibo nuevo", async () => {
  const stale = await create("trip-0004");
  await db.query("UPDATE payment_intents SET expires_at=now()-interval '1 minute' WHERE id=$1", [stale.id]);
  assert.equal((await create("trip-0004")).status, "expired");
  assert.equal((await getPaymentIntent(stale.id, owner)).checkoutUrl, null);
  const active = await create("trip-0004", "nueva-4");
  assert.notEqual(active.id, stale.id);
  const notification = { ...sampleTx, reference: stale.reference, id: "tx-4" };
  await webhook(notification);
  assert.equal((await snapshot(stale.id)).status, "requires_review");
  assert.equal((await snapshot(active.id)).payment_status, "requires_review");
  assert.equal((await snapshot(active.id)).current_id, active.id);
  assert.equal((await getPaymentIntent(active.id, owner)).checkoutUrl, null);
  assert.equal((await getPaymentIntent(active.id, owner)).status, "requires_review");
  await assert.rejects(create("trip-0004", "nueva-4"), { status: 409 });
  await assert.rejects(create("trip-0004", "tercera-4"), { status: 409 });
  const reused = await webhook({ ...notification, reference: active.reference });
  assert.deepEqual(reused.body, { received: true, ignored: "duplicate_transaction" });
  assert.equal((await snapshot(active.id)).status, "pending");
  // El enlace ya abierto en el navegador externo puede terminar igualmente.
  await webhook({ ...notification, reference: active.reference, id: "tx-4b" });
  assert.equal((await snapshot(active.id)).status, "requires_review");
  assert.equal((await snapshot(active.id)).payment_status, "requires_review");
  assert.equal((await snapshot(active.id)).tx, "tx-4b");
});

test("la revisión de un recibo sustituido no congela intenciones de otro ambiente", async () => {
  const stale = await create("trip-00017");
  await db.query("UPDATE payment_intents SET expires_at = now()-interval '1 minute' WHERE id=$1", [stale.id]);
  const active = await create("trip-00017", "nueva-17");
  // Se cambia exclusivamente el indicador del fixture local, sin configurar otra pasarela.
  await db.query("UPDATE payment_intents SET sandbox=false WHERE id=$1", [active.id]);
  await webhook({ ...sampleTx, reference: stale.reference, id: "tx-17" });
  assert.equal((await snapshot(stale.id)).status, "requires_review");
  assert.equal((await snapshot(active.id)).payment_status, "pending");
});

test("una ruta modificada o credenciales rotadas invalidan un enlace anterior", async () => {
  const intent = await create("trip-0005");
  process.env.WOMPI_INTEGRITY_SECRET = sandboxEnv.WOMPI_INTEGRITY_SECRET + "-cambio";
  try {
    assert.equal((await getPaymentIntent(intent.id, owner)).checkoutUrl, null);
    await assert.rejects(create("trip-0005"), { status: 409 });
  } finally {
    process.env.WOMPI_INTEGRITY_SECRET = sandboxEnv.WOMPI_INTEGRITY_SECRET;
  }
  await db.query("UPDATE trips SET total_estimate=99 WHERE id=$1", [intent.tripId]);
  assert.equal((await getPaymentIntent(intent.id, owner)).checkoutUrl, null);
  await assert.rejects(create("trip-0005"), { status: 409 });
  await webhook({ ...sampleTx, reference: intent.reference, id: "tx-5" });
  assert.equal((await snapshot(intent.id)).status, "requires_review");
  assert.equal((await snapshot(intent.id)).payment_status, "requires_review");
  await assert.rejects(create("trip-0005", "nueva-5"), { status: 409 });
});

test("un error al actualizar el viaje revierte el recibo y permite reintentar", async () => {
  const intent = await create("trip-0006");
  const tx = { ...sampleTx, reference: intent.reference, id: "tx-6" };
  await db.exec("ALTER TABLE trips ADD CONSTRAINT fixture_rollback CHECK (id <> 'trip-0006' OR payment_status <> 'sandbox_paid')");
  await assert.rejects(webhook(tx));
  const row = await snapshot(intent.id);
  assert.equal(row.status, "pending");
  assert.equal(row.payment_status, "pending");
  assert.equal(row.tx, null);
  await db.exec("ALTER TABLE trips DROP CONSTRAINT fixture_rollback");
  await webhook(tx);
  assert.equal((await snapshot(intent.id)).payment_status, "sandbox_paid");
});

test("el efectivo queda fuera de Wompi y la configuración incompleta no crea pagos electrónicos", async () => {
  process.env.WOMPI_PRIVATE_KEY = "";
  try {
    await assert.rejects(create("trip-0007"), { status: 503 });
  } finally {
    process.env.WOMPI_PRIVATE_KEY = sandboxEnv.WOMPI_PRIVATE_KEY;
  }
  const cash = await create("trip-0007", "efectivo", "cash");
  assert.equal(cash.checkoutUrl, null);
  await webhook({ ...sampleTx, reference: cash.reference, id: "tx-7" });
  assert.equal((await snapshot(cash.id)).status, "pending");
});

test("la hora de inicio diferencia notificaciones demoradas de aprobaciones fuera de plazo", async () => {
  for (const i of [8, 9]) {
    const intent = await create("trip-000" + i);
    await db.query("UPDATE payment_intents SET expires_at=now()-interval '1 minute' WHERE id=$1", [intent.id]);
    await webhook({
      ...sampleTx, reference: intent.reference, id: "tx-" + i,
      created_at: new Date(Date.now() - (i === 8 ? 120000 : 0)).toISOString(),
    });
    assert.equal((await snapshot(intent.id)).payment_status, i === 8 ? "sandbox_paid" : "requires_review");
  }
});

test("regla contable de pago definitivo en una fila sintética sin contactar ningún proveedor", async () => {
  const intent = await create("trip-00010");
  const tx = { ...sampleTx, reference: intent.reference, id: "tx-10" };
  const calls = providerCalls;
  await db.query("UPDATE payment_intents SET sandbox=false, checkout_url=NULL WHERE id=$1", [intent.id]);
  await settleIntent(tx, true);
  assert.equal((await snapshot(intent.id)).payment_status, "pending");
  await settleIntent(tx, false);
  const result = await snapshot(intent.id);
  assert.equal(result.status, "paid");
  assert.equal(result.payment_status, "paid");
  assert.ok(result.paid_at);
  assert.deepEqual(result.trip_paid_at, result.paid_at);
  await settleIntent(tx, false);
  assert.deepEqual(await snapshot(intent.id), result);
  await settleIntent({ ...tx, status: "VOIDED" }, false);
  assert.equal((await snapshot(intent.id)).payment_status, "requires_review");
  assert.equal(providerCalls, calls);
});
