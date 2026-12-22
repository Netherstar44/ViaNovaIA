import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { sql } from "drizzle-orm";
import { getJwtSecret, isOriginAllowed, isProduction } from "./config.js";
import { WorkerMemoryStore } from "./rate-limit-store.js";

export type AuthUser = {
  id: string;
  username: string;
  role: string;
  jti?: string;
  exp?: number;
  iat?: number;
  /** Momento (ms) del último cambio de contraseña cuando se emitió el token. */
  pwd?: number;
};

export const PROVIDER_ROLES = ["hotel", "restaurant", "recreation", "taxi", "translator"] as const;
export const VALID_ROLES = ["traveler", ...PROVIDER_ROLES, "admin"] as const;

export type PublicUser = {
  id?: string;
  username?: string;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  roles?: string[];
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  bio?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  contactWebsite?: string | null;
  contactVisibility?: "public" | "followers" | "private";
  roleChangedAt?: Date | string | null;
  createdAt?: Date | string | null;
};

/**
 * Allowlist estricta de campos públicos de usuario.
 * Nunca devolver password, verificationToken, failedLoginAttempts, lockUntil,
 * twoFactorEnabled, deletedAt ni preferences.
 */
const PUBLIC_USER_FIELDS = [
  "id",
  "username",
  "name",
  "email",
  "role",
  "roles",
  "avatarUrl",
  "avatar_url",
  "bannerUrl",
  "banner_url",
  "bio",
  "contactEmail",
  "contact_email",
  "contactPhone",
  "contact_phone",
  "contactWebsite",
  "contact_website",
  "contactVisibility",
  "contact_visibility",
  "roleChangedAt",
  "role_changed_at",
  "createdAt",
  "created_at",
] as const;

export function sanitizeUser(user: any): PublicUser | null {
  if (!user || typeof user !== "object") return null;

  const safe: Record<string, unknown> = {};
  for (const field of PUBLIC_USER_FIELDS) {
    if (user[field] !== undefined) safe[field] = user[field];
  }

  // Normalizar snake_case a camelCase para respuestas estables.
  const normalized: PublicUser = {
    id: safe.id as string | undefined,
    username: safe.username as string | undefined,
    name: (safe.name as string | null | undefined) ?? null,
    email: (safe.email as string | null | undefined) ?? null,
    role: (safe.role as string | null | undefined) ?? null,
    avatarUrl: (safe.avatarUrl ?? safe.avatar_url ?? null) as string | null,
    bannerUrl: (safe.bannerUrl ?? safe.banner_url ?? null) as string | null,
    bio: (safe.bio as string | null | undefined) ?? null,
    contactEmail: (safe.contactEmail ?? safe.contact_email ?? null) as string | null,
    contactPhone: (safe.contactPhone ?? safe.contact_phone ?? null) as string | null,
    contactWebsite: (safe.contactWebsite ?? safe.contact_website ?? null) as string | null,
    contactVisibility: ((safe.contactVisibility ?? safe.contact_visibility ?? "private") as "public" | "followers" | "private"),
    roleChangedAt: (safe.roleChangedAt ?? safe.role_changed_at ?? null) as Date | string | null,
    createdAt: (safe.createdAt ?? safe.created_at ?? null) as Date | string | null,
  };

  if (Array.isArray(safe.roles)) {
    normalized.roles = safe.roles.filter((role): role is string => typeof role === "string");
  }

  return normalized;
}

export function isOwnerOrAdmin(user: AuthUser | undefined, ownerUsername: string | undefined | null): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return Boolean(ownerUsername && user.username === ownerUsername);
}

export function cookieOptions() {
  return {
    httpOnly: true,
    secure: isProduction(),
    // Lax evita CSRF cross-site. El APK usa Authorization: Bearer.
    sameSite: "lax" as const,
    maxAge: Number(process.env.SESSION_IDLE_MINUTES || 120) * 60 * 1000,
    path: "/",
  };
}

/**
 * Opciones para borrar la cookie de sesión. `clearCookie` ya fuerza la
 * expiración; pasarle `maxAge` está deprecado en Express 5.
 */
export function clearCookieOptions() {
  const { httpOnly, secure, sameSite, path } = cookieOptions();
  return { httpOnly, secure, sameSite, path };
}

