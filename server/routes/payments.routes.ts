import { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { transactionIdPattern } from "../wompi-policy.js";
import { requireAuth, PAYMENT_METHOD_TYPES } from "../security.js";
import { paymentLimiter, paymentWebhookLimiter, writeLimiter } from "../rate-limits.js";
import { logSecurityEvent } from "../observability.js";
import {
  handleWompiEvent,
  reconcilePaymentReturn,
  isPaymentSandbox,
  createPaymentIntent,
  getPaymentConfig,
  getPaymentIntent,
  listPaymentIntents,
} from "../payments.js";

export const paymentsRouter = Router();

// Nunca cachear URLs de checkout, referencias ni estados de pago.
paymentsRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  next();
});

paymentsRouter.get("/config", requireAuth, (_req, res) => {
  res.json(getPaymentConfig());
});

const resourceId = z.string().regex(/^[a-zA-Z0-9-]{8,80}$/);
const filterSchema = z.object({ tripId: resourceId.optional() });
const createSchema = z.object({
  tripId: resourceId,
  method: z.enum(PAYMENT_METHOD_TYPES).default("wompi"),
  idempotencyKey: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/).nullish(),
}).strict();
const returnSchema = z.object({
  reference: z.string().min(4).max(100).regex(/^VN-[A-Za-z0-9-]+$/),
  transactionId: z.string().regex(transactionIdPattern),
}).strict();

paymentsRouter.get("/intents", requireAuth, async (req: any, res, next) => {
  const parsed = filterSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Identificador de viaje inválido" });
  try {
    const intents = await listPaymentIntents(req.user, parsed.data);
    return res.json({ intents });
  } catch (error) {
    next(error);
  }
});

paymentsRouter.post("/intents", requireAuth, paymentLimiter, async (req: any, res, next) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Datos de pago no válidos" });
  try {
    const intent = await createPaymentIntent({
      ...parsed.data,
      userId: req.user.id,
      username: req.user.username,
    });
    return res.status(201).json({ intent });
  } catch (error) {
    next(error);
  }
});

paymentsRouter.post("/reconcile", requireAuth, paymentLimiter, async (req: any, res, next) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Retorno de pago no válido" });
  try {
    const intent = await reconcilePaymentReturn(req.user, parsed.data.reference, parsed.data.transactionId);
    return res.json({ intent });
  } catch (error) {
    next(error);
  }
});

paymentsRouter.get("/intents/:id", requireAuth, async (req: any, res, next) => {
  try {
    const parsed = resourceId.safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ message: "Identificador de pago inválido" });
    const intent = await getPaymentIntent(parsed.data, req.user, req.user.role === "admin");
    res.json({ intent });
  } catch (error) {
    next(error);
  }
});

// Compatibilidad con APK antiguas. Un cliente nunca puede aprobar el pago.
paymentsRouter.post("/intents/:id/sandbox-confirm", requireAuth, writeLimiter, (_req, res) => {
  res.status(410).json({ message: "Consulta el estado en el historial después de completar Wompi." });
});

// Registra una URL por ambiente. La ruta anterior queda disponible para la cuenta configurada.
paymentsRouter.post("/wompi/webhook/:environment?", paymentWebhookLimiter, async (req, res) => {
  if (req.params.environment && req.params.environment !== (isPaymentSandbox() ? "test" : "prod")) {
    return res.status(404).json({ message: "Webhook no disponible en este ambiente" });
  }
  try {
    const checksum = req.get("X-Event-Checksum") ?? req.body?.signature?.checksum;
    const { code, body } = await handleWompiEvent(req.body, checksum);
    return res.status(code).json(body);
  } catch {
    // Una falla transitoria requiere reintento, sin incluir datos del evento en logs.
    logSecurityEvent("payment.webhook_retry", {});
    return res.status(503).json({ message: "Conciliación temporalmente no disponible" });
  }
});

// Los errores del driver pueden incluir parámetros SQL. No propagar consultas ni URL firmadas.
const paymentError: ErrorRequestHandler = (error, _req, res, next) => {
  if (error?.status >= 400 && error.status < 500) return next(error);
  logSecurityEvent("payment.request_error", {});
  return res.status(503).json({ message: "No se pudo consultar el pago en este momento." });
};
paymentsRouter.use(paymentError);
