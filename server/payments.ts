import crypto from "node:crypto";
import { sql as drizzleSql } from "drizzle-orm";
import {
  fetchCanonicalTransaction,
  gatewaySettings,
  makeCheckout,
  maxPaymentCents,
  providerTransaction,
  transactionIdPattern,
  verifyWompiEventChecksum,
  type CanonicalTransaction,
} from "./wompi-policy.js";
import { getAppBaseUrl } from "./config.js";
import { logSecurityEvent } from "./observability.js";
import { isPaymentMethodType, PAYMENT_METHOD_TYPES, type PaymentMethodType } from "./security.js";
import { getDb } from "./storage.js";
import { databaseTimestampToIso } from "./time.js";
import { ensureTripSchema, getTripById, type TripPlan } from "./trips.js";

/**
 * Pagos de rutas con pasarela hospedada.
 *
 * Principios de privacidad:
 * - VIANova nunca recibe ni guarda números de tarjeta, CVV, claves bancarias,
 *   números de cuenta ni el contenido de un QR. Solo crea una intención de pago
 *   y redirige al checkout de Wompi.
 * - El monto y la referencia se calculan en el servidor a partir del viaje.
 * - La consulta autenticada al proveedor verifica el resultado; el retorno no aprueba pagos.
 * - Sandbox nunca acredita dinero real ni acepta confirmaciones manuales.
 */

export type PaymentIntentStatus =
  | "pending"
  | "checkout_opened"
  | "sandbox_paid"
  | "paid"
  | "failed"
  | "expired"
  | "cancelled"
  | "requires_review";

export type PaymentIntentDto = {
  id: string;
  reference: string;
  amount: number;
  amountInCents: number;
  currency: string;
  status: PaymentIntentStatus;
  method: PaymentMethodType;
  provider: "wompi" | "cash";
  description: string;
  checkoutUrl: string | null;
  sandbox: boolean;
  instructions: string | null;
  tripId: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  createdAt: string | null;
};

export type CreatePaymentIntentInput = {
  userId: string;
  username: string;
  tripId: string;
  method: PaymentMethodType;
  idempotencyKey?: string | null;
};

let schemaPromise: Promise<void> | null = null;

function rowsOf(result: any): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.rows)) return result.rows;
  return [];
}

type PaymentOwner = { id: string; username: string };

export { computeWompiEventChecksum, verifyWompiEventChecksum } from "./wompi-policy.js";
export const buildWompiCheckoutUrl = makeCheckout;

export function isPaymentSandbox(): boolean {
  return gatewaySettings().environment === "test";
}