export function signToken(user: {
  id: string;
  username: string;
  role?: string | null;
  passwordChangedAt?: Date | string | null;
}): string {
  const ttl = process.env.JWT_EXPIRES_IN || "2h";
  const rawChanged = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role || "traveler",
      // Sella la versión de la contraseña: un reset invalida los tokens previos.
      pwd: Number.isFinite(rawChanged) ? rawChanged : 0,
      jti: crypto.randomUUID(),
    },
    getJwtSecret(),
    { expiresIn: ttl as jwt.SignOptions["expiresIn"] },
  );
}

function extractToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  return (req as any).cookies?.token;
}

/**
 * Solo los clientes nativos reciben el JWT en el cuerpo. El navegador usa
 * exclusivamente la cookie HttpOnly para que JavaScript no pueda robarla.
 */
export function isNativeAuthClient(req: Request): boolean {
  const platform = String(req.headers["x-client-platform"] || "").trim().toLowerCase();
  if (platform === "capacitor") return true;
  const origin = String(req.headers.origin || "").trim().toLowerCase();
  return origin === "capacitor://localhost" || origin === "https://localhost";
}

async function isTokenRevoked(jti: string | undefined): Promise<boolean> {
  if (!jti) return false;
  // Los tests unitarios no tienen base de datos.
  if (process.env.NODE_ENV === "test") return false;
  const { getDb } = await import("./storage.js");
  const db = getDb();
  const result = await db.execute(sql`SELECT 1 FROM revoked_tokens WHERE jti = ${jti} AND expires_at > now() LIMIT 1`);
  const rows = (result as any).rows ?? (result as any) ?? [];
  return Array.isArray(rows) && rows.length > 0;
}

type SessionUserRecord = {
  id: string;
  username: string;
  role?: string | null;
  deletedAt?: Date | string | null;
  passwordChangedAt?: Date | string | null;
};

/**
 * Revalida la sesión contra el estado actual de la base de datos.
 *
 * El JWT demuestra la identidad, pero el rol y la versión de contraseña se
 * leen siempre de la fila vigente: una degradación de rol, una cuenta borrada
 * o un reset de contraseña invalidan de inmediato los tokens anteriores.
 */
export async function resolveSessionUser(
  decoded: AuthUser,
  loadUser?: (id: string) => Promise<SessionUserRecord | undefined | null>,
): Promise<AuthUser | null> {
  if (!decoded?.id || !decoded?.username) return null;
  // Los tests unitarios no tienen base de datos.
  if (!loadUser && process.env.NODE_ENV === "test") return { ...decoded };

  let user: SessionUserRecord | undefined | null;
  if (loadUser) {
    user = await loadUser(decoded.id);
  } else {
    const { storage } = await import("./storage.js");
    user = await storage.getUser(decoded.id);
  }
  if (!user || user.deletedAt) return null;

  const currentPasswordVersion = user.passwordChangedAt
    ? new Date(user.passwordChangedAt).getTime()
    : 0;
  const tokenPasswordVersion = Number(decoded.pwd) || 0;
  if (currentPasswordVersion > 0 && tokenPasswordVersion !== currentPasswordVersion) {
    return null;
  }

  return {
    ...decoded,
    username: user.username,
    role: user.role || "traveler",
  };
}

/**
 * Autenticación obligatoria. Acepta cookie HttpOnly o Authorization: Bearer.
 * Verifica además que el token no haya sido revocado en logout y que el rol
 * y la contraseña sigan vigentes en la base de datos.
 */
