export type PaymentConfig = {
  provider: "wompi";
  mode: "sandbox" | "live" | "unavailable";
  hostedCheckout: boolean;
  sandbox: boolean;
  note: string;
};

export type PaymentIntent = {
  id: string;
  reference: string;
  amount: number;
  amountInCents: number;
  currency: string;
  status: string;
  method: string;
  provider: string;
  checkoutUrl: string | null;
  sandbox: boolean;
  instructions: string | null;
  tripId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
};

export function paymentConfig(data: unknown): PaymentConfig | null {
  if (!data || typeof data !== "object") return null;
  const { provider, mode, hostedCheckout, sandbox, note } = data as Partial<PaymentConfig>;
  if (provider !== "wompi" || typeof sandbox !== "boolean" || typeof hostedCheckout !== "boolean") return null;
  if (mode !== "unavailable" && mode !== (sandbox ? "sandbox" : "live")) return null;
  if (hostedCheckout !== (mode !== "unavailable")) return null;
  return { provider, mode, hostedCheckout, sandbox, note: typeof note === "string" ? note : "" };
}

function single(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : "";
}

// La firma la comprueba la pasarela. Aquí solo comprobamos que abrimos el
// checkout que corresponde a esta intención, también desde el historial.
export function checkoutFor(intent: PaymentIntent | null, config: PaymentConfig | null, now = Date.now()): string | null {
  if (!config?.hostedCheckout || !intent?.checkoutUrl || intent.provider !== "wompi" ||
      intent.sandbox !== config.sandbox || !["pending", "checkout_opened"].includes(intent.status) ||
      !intent.expiresAt || !(Date.parse(intent.expiresAt) > now) || intent.currency !== "COP" ||
      !Number.isSafeInteger(intent.amountInCents) || intent.amountInCents <= 0 || !intent.reference) return null;
  try {
    const url = new URL(intent.checkoutUrl);
    if (url.origin !== "https://checkout.wompi.co" || url.pathname !== "/p/" || url.username || url.password || url.hash) return null;
    const p = url.searchParams;
    if (!single(p, "public-key").startsWith(config.sandbox ? "pub_test_" : "pub_prod_") ||
        single(p, "reference") !== intent.reference || single(p, "currency") !== intent.currency ||
        single(p, "amount-in-cents") !== String(intent.amountInCents) ||
        Date.parse(single(p, "expiration-time")) !== Date.parse(intent.expiresAt) ||
        !/^[a-f0-9]{64}$/i.test(single(p, "signature:integrity"))) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function paymentReturn(params: URLSearchParams) {
  const reference = single(params, "reference");
  const transactionId = single(params, "id");
  if (!/^VN-[A-Za-z0-9-]{1,97}$/.test(reference) || !/^[A-Za-z0-9_-]{1,100}$/.test(transactionId)) return null;
  return { reference, transactionId };
}