export function isAllowedWompiCheckoutUrl(value: unknown): boolean {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && url.origin === "https://checkout.wompi.co" &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function returnUrl(reference: string) {
  return `${getAppBaseUrl()}/payments?reference=${encodeURIComponent(reference)}`;
}

// Recalcular también la firma evita reutilizar enlaces antiguos tras rotar secretos,
// cambiar de ambiente o modificar el monto o la referencia de una intención.
function currentCheckout(row: any): string | null {
  if (!row.can_checkout || row.provider !== "wompi" || row.sandbox !== isPaymentSandbox() ||
      !isAllowedWompiCheckoutUrl(row.checkout_url)) return null;
  const expected = buildWompiCheckoutUrl({
    reference: row.reference,
    amountInCents: Number(row.amount_cents),
    currency: row.currency,
    expirationTime: databaseTimestampToIso(row.expires_at) ?? "",
    redirectUrl: returnUrl(row.reference),
  });
  return row.checkout_url === expected.url ? expected.url : null;
}

export function getPaymentConfig() {
  const cfg = gatewaySettings();
  const sandbox = cfg.environment === "test";
  return {
    provider: "wompi" as const,
    mode: !cfg.ready ? "unavailable" : sandbox ? "sandbox" : "live",
    hostedCheckout: cfg.ready,
    sandbox,
    supports: cfg.ready ? [...PAYMENT_METHOD_TYPES] : ["cash"],
    note: !cfg.ready
      ? "Pasarela no configurada. No se puede realizar un cobro."
      : "Los datos bancarios se ingresan únicamente en Wompi.",
  };
}

export function ensurePaymentSchema(): Promise<void> {
  if (schemaPromise) return schemaPromise;
  schemaPromise = (async () => {
    await ensureTripSchema();
    const db = getDb();

    // Tipos nuevos para métodos locales y de pasarela. `ADD VALUE` es
    // idempotente y no afecta filas existentes.
    await db.execute(drizzleSql`
      DO $$ BEGIN
        CREATE TYPE payment_method_type AS ENUM (
          'cash', 'nequi', 'daviplata', 'card', 'pse', 'qr', 'breb', 'wompi'
        );
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    for (const value of ["pse", "qr", "breb", "wompi"]) {
      await db.execute(
        drizzleSql.raw(`ALTER TYPE payment_method_type ADD VALUE IF NOT EXISTS '${value}'`),
      );
    }

    await db.execute(drizzleSql`
      CREATE TABLE IF NOT EXISTS payment_intents (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username text NOT NULL,
        trip_id varchar REFERENCES trips(id) ON DELETE SET NULL,
        reference text NOT NULL,
        provider text NOT NULL DEFAULT 'wompi',
        method text NOT NULL,
        amount_cents integer NOT NULL,
        currency text NOT NULL DEFAULT 'COP',
        status text NOT NULL DEFAULT 'pending',
        description text,
        checkout_url text,
        sandbox boolean NOT NULL DEFAULT false,
        instructions text,
        idempotency_key text,
        metadata jsonb,
        expires_at timestamp,
        paid_at timestamp,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )
    `);
    await db.execute(drizzleSql`
      CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_reference_idx
      ON payment_intents (reference)
    `);
    await db.execute(drizzleSql`
      CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_wompi_transaction_idx
      ON payment_intents (sandbox, (metadata->>'wompiTransactionId'))
      WHERE provider = 'wompi' AND metadata->>'wompiTransactionId' IS NOT NULL
    `);
    await db.execute(drizzleSql`
      CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_idempotency_idx
      ON payment_intents (username, idempotency_key)
      WHERE idempotency_key IS NOT NULL
    `);
    await db.execute(drizzleSql`
      CREATE INDEX IF NOT EXISTS payment_intents_username_created_idx
      ON payment_intents (username, created_at DESC)
    `);
    await db.execute(drizzleSql`
      CREATE INDEX IF NOT EXISTS payment_intents_trip_idx
      ON payment_intents (trip_id, created_at DESC)
    `);
  })().catch((error) => {
    schemaPromise = null;
    throw error;
  });
  return schemaPromise;
}

// El historial conserva el recibo, pero solo la intención vigente del viaje
// puede abrir el checkout. En lectura no se modifican pagos de otros usuarios.
const selectIntent = drizzleSql`
  SELECT p.*, EXISTS (
    SELECT 1 FROM trips t
    WHERE t.id = p.trip_id AND t.user_id = p.user_id AND t.username = p.username
      AND t.payment_intent_id = p.id AND t.status = 'routed' AND t.payment_status = 'pending'
      AND t.total_estimate * 100 = p.amount_cents AND t.currency = p.currency
  ) AS can_checkout, EXISTS (
    SELECT 1 FROM trips t
    WHERE t.id = p.trip_id AND t.user_id = p.user_id AND t.username = p.username
      AND t.payment_intent_id = p.id AND t.payment_status = 'requires_review'
  ) AS on_hold
  FROM payment_intents p
`;

function mapIntent(row: any): PaymentIntentDto {
  const amountInCents = Number(row.amount_cents) || 0;
  const expiresAt = databaseTimestampToIso(row.expires_at);
  const open = ["pending", "checkout_opened"].includes(row.status);
  const expired = open && expiresAt !== null && Date.parse(expiresAt) <= Date.now();
  return {
    id: String(row.id),
    reference: String(row.reference || ""),
    amount: amountInCents / 100,
    amountInCents,
    currency: String(row.currency || "COP"),
    status: row.on_hold && open ? "requires_review" : expired ? "expired" : row.status,
    method: row.method,
    provider: row.provider === "cash" ? "cash" : "wompi",
    description: String(row.description || ""),
    checkoutUrl: open && !expired ? currentCheckout(row) : null,
    sandbox: Boolean(row.sandbox),
    instructions: row.instructions ? String(row.instructions) : null,
    tripId: row.trip_id ? String(row.trip_id) : null,
    expiresAt,
    paidAt: databaseTimestampToIso(row.paid_at),
    createdAt: databaseTimestampToIso(row.created_at),
  };
}

function tripDescription(trip: TripPlan): string {
  const days = `${trip.days} ${trip.days === 1 ? "día" : "días"}`;
  return `Ruta ${trip.destinationCity} · ${days} · ${trip.stops.length} paradas`;
}

function paymentInstructions(method: PaymentMethodType): string | null {
  if (method === "cash") {
    return "Paga en efectivo al proveedor al iniciar el servicio. VIANova no procesa dinero en efectivo.";
  }
  return "Elige uno de los métodos disponibles en Wompi. No compartas datos bancarios por chat.";
}

function conflict(message: string) {
  return Object.assign(new Error(message), { status: 409 });
}

function uniqueViolation(error: any) {
  return error?.code === "23505" || error?.cause?.code === "23505";
}

export async function createPaymentIntent(input: CreatePaymentIntentInput): Promise<PaymentIntentDto> {
  const idempotencyKey = input.idempotencyKey ?? null;
  if (!isPaymentMethodType(input.method) || (idempotencyKey !== null && !/^[a-zA-Z0-9._-]{1,100}$/.test(idempotencyKey))) {
    throw Object.assign(new Error("Método o clave de pago inválidos"), { status: 400 });
  }

  await ensurePaymentSchema();
  const db = getDb();
  const sandbox = isPaymentSandbox();

  // Una clave repetida recupera el recibo original, incluso si la respuesta inicial
  // se perdió y el webhook llegó antes del reintento. Priorizarla sobre otro pago abierto.
  async function reusableIntent(): Promise<PaymentIntentDto | null> {
    const prior = rowsOf(await db.execute(drizzleSql`
      ${selectIntent}
      WHERE p.username = ${input.username} AND p.user_id = ${input.userId}
        AND (p.idempotency_key = ${idempotencyKey} OR (
          p.trip_id = ${input.tripId} AND p.status IN ('pending', 'checkout_opened')
          AND (p.expires_at IS NULL OR p.expires_at > now() AT TIME ZONE 'UTC')
        ))
      ORDER BY CASE WHEN p.idempotency_key = ${idempotencyKey} THEN 0 ELSE 1 END, p.created_at DESC
      LIMIT 1
    `))[0];
    if (!prior) return null;
    if (prior.trip_id !== input.tripId || prior.method !== input.method || prior.sandbox !== sandbox) {
      throw conflict("La clave o el pago pendiente corresponden a otra solicitud");
    }
    if (prior.on_hold && ["pending", "checkout_opened"].includes(prior.status)) {
      throw conflict("Hay una conciliación pendiente de revisión para esta ruta.");
    }
    const dto = mapIntent(prior);
    if (["pending", "checkout_opened"].includes(dto.status) &&
        (!prior.can_checkout || (dto.provider !== "cash" && !dto.checkoutUrl))) {
      throw conflict("La ruta o la configuración cambió. Espera a que expire el pago anterior.");
    }
    return dto;
  }

  const prior = await reusableIntent();
  if (prior) return prior;
  const trip = await getTripById(input.tripId, input.username);
  if (trip.status !== "routed") throw conflict("Primero revisa y establece la ruta antes de pagar");
  if (trip.paymentStatus === "paid" || trip.paymentStatus === "requires_review" ||
      (trip.paymentStatus === "sandbox_paid" && sandbox)) {
    throw conflict("Esta ruta ya tiene un pago registrado");
  }
  const amountInCents = Math.round(Number(trip.totalEstimate) * 100);
  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0 || amountInCents > maxPaymentCents || trip.currency !== "COP") {
    throw Object.assign(new Error("La ruta no tiene un monto válido para pagar"), { status: 400 });
  }

  const reference = `VN-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().toUpperCase()}`;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const provider = input.method === "cash" ? "cash" : "wompi";
  const checkout = provider === "cash"
    ? { url: null, mode: "unavailable" as const, sandbox }
    : buildWompiCheckoutUrl({
        reference,
        amountInCents,
        currency: trip.currency,
        redirectUrl: returnUrl(reference),
        expirationTime: expiresAt.toISOString(),
      });

  if (provider === "wompi" && !checkout.url) {
    throw Object.assign(
      new Error("La pasarela de pagos no está configurada. Contacta al administrador."),
      { status: 503 },
    );
  }

  const status: PaymentIntentStatus = "pending";
  const instructions = paymentInstructions(input.method);
  const metadata = {
    tripId: trip.id,
    destinationCity: trip.destinationCity,
    days: trip.days,
    travelers: trip.travelers,
    stops: trip.stops.length,
  };

  const intentId = crypto.randomUUID();
  // El bloqueo de la fila del viaje y el INSERT forman una única sentencia.
  // Si dos clientes compiten, solo el primero puede reclamar la intención vigente.
  let inserted;
  try {
    inserted = rowsOf(await db.execute(drizzleSql`
      WITH claimed AS (
        UPDATE trips SET payment_status = 'pending', payment_intent_id = ${intentId},
          paid_at = NULL, updated_at = now()
        WHERE id = ${trip.id} AND username = ${input.username} AND user_id = ${input.userId}
          AND status = 'routed' AND payment_intent_id IS NOT DISTINCT FROM ${trip.paymentIntentId}
          AND payment_status NOT IN ('paid', 'requires_review')
          AND (payment_status <> 'sandbox_paid' OR NOT ${sandbox}::boolean)
          AND total_estimate * 100 = ${amountInCents} AND currency = 'COP'
          AND NOT EXISTS (
            SELECT 1 FROM payment_intents prev WHERE prev.id = trips.payment_intent_id
              AND prev.status IN ('pending', 'checkout_opened')
              AND (prev.expires_at IS NULL OR prev.expires_at > now() AT TIME ZONE 'UTC')
          )
        RETURNING id
      )
      INSERT INTO payment_intents (
        id, user_id, username, trip_id, reference, provider, method, amount_cents,
        currency, status, description, checkout_url, sandbox, instructions,
        idempotency_key, metadata, expires_at
      )
      SELECT ${intentId}, ${input.userId}, ${input.username}, ${trip.id}, ${reference}, ${provider},
        ${input.method}, ${amountInCents}, ${trip.currency}, ${status},
        ${tripDescription(trip)}, ${checkout.url}, ${checkout.sandbox},
        ${instructions}, ${idempotencyKey},
        CAST(${JSON.stringify(metadata)} AS jsonb), ${expiresAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      FROM claimed
      RETURNING *, true AS can_checkout
    `))[0];
  } catch (error) {
    if (!uniqueViolation(error)) throw error;
    // Una colisión de clave revierte también el UPDATE, y se verifica el ganador.
  }
  if (!inserted) {
    const winner = await reusableIntent();
    if (winner) return winner;
    throw conflict("La ruta cambió. Actualiza para recuperar el pago vigente.");
  }

  logSecurityEvent("payment.intent_created", { sandbox: checkout.sandbox });

  return mapIntent(inserted);
}

export async function getPaymentIntent(id: string, user: PaymentOwner, isAdmin = false): Promise<PaymentIntentDto> {
  await ensurePaymentSchema();
  const intent = rowsOf(await getDb().execute(drizzleSql`
    ${selectIntent}
    WHERE p.id = ${id} AND (${isAdmin}::boolean OR (p.username = ${user.username} AND p.user_id = ${user.id}))
    LIMIT 1
  `))[0];
  if (!intent) throw Object.assign(new Error("Pago no encontrado"), { status: 404 });
  if (intent.user_id !== user.id) intent.can_checkout = false;
  return mapIntent(intent);
}

export async function listPaymentIntents(
  user: PaymentOwner,
  options: { tripId?: string | null; limit?: number } = {},
): Promise<PaymentIntentDto[]> {
  await ensurePaymentSchema();
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 20), 1), 50);
  const filter = options.tripId ? drizzleSql`AND p.trip_id = ${options.tripId}` : drizzleSql``;
  const rows = rowsOf(await getDb().execute(drizzleSql`
    ${selectIntent}
    WHERE p.username = ${user.username} AND p.user_id = ${user.id} ${filter}
    ORDER BY p.created_at DESC
    LIMIT ${limit}
  `));
  return rows.map(mapIntent);
}

export type EventResult = { received: true; ignored?: string };
type WompiSettle = (tx: CanonicalTransaction, sandbox: boolean) => Promise<EventResult>;

export async function settleIntent(tx: CanonicalTransaction, sandbox: boolean): Promise<EventResult> {
  if (tx.status === "PENDING") return { received: true, ignored: "status_not_final" };
  if (tx.environment && tx.environment !== (sandbox ? "test" : "prod")) {
    return { received: true, ignored: "event_or_environment" };
  }
  await ensurePaymentSchema();
  const paid = tx.status === "APPROVED";
  const target = paid ? (sandbox ? "sandbox_paid" : "paid") : "failed";
  const voided = tx.status === "VOIDED";
  // En Neon HTTP una única sentencia conserva atomicidad. Una aprobación tardía
  // exige que se iniciara a tiempo y que el mismo viaje siga siendo pagable.
  let result;
  try {
    result = rowsOf(await getDb().execute(drizzleSql`
      WITH locked AS (
        SELECT t.payment_intent_id, t.status, t.total_estimate, t.currency, t.payment_status
        FROM trips t JOIN payment_intents p ON p.trip_id = t.id
        WHERE p.reference = ${tx.reference} AND t.username = p.username AND t.user_id = p.user_id
        FOR UPDATE OF t
      ), receipt AS (
        UPDATE payment_intents AS p SET
          status = CASE
            WHEN ${voided}::boolean AND p.status IN ('paid', 'sandbox_paid') THEN 'requires_review'
            WHEN ${paid}::boolean AND NOT EXISTS (
              SELECT 1 FROM locked WHERE locked.payment_intent_id = p.id
                AND locked.status = 'routed' AND locked.payment_status IN ('pending', 'expired')
                AND locked.total_estimate * 100 = p.amount_cents AND locked.currency = p.currency
                AND COALESCE(${tx.created_at ?? null}::timestamptz, now()) AT TIME ZONE 'UTC' < p.expires_at
            ) THEN 'requires_review'
            ELSE ${target}
          END,
          paid_at = CASE WHEN ${paid && !sandbox}::boolean THEN COALESCE(p.paid_at, now()) ELSE p.paid_at END,
          metadata = COALESCE(p.metadata, '{}'::jsonb) || jsonb_build_object('wompiTransactionId', ${tx.id}::text),
          updated_at = now()
        WHERE p.reference = ${tx.reference} AND p.provider = 'wompi'
          AND p.amount_cents = ${tx.amount_in_cents} AND p.currency = ${tx.currency} AND p.sandbox = ${sandbox}
          AND (p.metadata->>'wompiTransactionId' IS NULL OR p.metadata->>'wompiTransactionId' = ${tx.id})
          AND (p.status IN ('pending', 'checkout_opened', 'expired') OR (
            ${voided}::boolean AND p.status IN ('paid', 'sandbox_paid') AND p.metadata->>'wompiTransactionId' = ${tx.id}
          ))
        RETURNING p.id, p.trip_id, p.status, p.user_id, p.username, p.paid_at, p.sandbox
      ), synced AS (
        UPDATE trips t SET payment_status = r.status,
          paid_at = CASE WHEN r.status = 'paid' THEN r.paid_at ELSE NULL END,
          updated_at = now()
        FROM receipt r
        WHERE t.id = r.trip_id AND t.username = r.username AND t.user_id = r.user_id
          AND (t.payment_intent_id = r.id OR (
            -- Una aprobación tardía congela la ruta sin atribuirla al recibo nuevo.
            -- No afectar un pago de otro ambiente ni sobrescribir un pago final.
            ${paid}::boolean AND r.status = 'requires_review' AND t.payment_status IN ('pending', 'expired')
            AND EXISTS (
              SELECT 1 FROM payment_intents active
              WHERE active.id = t.payment_intent_id AND active.trip_id = t.id
                AND active.user_id = r.user_id AND active.username = r.username
                AND active.sandbox = r.sandbox
            )
          ))
          AND (t.payment_status IN ('pending', 'expired') OR
            (r.status = 'requires_review' AND t.payment_status IN ('paid', 'sandbox_paid')))
        RETURNING t.id
      ) SELECT id, status FROM receipt
    `));
  } catch (error) {
    if (!uniqueViolation(error)) throw error;
    return { received: true, ignored: "duplicate_transaction" };
  }
  if (!result.length) return { received: true, ignored: "duplicate_or_unmatched" };
  logSecurityEvent("payment.reconciled", { status: String(result[0].status), sandbox });
  return { received: true };
}

export async function handleWompiEvent(payload: any, checksum: unknown, deps: {
  config?: ReturnType<typeof gatewaySettings>;
  lookup?: typeof fetchCanonicalTransaction;
  settle?: WompiSettle;
} = {}): Promise<{ code: number; body: EventResult | { message: string } }> {
  const cfg = deps.config ?? gatewaySettings();
  if (!cfg.ready) return { code: 503, body: { message: "Wompi no configurado" } };
  const bodyChecksum = payload?.signature?.checksum;
  if (!verifyWompiEventChecksum(payload, checksum, cfg.eventsSecret) ||
      (bodyChecksum !== undefined && !verifyWompiEventChecksum(payload, bodyChecksum, cfg.eventsSecret))) {
    return { code: 401, body: { message: "Firma no válida" } };
  }
  if (payload.event !== "transaction.updated" || payload.environment !== cfg.environment) {
    return { code: 200, body: { received: true, ignored: "event_or_environment" } };
  }
  const parsed = providerTransaction.safeParse(payload.data?.transaction);
  if (!parsed.success || !payload.signature.properties.includes("transaction.id")) {
    return { code: 400, body: { message: "Datos de transacción no válidos" } };
  }
  const eventTx = parsed.data;
  const tx = await (deps.lookup ?? fetchCanonicalTransaction)(eventTx.id, cfg);
  if (eventTx.id !== tx.id || eventTx.reference !== tx.reference ||
      eventTx.amount_in_cents !== tx.amount_in_cents || eventTx.currency !== tx.currency ||
      (eventTx.environment && eventTx.environment !== cfg.environment)) {
    return { code: 200, body: { received: true, ignored: "transaction_mismatch" } };
  }
  if (eventTx.status !== tx.status) {
    // La vista de consulta puede ir detrás del webhook. No acreditar un estado discordante.
    return { code: 503, body: { message: "Wompi todavía no ha confirmado el estado final" } };
  }
  if (tx.status === "PENDING") return { code: 200, body: { received: true, ignored: "status_not_final" } };
  return { code: 200, body: await (deps.settle ?? settleIntent)(tx, cfg.environment === "test") };
}

/** El retorno aporta un ID. Nunca se acepta su estado ni su monto como comprobante. */
export async function reconcilePaymentReturn(
  user: PaymentOwner, reference: string, transactionId: string,
): Promise<PaymentIntentDto> {
  const cfg = gatewaySettings();
  if (!cfg.ready) throw Object.assign(new Error("La pasarela no está configurada"), { status: 503 });
  if (!transactionIdPattern.test(transactionId)) {
    throw Object.assign(new Error("Identificador no válido"), { status: 400 });
  }
  await ensurePaymentSchema();
  const intent = rowsOf(await getDb().execute(drizzleSql`
    SELECT * FROM payment_intents
    WHERE username = ${user.username} AND user_id = ${user.id} AND reference = ${reference}
      AND provider = 'wompi' AND sandbox = ${cfg.environment === "test"}
    LIMIT 1
  `))[0];
  if (!intent) throw Object.assign(new Error("Pago no encontrado"), { status: 404 });
  const knownId = intent.metadata?.wompiTransactionId;
  if (knownId && knownId !== transactionId) throw conflict("La transacción no corresponde a este pago");
  let tx: CanonicalTransaction;
  try {
    tx = await fetchCanonicalTransaction(transactionId, cfg);
  } catch {
    throw Object.assign(new Error("No se pudo verificar el pago con Wompi"), { status: 503 });
  }
  if (tx.reference !== intent.reference || tx.amount_in_cents !== Number(intent.amount_cents) || tx.currency !== intent.currency) {
    throw conflict("La transacción no corresponde a este pago");
  }
  if (tx.status !== "PENDING") await settleIntent(tx, cfg.environment === "test");
  return getPaymentIntent(String(intent.id), user);
}