export async function requireAuth(req: any, res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ message: "No autenticado" });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AuthUser;
    if (!decoded?.id || !decoded?.username) {
      return res.status(401).json({ message: "Sesión inválida o expirada" });
    }

    try {
      if (await isTokenRevoked(decoded.jti)) {
        return res.status(401).json({ message: "Sesión revocada" });
      }
    } catch (err: any) {
      if (process.env.NODE_ENV !== "test") {
        console.error("[security] no se pudo verificar la revocación del token:", err?.message || err);
        return res.status(503).json({ message: "No se pudo verificar la sesión" });
      }
    }

    let sessionUser: AuthUser | null;
    try {
      sessionUser = await resolveSessionUser(decoded);
    } catch (err: any) {
      if (process.env.NODE_ENV === "test") {
        sessionUser = { ...decoded };
      } else {
        console.error("[security] no se pudo revalidar la sesión:", err?.message || err);
        return res.status(503).json({ message: "No se pudo verificar la sesión" });
      }
    }
    if (!sessionUser) {
      return res.status(401).json({ message: "Sesión inválida o expirada" });
    }

    req.user = sessionUser;
    // Las respuestas autenticadas nunca deben quedar en cachés compartidas.
    res.setHeader("Cache-Control", "no-store");
    if ((req as any).cookies?.token) {
      res.cookie("token", token, cookieOptions());
    }
    return next();
  } catch {
    return res.status(401).json({ message: "Sesión inválida o expirada" });
  }
}

/** Autenticación opcional para endpoints públicos con datos ampliados para el dueño. */
export async function optionalAuth(req: any, _res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) return next();
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AuthUser;
    if (decoded?.id && decoded?.username) {
      // Un token revocado, con rol degradado o anterior a un cambio de
      // contraseña nunca debe conservar privilegios en un endpoint público.
      const sessionUser = await resolveSessionUser(decoded).catch(() => null);
      if (sessionUser && !(await isTokenRevoked(decoded.jti))) req.user = sessionUser;
    }
  } catch {
    // Token inválido, expirado o base de datos caída: continuar como anónimo.
  }
  return next();
}

export async function loadUserRoles(username: string): Promise<string[]> {
  const { storage } = await import("./storage.js");
  const user = await storage.getUserByUsername(username);
  if (!user) return [];
  const records = await storage.getUserRoles(user.id);
  return Array.from(new Set([user.role, ...records.map((record) => String(record.role))].filter(Boolean) as string[]));
}

/**
 * RBAC server-side. Debe ejecutarse después de requireAuth.
 * En tests se puede inyectar req.userRoles para evitar la base de datos.
 */
export function requireRole(...allowedRoles: string[]) {
  return async (req: any, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ message: "No autenticado" });
    try {
      const roles: string[] = Array.isArray(req.userRoles)
        ? req.userRoles
        : await loadUserRoles(req.user.username);
      req.userRoles = roles;
      if (roles.includes("admin") && allowedRoles.includes("admin")) return next();
      if (roles.some((role) => allowedRoles.includes(role)) || roles.includes("admin")) return next();
      return res.status(403).json({ message: "No tienes permiso para esta acción" });
    } catch (err: any) {
      console.error("[security] error cargando roles:", err?.message || err);
      return res.status(503).json({ message: "No se pudieron verificar los permisos" });
    }
  };
}

/** Solo el propio usuario o un administrador. */
export function requireSelfOrAdmin(getUsername: (req: Request) => string | undefined) {
  return (req: any, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ message: "No autenticado" });
    const username = getUsername(req);
    if (isOwnerOrAdmin(req.user, username)) return next();
    return res.status(403).json({ message: "No puedes acceder a los datos de otra cuenta" });
  };
}

/** Devuelve 404 si la ruta no existe. Se usa para eliminar endpoints legacy. */
export function gone(res: Response, message = "Endpoint eliminado por seguridad") {
  return res.status(410).json({ message });
}

export function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

