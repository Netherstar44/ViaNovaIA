import { Router, type Request, type Response } from "express";
import { neon } from "@neondatabase/serverless";
import { publicDisplayName } from "../account-names.js";
import { publicReadLimiter } from "../rate-limits.js";
import { optionalAuth, requireAuth, type AuthUser } from "../security.js";

const HANDLE = /^vn_[0-9a-f]{32}$/;
type SessionRequest = Request & { user?: AuthUser };
type PublicProfileRow = { publicHandle: string; name: string | null };

export interface PublicProfileDirectory {
  own(viewerId: string): Promise<string | null>;
  profile(publicHandle: string, viewerId?: string): Promise<PublicProfileRow | null>;
}

function sqlClient() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Public profile directory unavailable");
  return neon(url);
}

export const databasePublicProfileDirectory: PublicProfileDirectory = {
  async own(viewerId) {
    const sql = sqlClient();
    const [row] = await sql`
      SELECT public_handle AS "publicHandle"
      FROM users
      WHERE id = ${viewerId} AND deleted_at IS NULL
      LIMIT 1
    `;
    return row?.publicHandle ?? null;
  },

  async profile(publicHandle, viewerId) {
    const sql = sqlClient();
    const viewer = viewerId ?? null;
    const [row] = await sql`
      SELECT u.public_handle AS "publicHandle", u.name
      FROM users u
      WHERE u.public_handle = ${publicHandle} AND u.deleted_at IS NULL
        AND (
          ${viewer}::varchar IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM social_blocks b
            WHERE (b.blocker_id = ${viewer} AND b.blocked_id = u.id)
               OR (b.blocker_id = u.id AND b.blocked_id = ${viewer})
          )
        )
      LIMIT 1
    `;
    return row ? { publicHandle: row.publicHandle, name: row.name } : null;
  },
};

function notFound(res: Response) {
  return res.status(404).json({ message: "Perfil no disponible" });
}

export function createPublicProfilesRouter(
  directory: PublicProfileDirectory = databasePublicProfileDirectory,
  enabled = () => process.env.PUBLIC_PROFILE_HANDLES_ENABLED === "true",
) {
  const router = Router();

  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.set("X-Robots-Tag", "noindex");
    if (!enabled()) return notFound(res);
    next();
  });

  router.get("/me/handle", publicReadLimiter, requireAuth, async (req: SessionRequest, res) => {
    try {
      const handle = await directory.own(req.user!.id);
      if (!handle || !HANDLE.test(handle)) return notFound(res);
      return res.json({ handle });
    } catch {
      return res.status(503).json({ message: "Directorio temporalmente no disponible" });
    }
  });

  router.get("/profiles/:handle", publicReadLimiter, optionalAuth, async (req: SessionRequest, res) => {
    const handle = req.params.handle;
    if (!HANDLE.test(handle)) return notFound(res);
    try {
      const row = await directory.profile(handle, req.user?.id);
      if (!row || row.publicHandle !== handle) return notFound(res);
      // No propagar la fila: el contrato público no incluye login, contacto ni ID interno.
      return res.json({ profile: { handle, displayName: publicDisplayName(row.name, "Perfil de ViaNova") } });
    } catch {
      return res.status(503).json({ message: "Directorio temporalmente no disponible" });
    }
  });

  return router;
}
