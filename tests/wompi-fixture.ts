import { createHash } from "node:crypto";

// Valores sintéticos reconocibles. Ninguna prueba necesita credenciales externas.
export const sandboxEnv = {
  PAYMENT_SANDBOX_MODE: "true",
  WOMPI_ENABLE_LIVE: "false",
  WOMPI_PUBLIC_KEY: "pub_test_" + "fixture",
  WOMPI_PRIVATE_KEY: "prv_test_" + "fixture",
  WOMPI_EVENTS_SECRET: "test_events_" + "fixture",
  WOMPI_INTEGRITY_SECRET: "test_integrity_" + "fixture",
};

export const sampleTx = {
  id: "tx-fixture-1",
  status: "APPROVED" as const,
  currency: "COP" as const,
  amount_in_cents: 1234500,
  reference: "VN-FIXTURE",
};

export function signedEvent(patch: Record<string, unknown> = {}) {
  const transaction = { ...sampleTx, ...patch };
  const timestamp = 1700000000;
  // Orden deliberadamente distinto de los ejemplos de la pasarela.
  const properties = ["transaction.amount_in_cents", "transaction.status", "transaction.id"];
  const checksum = createHash("sha256")
    .update([transaction.amount_in_cents, transaction.status, transaction.id, timestamp, sandboxEnv.WOMPI_EVENTS_SECRET].join(""))
    .digest("hex");
  return {
    event: "transaction.updated",
    environment: "test",
    data: { transaction },
    signature: { properties, checksum },
    timestamp,
  };
}