/** Comparación en tiempo constante para códigos y tokens. */
export function safeEqualString(a: unknown, b: unknown): boolean {
  const left = Buffer.from(String(a ?? ""), "utf8");
  const right = Buffer.from(String(b ?? ""), "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function isValidUsername(value: unknown): boolean {
  const username = String(value ?? "");
  // El username puede ser un correo (cuentas demo y login por email). No se
  // permiten espacios, barras ni caracteres de control.
  return /^[a-zA-Z0-9_.@-]{3,80}$/.test(username);
}

export function isValidEmail(value: unknown): boolean {
  const email = normalizeEmail(value);
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** Revoca el JWT actual (logout / cambio de contraseña). */
export async function revokeTokenFromRequest(req: Request): Promise<void> {
  const token = extractToken(req);
  if (!token) return;
  // Los tests unitarios no tienen base de datos.
  if (process.env.NODE_ENV === "test") return;
  const decoded = jwt.verify(token, getJwtSecret()) as AuthUser;
  if (!decoded?.jti || !decoded?.exp) return;
  const { getDb } = await import("./storage.js");
  const db = getDb();
  await db.execute(sql`
    INSERT INTO revoked_tokens (jti, expires_at)
    VALUES (${decoded.jti}, to_timestamp(${decoded.exp}))
    ON CONFLICT (jti) DO NOTHING
  `);
}

/* ── CSRF ──────────────────────────────────────────────────────────────────── */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Valida Origin/Referer en mutaciones.
 * - Origen permitido: continúa.
 * - Origen desconocido: 403.
 * - Sin Origin/Referer: solo se permite con Bearer (clientes nativos) o sin cookie
 *   de sesión (login/registro públicos).
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  // Solo estos callbacks POST se autentican con firma del proveedor.
  if (req.method === "POST" && (
    req.path === "/api/stripe/webhook" ||
    /^\/api\/payments\/wompi\/webhook(?:\/(?:test|prod))?$/.test(req.path)
  )) {
    return next();
  }

  const origin = req.get("origin");
  const referer = req.get("referer");
  const hasBearer = Boolean(req.headers.authorization?.startsWith("Bearer "));

  if (origin) {
    return isOriginAllowed(origin)
      ? next()
      : res.status(403).json({ message: "Origen no permitido" });
  }

  if (referer) {
    let refererOrigin: string | undefined;
    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      refererOrigin = undefined;
    }
    return isOriginAllowed(refererOrigin)
      ? next()
      : res.status(403).json({ message: "Origen no permitido" });
  }

  if (hasBearer) return next();
  if ((req as any).cookies?.token) {
    return res.status(403).json({ message: "Falta validación de origen (CSRF)" });
  }
  return next();
}

/* ── Rate limiting ─────────────────────────────────────────────────────────── */

type RateLimitStore = {
  init?: (options: any) => void;
  increment: (key: string) => Promise<{ totalHits: number; resetTime: Date }>;
  decrement: (key: string) => Promise<void>;
  resetKey: (key: string) => Promise<void>;
  localKeys?: boolean;
};

/**
 * Store distribuido opcional sobre Upstash Redis REST.
 * Si no hay credenciales o falla la red, cae al store en memoria.
 */
export class UpstashRateLimitStore implements RateLimitStore {
  localKeys = false;
  private fallback = new WorkerMemoryStore();
  private windowMs = 60_000;
  private url: string;
  private token: string;

  constructor(url: string, token: string) {
    this.url = url.replace(/\/$/, "");
    this.token = token;
  }

  init(options: any = {}) {
    if (options.windowMs) this.windowMs = options.windowMs;
    this.fallback.init(options);
  }

  async increment(key: string) {
    const script =
      "local c=redis.call('INCR',KEYS[1]); if c==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end; local t=redis.call('PTTL',KEYS[1]); return {c,t}";
    try {
      const response = await fetch(`${this.url}/`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["EVAL", script, "1", key, String(this.windowMs)]),
        signal: AbortSignal.timeout(3_000),
      });
      if (!response.ok) throw new Error(`Upstash HTTP ${response.status}`);
      const data: any = await response.json();
      const [totalHits, ttl] = Array.isArray(data?.result) ? data.result : [];
      if (typeof totalHits !== "number") throw new Error("Respuesta Upstash inválida");
      return {
        totalHits,
        resetTime: new Date(Date.now() + Math.max(Number(ttl) || this.windowMs, 1)),
      };
    } catch (err: any) {
      console.warn("[rate-limit] Upstash no disponible, usando memoria local:", err?.message || err);
      return this.fallback.increment(key);
    }
  }

  async decrement(key: string) {
    try {
      await fetch(`${this.url}/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["DECR", key]),
        signal: AbortSignal.timeout(2_000),
      });
    } catch {
      await this.fallback.decrement(key);
    }
  }

  async resetKey(key: string) {
    try {
      await fetch(`${this.url}/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["DEL", key]),
        signal: AbortSignal.timeout(2_000),
      });
    } catch {
      await this.fallback.resetKey(key);
    }
  }
}

export function createRateLimitStore(): RateLimitStore {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new UpstashRateLimitStore(url, token);
  return new WorkerMemoryStore();
}
/* ── Validación / criptografía de datos sensibles ───────────────────────────── */

