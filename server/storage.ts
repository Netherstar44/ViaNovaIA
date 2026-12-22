import { drizzle } from "drizzle-orm/neon-http";
import { neon } from "@neondatabase/serverless";
import { eq, desc, and, inArray, getTableColumns, isNull, sql as drizzleSql } from "drizzle-orm";
import {
  users,
  messages,
  conversations,
  media,
  services,
  comments,
  passwordResetTokens,
  userRoles,
  reviews,
  paymentMethods,
  notifications,
  type User,
  type InsertUser,
  type Message,
  type Conversation,
  type Service,
  type Comment,
  type InsertService,
  type InsertComment,
  type PasswordResetToken,
  type UserRoleRecord,
  type InsertUserRole,
  type Review,
  type InsertReview,
  type PaymentMethod,
  type InsertPaymentMethod,
  type Notification as DbNotification,
  type InsertNotification
} from "../shared/schema.js";

// Storage interface for DB-backed operations
export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUserPassword(userId: string, hashedPassword: string): Promise<void>;
  updateUserRole(userId: string, role: string): Promise<User>;
  updateUserProfile(userId: string, data: {
    name?: string;
    email?: string;
    bio?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    contactWebsite?: string | null;
    contactVisibility?: string;
    updatedAt?: Date;
  }): Promise<User>;
  upsertConversation(userId: string, title?: string): Promise<Conversation>;
  addMessage(conversationId: string, role: string, content: string, metadata?: any): Promise<Message>;
  getMessages(conversationId: string, limit?: number): Promise<Message[]>;
  insertService(svc: InsertService): Promise<Service>;
  getService(id: string): Promise<Service | undefined>;
  updateService(id: string, data: Partial<InsertService>): Promise<Service>;
  deleteService(id: string, providerUsername?: string): Promise<void>;
  listServicesByCategory(category: string, withHandle?: boolean): Promise<(Service & { providerHandle?: string | null })[]>;
  listProviderServices(providerUsername: string): Promise<Service[]>;
  listServicesByCity(city: string): Promise<Service[]>;
  insertComment(cmt: InsertComment): Promise<Comment>;
  listCommentsByLocation(locationId: string): Promise<Comment[]>;
  listCommentRatings(locationIds: string[]): Promise<{ locationId: string; average: number; count: number }[]>;
  createPasswordResetToken(userId: string, token: string, expiresAt: Date): Promise<PasswordResetToken>;
  getPasswordResetToken(token: string): Promise<PasswordResetToken | undefined>;
  deletePasswordResetToken(token: string): Promise<void>;
  
  insertNotification(data: InsertNotification): Promise<DbNotification>;
  getProviderNotifications(providerUsername: string): Promise<DbNotification[]>;
  getNotificationsForUser(username: string): Promise<DbNotification[]>;
  markNotificationAsRead(id: string, username: string, isAdmin?: boolean): Promise<boolean>;
}

export function getDb() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL not set");
  const sql = neon(url);
  return drizzle({ client: sql });
}

// La tabla services no guarda el nombre de la ciudad: solo coordenadas. Para
// que el RAG pueda responder por destino, resolvemos la ciudad a un centro
// aproximado y filtramos por cercanía. Si la ciudad no está mapeada, se usa el
// catálogo global como respaldo (nunca se consulta una columna inexistente).
const CITY_CENTERS: Record<string, [number, number]> = {
  bogota: [4.711, -74.0721],
  medellin: [6.2442, -75.5812],
  cali: [3.4516, -76.532],
  cartagena: [10.391, -75.4794],
  "santa marta": [11.2408, -74.199],
  barranquilla: [10.9685, -74.7813],
  bucaramanga: [7.1193, -73.1227],
  pereira: [4.8133, -75.6961],
  manizales: [5.0703, -75.5138],
  armenia: [4.535, -75.6811],
  ibague: [4.4389, -75.2322],
  villavicencio: [4.142, -73.6266],
  pasto: [1.2136, -77.2811],
  monteria: [8.748, -75.8814],
  sincelejo: [9.3047, -75.3978],
  valledupar: [10.4631, -73.2532],
  tunja: [5.5353, -73.3678],
  popayan: [2.4448, -76.6147],
  leticia: [-4.2153, -69.9406],
  riohacha: [11.5444, -72.9072],
  quibdo: [5.6947, -76.6611],
  florencia: [1.6144, -75.6062],
  neiva: [2.9345, -75.2809],
  "san andres": [12.5847, -81.7006],
  buenaventura: [3.8801, -77.0312],
  yopal: [5.3378, -72.3959],
  arauca: [7.0847, -70.7591],
};

