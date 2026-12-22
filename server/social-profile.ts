import type { NeonQueryFunction } from "@neondatabase/serverless";
import { databaseTimestampToIso } from "./time.js";

export interface SocialProfileRow {
  username: string;
  name: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  bio: string | null;
  role: string;
  createdAt: string | Date | null;
  contactEmail: string | null;
  contactPhone: string | null;
  contactWebsite: string | null;
  contactVisibility: string | null;
  postsCount: number;
  followers: number;
  following: number;
  isFollowing: boolean;
  isBlocked: boolean;
  isBlockedBy: boolean;
}

// Una lectura, una instantánea: no se encadenan consultas de conteo y relación
// por HTTP ni se pueden mezclar estados de bloqueo/contacto de instantes distintos.
export async function readSocialProfile(
  sql: NeonQueryFunction<false, false>,
  username: string,
  viewer: string,
): Promise<SocialProfileRow | undefined> {
  const [profile] = await sql`
    SELECT
      u.username,
      u.name,
      u.avatar_url AS "avatarUrl",
      u.banner_url AS "bannerUrl",
      u.bio,
      u.role,
      u.created_at AS "createdAt",
      u.contact_email AS "contactEmail",
      u.contact_phone AS "contactPhone",
      u.contact_website AS "contactWebsite",
      u.contact_visibility AS "contactVisibility",
      (SELECT COUNT(*)::int FROM social_posts sp WHERE sp.username = u.username) AS "postsCount",
      (SELECT COUNT(*)::int FROM social_followers f WHERE f.following_id = u.id) AS followers,
      (SELECT COUNT(*)::int FROM social_followers f WHERE f.follower_id = u.id) AS following,
      EXISTS (
        SELECT 1 FROM social_followers f WHERE f.follower_id = v.id AND f.following_id = u.id
      ) AS "isFollowing",
      EXISTS (
        SELECT 1 FROM social_blocks b WHERE b.blocker_id = v.id AND b.blocked_id = u.id
      ) AS "isBlocked",
      EXISTS (
        SELECT 1 FROM social_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = v.id
      ) AS "isBlockedBy"
    FROM users u
    LEFT JOIN users v ON v.username = NULLIF(${viewer}, '')
    WHERE u.username = ${username} AND u.deleted_at IS NULL
    LIMIT 1
  `;
  return profile as SocialProfileRow | undefined;
}

export function socialProfileResponse(profile: SocialProfileRow, viewer: string) {
  const { contactEmail, contactPhone, contactWebsite, ...publicProfile } = profile;
  const visibility = String(profile.contactVisibility || "private").toLowerCase();
  const canViewContact =
    !profile.isBlocked &&
    !profile.isBlockedBy &&
    ((viewer && viewer === profile.username) || visibility === "public" || (visibility === "followers" && profile.isFollowing));
  return {
    ...publicProfile,
    createdAt: databaseTimestampToIso(profile.createdAt),
    contactVisibility: visibility,
    contact: canViewContact && (contactEmail || contactPhone || contactWebsite)
      ? { email: contactEmail || null, phone: contactPhone || null, website: contactWebsite || null }
      : null,
  };
}