export const COMMON_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "password1",
  "qwerty123",
  "abc12345",
  "iloveyou",
  "admin123",
  "vianova123",
  "colombia",
  "traveler",
  "hotel1234",
  "taxi1234",
]);

export function validatePassword(password: unknown, username?: string): { ok: boolean; message?: string } {
  const value = String(password ?? "");
  if (value.length < 8) return { ok: false, message: "La contraseña debe tener al menos 8 caracteres" };
  if (value.length > 128) return { ok: false, message: "La contraseña es demasiado larga" };
  if (COMMON_PASSWORDS.has(value.toLowerCase())) {
    return { ok: false, message: "La contraseña es demasiado común. Elige una más segura" };
  }
  if (username && value.toLowerCase().includes(String(username).toLowerCase())) {
    return { ok: false, message: "La contraseña no puede contener el nombre de usuario" };
  }
  if (!/[a-zA-Z]/.test(value) || !/\d/.test(value)) {
    return { ok: false, message: "La contraseña debe incluir letras y números" };
  }
  return { ok: true };
}

const DEFAULT_PROFILE_IMAGE_HOSTS = [
  "res.cloudinary.com",
  "lh3.googleusercontent.com",
  "lh4.googleusercontent.com",
  "lh5.googleusercontent.com",
  "lh6.googleusercontent.com",
  "images.unsplash.com",
  "cdn.pixabay.com",
  "avatars.githubusercontent.com",
] as const;

function profileImageHosts(): Set<string> {
  const configured = String(process.env.PROFILE_IMAGE_HOSTS || "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return new Set<string>([...DEFAULT_PROFILE_IMAGE_HOSTS, ...configured]);
}

/**
 * Bloquea destinos internos. Aunque las URLs de imagen solo se renderizan en el
 * navegador, esta comprobación evita que un futuro fetch/optimizador del servidor
 * se convierta en un SSRF contra la red privada.
 */
export function isPrivateHostname(value: string): boolean {
  const host = String(value || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return true;

  // IPv6 literal (con o sin corchetes).
  if (host.includes(":")) return true;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const parts = ipv4.slice(1).map(Number);
    if (parts.some((part) => part < 0 || part > 255)) return true;
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }

  return false;
}

function assertSafeUrl(parsed: URL, maxLength: number, label: string): void {
  if (parsed.toString().length > maxLength) throw new Error(`${label} es demasiado larga`);
  if (parsed.protocol !== "https:") throw new Error(`${label} debe usar HTTPS`);
  if (parsed.username || parsed.password) throw new Error(`${label} no puede incluir credenciales`);
  if (parsed.port && parsed.port !== "443") throw new Error(`${label} no puede usar un puerto distinto de 443`);
  if (isPrivateHostname(parsed.hostname)) throw new Error(`${label} apunta a una dirección no permitida`);
}

/** Imágenes de perfil: solo HTTPS y proveedores aprobados (Cloudinary/Google/…). */
export function validateProfileImageUrl(value: unknown, kind: "avatar" | "banner" = "avatar"): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (raw.length > 1000) throw new Error("La URL de la imagen es demasiado larga");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("La URL de la imagen no es válida");
  }
  assertSafeUrl(parsed, 1000, "La URL de la imagen");

  const host = parsed.hostname.toLowerCase();
  const allowed = profileImageHosts();
  const isAllowed =
    allowed.has(host) ||
    host.endsWith(".cloudinary.com") ||
    host.endsWith(".googleusercontent.com");
  if (!isAllowed) {
    throw new Error("Solo se permiten imágenes subidas a VIANova o proveedores aprobados");
  }

  // No se necesita el fragmento para mostrar una imagen y puede usarse para
  // ocultar rutas o generar enlaces engañosos.
  parsed.hash = "";
  return parsed.toString();
}

/** Compatibilidad con llamadas existentes. */
export function validateAvatarUrl(value: unknown): string | null {
  return validateProfileImageUrl(value, "avatar");
}

export function validateBannerUrl(value: unknown): string | null {
  return validateProfileImageUrl(value, "banner");
}