function normalizeCity(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class DbStorage implements IStorage {
  async insertService(svc: InsertService): Promise<Service> {
    const db = getDb();
    const rows = await db.insert(services).values(svc).returning();
    return rows[0];
  }

  async getService(id: string): Promise<Service | undefined> {
    const db = getDb();
    const rows = await db.select().from(services).where(eq(services.id, id));
    return rows[0];
  }

  async updateService(id: string, data: Partial<InsertService>): Promise<Service> {
    const db = getDb();
    const rows = await db.update(services).set(data as any).where(eq(services.id, id)).returning();
    return rows[0];
  }

  async deleteService(id: string, providerUsername?: string): Promise<void> {
    const db = getDb();
    if (providerUsername) {
      await db.delete(services).where(and(eq(services.id, id), eq(services.providerUsername, providerUsername)));
    } else {
      await db.delete(services).where(eq(services.id, id));
    }
  }

  async listServicesByCategory(category: string, withHandle = false): Promise<(Service & { providerHandle?: string | null })[]> {
    const db = getDb();
    const match = eq(services.category, category as any);
    if (!withHandle) return db.select().from(services).where(match);
    return db.select({
      ...getTableColumns(services),
      providerHandle: drizzleSql<string | null>`users.public_handle`,
    }).from(services).leftJoin(users, and(eq(services.providerUsername, users.username), isNull(users.deletedAt))).where(match);
  }

  async listProviderServices(providerUsername: string): Promise<Service[]> {
    const db = getDb();
    return await db.select().from(services).where(eq(services.providerUsername, providerUsername));
  }

  async listServicesByCity(city: string): Promise<Service[]> {
    const db = getDb();
    const term = `%${city.trim()}%`;

    // Primero intentamos coincidencia textual real (nombre/descripción).
    const direct = await db.execute(
      drizzleSql`SELECT * FROM services
        WHERE lower(name) LIKE lower(${term})
           OR lower(coalesce(description, '')) LIKE lower(${term})
        ORDER BY rating DESC NULLS LAST
        LIMIT 20`,
    );
    const directRows = ((direct as any).rows ?? direct ?? []) as Service[];
    if (directRows.length > 0) return directRows;

    const center = CITY_CENTERS[normalizeCity(city)];
    if (!center) {
      const fallback = await db.execute(
        drizzleSql`SELECT * FROM services ORDER BY rating DESC NULLS LAST LIMIT 20`,
      );
      return ((fallback as any).rows ?? fallback ?? []) as Service[];
    }

    const rows = await db.execute(
      drizzleSql`SELECT * FROM services
        WHERE location_lat IS NOT NULL AND location_lng IS NOT NULL
        ORDER BY rating DESC NULLS LAST
        LIMIT 300`,
    );
    const candidates = ((rows as any).rows ?? rows ?? []) as Service[];
    const nearby = candidates
      .map((service) => {
        const lat = Number(service.locationLat);
        const lng = Number(service.locationLng);
        return {
          service,
          distance: Number.isFinite(lat) && Number.isFinite(lng)
            ? distanceKm(center[0], center[1], lat, lng)
            : Number.POSITIVE_INFINITY,
        };
      })
      .filter((entry) => entry.distance <= 120)
      .sort((a, b) => a.distance - b.distance || (b.service.rating ?? 0) - (a.service.rating ?? 0))
      .slice(0, 20)
      .map((entry) => entry.service);

    if (nearby.length > 0) return nearby;

    const fallback = await db.execute(
      drizzleSql`SELECT * FROM services ORDER BY rating DESC NULLS LAST LIMIT 20`,
    );
    return ((fallback as any).rows ?? fallback ?? []) as Service[];
  }

  async insertComment(cmt: InsertComment): Promise<Comment> {
    const db = getDb();
    const rows = await db.insert(comments).values(cmt).returning();
    return rows[0];
  }

  async insertNotification(data: InsertNotification): Promise<DbNotification> {
    const db = getDb();
    const rows = await db.insert(notifications).values(data).returning();
    return rows[0];
  }

  async getProviderNotifications(providerUsername: string): Promise<DbNotification[]> {
    const db = getDb();
    return await db.select().from(notifications).where(eq(notifications.providerUsername, providerUsername)).orderBy(desc(notifications.createdAt));
  }

  async getNotificationsForUser(username: string): Promise<DbNotification[]> {
    const db = getDb();
    // `provider_username` guarda siempre al destinatario; `traveler_username`
    // es quien realizó la acción. El actor no debe ver ni alterar la bandeja
    // del destinatario.
    return await db.select().from(notifications)
      .where(eq(notifications.providerUsername, username))
      .orderBy(desc(notifications.createdAt));
  }

  async markNotificationAsRead(id: string, username: string, isAdmin = false): Promise<boolean> {
    const db = getDb();
    const conditions = isAdmin
      ? eq(notifications.id, id)
      : and(
          eq(notifications.id, id),
          eq(notifications.providerUsername, username),
        );
    const rows = await db.update(notifications)
      .set({ isRead: "true" })
      .where(conditions)
      .returning({ id: notifications.id });
    return rows.length > 0;
  }

  async listCommentsByLocation(locationId: string): Promise<Comment[]> {
    const db = getDb();
    return await db.select().from(comments).where(eq(comments.locationId, locationId)).orderBy(desc(comments.createdAt));
  }

  async listCommentRatings(locationIds: string[]): Promise<{ locationId: string; average: number; count: number }[]> {
    if (locationIds.length === 0) return [];
    const db = getDb();
    const rows = await db
      .select({
        locationId: comments.locationId,
        average: drizzleSql<number>`coalesce(avg(${comments.rating}), 0)`,
        count: drizzleSql<number>`count(${comments.rating})`,
      })
      .from(comments)
      .where(inArray(comments.locationId, locationIds))
      .groupBy(comments.locationId);

    return rows.map((row) => ({
      locationId: row.locationId,
      average: Number(row.average),
      count: Number(row.count),
    }));
  }

  async getUser(id: string): Promise<User | undefined> {
    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.id, id));
    return rows[0];
  }

  async getUserByUsername(usernameVal: string): Promise<User | undefined> {
    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.username, usernameVal));
    return rows[0];
  }

  async getUserByEmail(emailVal: string): Promise<User | undefined> {
    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.email, emailVal));
    return rows[0];
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const db = getDb();
    const rows = await db.insert(users).values(insertUser).returning();
    return rows[0];
  }

  async updateUserPassword(userId: string, hashedPassword: string): Promise<void> {
    const db = getDb();
    // Marca el cambio para que requireAuth invalide los JWT emitidos antes.
    await db.update(users).set({ password: hashedPassword, passwordChangedAt: new Date() }).where(eq(users.id, userId));
  }

  async updateUserRole(userId: string, role: string): Promise<User> {
    const db = getDb();
    const rows = await db.update(users).set({ role: role as any, roleChangedAt: new Date() }).where(eq(users.id, userId)).returning();
    if (!rows.length) throw new Error("User not found");
    return rows[0];
  }

  async updateUserProfile(userId: string, data: {
    name?: string;
    email?: string;
    bio?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    contactWebsite?: string | null;
    contactVisibility?: string;
    updatedAt?: Date;
  }): Promise<User> {
    const db = getDb();
    const rows = await db.update(users).set(data).where(eq(users.id, userId)).returning();
    if (!rows.length) throw new Error("User not found");
    return rows[0];
  }

  // Cambiar rol activo sin cooldown (sistema multi-rol)
  async setActiveRole(userId: string, role: string): Promise<User> {
    const db = getDb();
    const rows = await db.update(users).set({ role: role as any }).where(eq(users.id, userId)).returning();
    return rows[0];
  }

  async upsertConversation(userId: string, title?: string): Promise<Conversation> {
    const db = getDb();
    const existing = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    if (existing[0]) return existing[0];
    const created = await db
      .insert(conversations)
      .values({ userId, title: title || "Conversación" })
      .returning();
    return created[0];
  }

  async addMessage(conversationId: string, role: string, content: string, metadata?: any): Promise<Message> {
    const db = getDb();
    const created = await db
      .insert(messages)
      .values({ conversationId, role, content, metadata })
      .returning();
    return created[0];
  }

  async getMessages(conversationId: string, limit: number = 15): Promise<Message[]> {
    const db = getDb();
    // Fetch the last `limit` messages, ordered ascending so they appear in correct timeline order
    const rows = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(limit);
    return rows.reverse(); // Return in chronological order for the LLM
  }

  // --- Password Reset Tokens ---

  async createPasswordResetToken(userId: string, token: string, expiresAt: Date): Promise<PasswordResetToken> {
    const db = getDb();
    const rows = await db.insert(passwordResetTokens).values({ userId, token, expiresAt }).returning();
    return rows[0];
  }

  async getPasswordResetToken(tokenVal: string): Promise<PasswordResetToken | undefined> {
    const db = getDb();
    const rows = await db.select().from(passwordResetTokens).where(eq(passwordResetTokens.token, tokenVal));
    return rows[0];
  }

  async deletePasswordResetToken(tokenVal: string): Promise<void> {
    const db = getDb();
    await db.delete(passwordResetTokens).where(eq(passwordResetTokens.token, tokenVal));
  }

  // ── USER ROLES (Multi-rol) ─────────────────────────────────────────────────

  async getUserRoles(userId: string): Promise<UserRoleRecord[]> {
    const db = getDb();
    return await db.select().from(userRoles).where(eq(userRoles.userId, userId)).orderBy(desc(userRoles.createdAt));
  }

  async getUserRolesByUsername(username: string): Promise<UserRoleRecord[]> {
    const db = getDb();
    const user = await this.getUserByUsername(username);
    if (!user) return [];
    return this.getUserRoles(user.id);
  }

  async addUserRole(data: InsertUserRole): Promise<UserRoleRecord> {
    const db = getDb();
    // Check if role already exists
    const existing = await db.select().from(userRoles)
      .where(and(eq(userRoles.userId, data.userId), eq(userRoles.role, data.role as any)));
    if (existing.length > 0) {
      // Update existing role data
      const rows = await db.update(userRoles)
        .set({
          businessName: data.businessName,
          businessAddress: data.businessAddress,
          businessPhone: data.businessPhone,
          vehicleType: data.vehicleType,
          plate: data.plate,
          phone: data.phone,
        })
        .where(eq(userRoles.id, existing[0].id))
        .returning();
      return rows[0];
    }
    const rows = await db.insert(userRoles).values(data as any).returning();
    return rows[0];
  }

  async removeUserRole(userId: string, role: string): Promise<void> {
    const db = getDb();
    await db.delete(userRoles).where(and(eq(userRoles.userId, userId), eq(userRoles.role, role as any)));
  }

  async getUserRoleData(userId: string, role: string): Promise<UserRoleRecord | undefined> {
    const db = getDb();
    const rows = await db.select().from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, role as any)));
    return rows[0];
  }

  async updateUserRoleData(userId: string, role: string, data: Partial<InsertUserRole>): Promise<UserRoleRecord> {
    const db = getDb();
    const rows = await db.update(userRoles)
      .set(data as any)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, role as any)))
      .returning();
    return rows[0];
  }

  // ── REVIEWS ─────────────────────────────────────────────────────────────────

  async createReview(data: InsertReview): Promise<Review> {
    const db = getDb();
    const rows = await db.insert(reviews).values(data as any).returning();
    return rows[0];
  }

  async getReviewsByUsername(username: string): Promise<Review[]> {
    const db = getDb();
    return await db.select().from(reviews)
      .where(eq(reviews.targetUsername, username))
      .orderBy(desc(reviews.createdAt));
  }

  async getReviewsByRide(rideId: string): Promise<Review[]> {
    const db = getDb();
    return await db.select().from(reviews)
      .where(eq(reviews.rideId, rideId));
  }

  async getAverageRating(username: string): Promise<number> {
    const db = getDb();
    const result = await db.select({
      avg: drizzleSql<number>`COALESCE(AVG(${reviews.rating}), 0)`
    }).from(reviews).where(eq(reviews.targetUsername, username));
    return Math.round((Number(result[0]?.avg ?? 0)) * 10) / 10;
  }

  async hasReviewedRide(rideId: string, authorUsername: string): Promise<boolean> {
    const db = getDb();
    const rows = await db.select().from(reviews)
      .where(and(eq(reviews.rideId, rideId), eq(reviews.authorUsername, authorUsername)));
    return rows.length > 0;
  }

  // ── PAYMENT METHODS ────────────────────────────────────────────────────────

  async getPaymentMethods(username: string): Promise<PaymentMethod[]> {
    const db = getDb();
    return await db.select().from(paymentMethods)
      .where(eq(paymentMethods.username, username))
      .orderBy(desc(paymentMethods.createdAt));
  }

  async addPaymentMethod(data: InsertPaymentMethod): Promise<PaymentMethod> {
    const db = getDb();
    // If setting as default, unset other defaults first
    if (data.isDefault === "true") {
      await db.update(paymentMethods)
        .set({ isDefault: "false" })
        .where(eq(paymentMethods.username, data.username));
    }
    const rows = await db.insert(paymentMethods).values(data as any).returning();
    return rows[0];
  }

  async removePaymentMethod(id: string, username: string): Promise<void> {
    const db = getDb();
    await db.delete(paymentMethods).where(and(eq(paymentMethods.id, id), eq(paymentMethods.username, username)));
  }

  async setDefaultPaymentMethod(id: string, username: string): Promise<void> {
    const db = getDb();
    // Unset all defaults
    await db.update(paymentMethods)
      .set({ isDefault: "false" })
      .where(eq(paymentMethods.username, username));
    // Set new default
    await db.update(paymentMethods)
      .set({ isDefault: "true" })
      .where(and(eq(paymentMethods.id, id), eq(paymentMethods.username, username)));
  }

  // ── USER PROFILE (público) ─────────────────────────────────────────────────

  async getUserProfile(username: string): Promise<{
    username: string;
    name: string | null;
    role: string | null;
    avatarUrl: string | null;
    bannerUrl: string | null;
    bio: string | null;
    roles: Array<{ role: string; businessName: string | null; createdAt: Date | null }>;
    averageRating: number;
    reviewCount: number;
  } | null> {
    const user = await this.getUserByUsername(username);
    if (!user) return null;
    const [roleRecords, avgRating, revs] = await Promise.all([
      this.getUserRoles(user.id),
      this.getAverageRating(username),
      this.getReviewsByUsername(username),
    ]);
    return {
      username: user.username,
      name: user.name,
      role: user.role,
      avatarUrl: user.avatarUrl,
      bannerUrl: user.bannerUrl,
      bio: user.bio,
      // Minimización: nunca exponer teléfono, placa, dirección del negocio ni
      // datos de contacto desde este endpoint público.
      roles: roleRecords.map((record) => ({
        role: String(record.role),
        businessName: record.businessName ?? null,
        createdAt: record.createdAt ?? null,
      })),
      averageRating: avgRating,
      reviewCount: revs.length,
    };
  }
}

export const storage = new DbStorage();
