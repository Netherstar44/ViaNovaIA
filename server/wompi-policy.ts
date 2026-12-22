import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export type GatewayEnvironment = "test" | "prod";
export const transactionIdPattern = /^[A-Za-z0-9_-]{1,100}$/;
export const maxPaymentCents = 2147483647; // PostgreSQL integer en payment_intents.
export const providerTransaction = z.object({
  id: z.string().regex(transactionIdPattern),
  reference: z.string().min(1).max(255),
  amount_in_cents: z.number().int().positive().max(maxPaymentCents),
  environment: z.enum(["test", "prod"]).optional(),
  created_at: z.iso.datetime({ offset: true }).optional(),
  currency: z.literal("COP"),
  status: z.enum(["PENDING", "APPROVED", "DECLINED", "VOIDED", "ERROR"]),
});
export type CanonicalTransaction = z.infer<typeof providerTransaction>;

export function gatewaySettings(env: NodeJS.ProcessEnv = process.env) {
  const live = env.PAYMENT_SANDBOX_MODE === "false";
  const environment: GatewayEnvironment = live ? "prod" : "test";
  const key = (name: string, prefix: string) => {
    const value = (env[name] || "").trim();
    return value.startsWith(prefix) && value.length > prefix.length && !/\s/.test(value) ? value : "";
  };
  const publicKey = key("WOMPI_PUBLIC_KEY", `pub_${environment}_`);
  const privateKey = key("WOMPI_PRIVATE_KEY", `prv_${environment}_`);
  const integritySecret = key("WOMPI_INTEGRITY_SECRET", `${environment}_integrity_`);
  const eventsSecret = key("WOMPI_EVENTS_SECRET", `${environment}_events_`);
  const ready = Boolean(
    (!live || env.WOMPI_ENABLE_LIVE === "true") &&
    publicKey && privateKey && integritySecret && eventsSecret,
  );
  return { environment, ready, publicKey, privateKey, integritySecret, eventsSecret };
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function makeCheckout(input: {
  reference: string;
  amountInCents: number;
  currency?: string;
  redirectUrl: string;
  expirationTime: string;
}, cfg = gatewaySettings()) {
  const sandbox = cfg.environment === "test";
  const unavailable = { url: null, sandbox, mode: "unavailable" as const };
  if (!cfg.ready || (input.currency ?? "COP") !== "COP" ||
      !Number.isSafeInteger(input.amountInCents) || input.amountInCents <= 0 || input.amountInCents > maxPaymentCents ||
      !input.reference || input.reference.length > 100 || !z.iso.datetime().safeParse(input.expirationTime).success ||
      Date.parse(input.expirationTime) <= Date.now()) {
    return unavailable;
  }
  let redirect: URL;
  try {
    redirect = new URL(input.redirectUrl);
  } catch {
    return unavailable;
  }
  const localTest = sandbox && redirect.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname);
  if (redirect.username || redirect.password || (redirect.protocol !== "https:" && !localTest)) return unavailable;

  const url = new URL("https://checkout.wompi.co/p/");
  const signature = hash(`${input.reference}${input.amountInCents}COP${input.expirationTime}${cfg.integritySecret}`);
  url.search = new URLSearchParams({
    "public-key": cfg.publicKey,
    currency: "COP",
    "amount-in-cents": String(input.amountInCents),
    reference: input.reference,
    "signature:integrity": signature,
    "expiration-time": input.expirationTime,
    "redirect-url": input.redirectUrl,
  }).toString();
  return { url: url.href, sandbox, mode: "signed" as const };
}

/** Wompi define las propiedades y su orden para cada evento. */
export function computeWompiEventChecksum(payload: any, secret: string): string | null {
  const paths = payload?.signature?.properties;
  if (!secret || !Array.isArray(paths) || paths.length === 0 || paths.length > 32 ||
      !Number.isSafeInteger(payload?.timestamp) || payload.timestamp <= 0) return null;
  const values: string[] = [];
  for (const path of paths) {
    if (typeof path !== "string" || path.length > 128 || !/^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/.test(path)) return null;
    let value = payload.data;
    for (const key of path.split(".")) {
      if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, key)) return null;
      value = value[key];
    }
    if (!["string", "number", "boolean"].includes(typeof value)) return null;
    values.push(String(value));
  }
  return hash(values.join("") + payload.timestamp + secret);
}

export function verifyWompiEventChecksum(payload: any, checksum: unknown, secret: string): boolean {
  const expected = computeWompiEventChecksum(payload, secret);
  return !!expected && typeof checksum === "string" && /^[0-9a-f]{64}$/i.test(checksum) &&
    timingSafeEqual(Buffer.from(checksum, "hex"), Buffer.from(expected, "hex"));
}

/** Consulta de servidor a servidor. El cliente solo aporta un identificador. */
export async function fetchCanonicalTransaction(
  id: string,
  cfg = gatewaySettings(),
  request: typeof fetch = fetch,
): Promise<CanonicalTransaction> {
  if (!cfg.ready || !transactionIdPattern.test(id)) throw new Error("Wompi no disponible");
  const base = cfg.environment === "prod" ? "https://production.wompi.co" : "https://sandbox.wompi.co";
  const response = await request(`${base}/v1/transactions/${encodeURIComponent(id)}`, {
    method: "GET",
    cache: "no-store",
    headers: { Authorization: `Bearer ${cfg.privateKey}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("No se pudo consultar Wompi");
  const parsed = z.object({ data: providerTransaction }).safeParse(await response.json());
  if (!parsed.success || parsed.data.data.id !== id ||
      (parsed.data.data.environment && parsed.data.data.environment !== cfg.environment)) {
    throw new Error("Respuesta de Wompi no válida");
  }
  return parsed.data.data;
}