/** Sitio web/red social de contacto: HTTPS público, sin credenciales ni IP privadas. */
export function validateContactWebsite(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (raw.length > 300) throw new Error("La URL de contacto es demasiado larga");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("La URL de contacto no es válida");
  }
  assertSafeUrl(parsed, 300, "La URL de contacto");
  parsed.hash = "";
  return parsed.toString();
}

const CONTACT_VISIBILITIES = new Set(["public", "followers", "private"]);

export function normalizeContactVisibility(value: unknown): "public" | "followers" | "private" {
  const visibility = String(value ?? "private").trim().toLowerCase();
  return (CONTACT_VISIBILITIES.has(visibility) ? visibility : "private") as "public" | "followers" | "private";
}

export function isValidContactVisibility(value: unknown): boolean {
  return CONTACT_VISIBILITIES.has(String(value ?? "").trim().toLowerCase());
}

export function isValidContactEmail(value: unknown): boolean {
  const email = normalizeEmail(value);
  return email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email);
}

export function isValidContactPhone(value: unknown): boolean {
  const phone = String(value ?? "").trim();
  if (!/^[+0-9][0-9 ()-]{6,31}$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

/** Limpia texto de perfil: sin etiquetas HTML ni caracteres de control. */
export function sanitizeProfileText(value: unknown, max = 120): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Biografía: conserva saltos de línea, pero elimina HTML y controles peligrosos. */
export function sanitizeProfileBio(value: unknown, max = 500): string {
  return String(value ?? "")
    .replace(/[\u0000\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);
}

function paymentKey(): Buffer {
  const secret = process.env.PAYMENT_ENCRYPTION_KEY || getJwtSecret();
  return crypto.createHash("sha256").update(`vianova-payment:${secret}`).digest();
}

export function encryptSensitive(plaintext: unknown): string | null {
  const value = String(plaintext ?? "").trim();
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", paymentKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSensitive(value: unknown): string | null {
  const raw = String(value ?? "");
  if (!raw) return null;
  if (!raw.startsWith("enc:v1:")) return raw; // dato legacy en texto plano
  try {
    const [, , ivB64, tagB64, dataB64] = raw.split(":");
    const decipher = crypto.createDecipheriv("aes-256-gcm", paymentKey(), Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Enmascara cualquier detalle de pago: solo deja los últimos 4 caracteres. */
export function maskPaymentDetails(value: unknown): string {
  const plaintext = decryptSensitive(value);
  if (!plaintext) return "****";
  const compact = plaintext.replace(/\s+/g, "");
  const last4 = compact.slice(-4);
  return `****${last4}`;
}

/**
 * Los productos públicos nunca exponen el costo interno ni el id numérico del
 * proveedor. El costo solo se muestra al dueño o a un administrador.
 */
export function sanitizeProduct(product: any, canViewPrivate = false) {
  if (!product || typeof product !== "object") return product;
  if (canViewPrivate) return product;
  const { cost, provider_id, providerId, ...publicFields } = product;
  return publicFields;
}

/** Tipos de método de pago admitidos. La pasarela hospedada es `wompi`. */
export const PAYMENT_METHOD_TYPES = [
  "cash",
  "nequi",
  "daviplata",
  "card",
  "pse",
  "qr",
  "breb",
  "wompi",
] as const;

export type PaymentMethodType = (typeof PAYMENT_METHOD_TYPES)[number];

export function isPaymentMethodType(value: unknown): value is PaymentMethodType {
  return PAYMENT_METHOD_TYPES.includes(String(value) as PaymentMethodType);
}

/**
 * Normaliza y valida el único dato que guardamos por método.
 *
 * Regla de privacidad: VIANova nunca almacena números de tarjeta completos,
 * CVV, claves bancarias, números de cuenta ni el contenido de un QR. Solo se
 * aceptan referencias mínimas (últimos 4 dígitos, teléfono, llave Bre-B o una
 * URL HTTPS del QR alojado por la pasarela).
 */
export function validatePaymentMethodDetails(
  type: PaymentMethodType,
  details: unknown,
): { ok: true; details: string | null } | { ok: false; message: string } {
  const raw = String(details ?? "").trim();

  if (type === "cash" || type === "wompi") {
    return { ok: true, details: null };
  }

  if (type === "qr") {
    if (!raw) return { ok: false, message: "Vincula la URL HTTPS de tu QR de pago" };
    if (raw.length > 500) return { ok: false, message: "La URL del QR es demasiado larga" };
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:") {
        return { ok: false, message: "El QR debe apuntar a una URL HTTPS" };
      }
      if (url.username || url.password) {
        return { ok: false, message: "La URL del QR no puede incluir credenciales" };
      }
      return { ok: true, details: url.toString() };
    } catch {
      return { ok: false, message: "La URL del QR no es válida" };
    }
  }

  if (type === "pse") {
    if (!raw) return { ok: true, details: null };
    // Nombre de banco, no número de cuenta: debe contener al menos una letra.
    if (
      !/^[a-zA-Z0-9ÁÉÍÓÚÜÑáéíóúüñ .&_-]{2,60}$/.test(raw) ||
      !/[a-zA-ZÁÉÍÓÚÜÑáéíóúüñ]/.test(raw)
    ) {
      return { ok: false, message: "Selecciona un banco válido para PSE" };
    }
    return { ok: true, details: raw };
  }

  if (type === "card") {
    const last4 = raw.replace(/\D/g, "");
    if (!/^\d{4}$/.test(last4)) {
      return { ok: false, message: "Ingresa solo los últimos 4 dígitos de la tarjeta" };
    }
    return { ok: true, details: last4 };
  }

  if (type === "nequi" || type === "daviplata") {
    const digits = raw.replace(/\D/g, "");
    const national = digits.startsWith("57") && digits.length === 12 ? digits.slice(2) : digits;
    if (!/^3\d{9}$/.test(national)) {
      return { ok: false, message: "Ingresa un número de celular colombiano válido" };
    }
    return { ok: true, details: national };
  }

  // Bre-B: celular, correo o llave alfanumérica. Nunca números de cuenta.
  if (/^\+?[0-9\s()-]+$/.test(raw)) {
    const phoneDigits = raw.replace(/\D/g, "");
    const nationalPhone = phoneDigits.startsWith("57") && phoneDigits.length === 12
      ? phoneDigits.slice(2)
      : phoneDigits;
    if (/^3\d{9}$/.test(nationalPhone)) {
      return { ok: true, details: nationalPhone };
    }
  }
  if (isValidEmail(raw)) {
    return { ok: true, details: normalizeEmail(raw) };
  }
  if (/^[A-Za-z0-9._@+-]{8,32}$/.test(raw) && /[A-Za-z]/.test(raw)) {
    return { ok: true, details: raw };
  }
  return {
    ok: false,
    message: "Ingresa una llave Bre-B válida (celular, correo o llave alfanumérica)",
  };
}

/** Nunca devolver detalles completos de un método de pago. */
export function sanitizePaymentMethod(method: any) {
  if (!method || typeof method !== "object") return method;
  const { details, ...rest } = method;
  const type = String(method.type || "");
  let masked = maskPaymentDetails(details);

  if (details) {
    if (type === "qr") masked = "QR vinculado";
    else if (type === "pse") masked = "PSE vinculado";
    else if (type === "wompi") masked = "Pasarela Wompi";
    else if (type === "card") masked = `•••• ${String(decryptSensitive(details) || "").slice(-4)}`;
  }

  return {
    ...rest,
    details: masked,
    hasDetails: Boolean(details),
  };
}

export function hashResetToken(token: string): string {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

export function generateResetToken(): string {
  return crypto.randomBytes(32).toString("hex"); // 256 bits
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeSingleLine(value: unknown, max = 200): string {
  return String(value ?? "")
    .replace(/[\r\n\u0000]/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Elimina etiquetas HTML de campos de texto plano.
 *
 * La interfaz React ya escapa el contenido, pero almacenar `<script>` permite
 * que cualquier consumidor futuro (exportaciones, correos, paneles) lo
 * interprete como HTML. Solo se eliminan secuencias con forma de etiqueta:
 * comparaciones como "5 < 10" o emoticonos como "<3" se conservan.
 */
export function stripHtmlTags(value: unknown): string {
  return String(value ?? "").replace(/<[a-z!/][^>]*>/gi, "");
}

export function isValidHttpUrl(value: unknown, allowedHosts?: string[]): boolean {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (allowedHosts && !allowedHosts.includes(url.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}
