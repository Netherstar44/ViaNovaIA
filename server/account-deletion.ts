import { sql } from "drizzle-orm";
import type { getDb } from "./storage.js";

type Db = ReturnType<typeof getDb>;
type Account = { id: string; username: string; password: string; version: string };

export async function accountForDeletion(db: Db, actor: Pick<Account, "id" | "username">) {
  // xmin cambia si la fila se actualiza mientras se comprueba la contraseña.
  const result = await db.execute<Account>(sql`
    SELECT id, username, password, xmin::text AS version
    FROM users
    WHERE id = ${actor.id} AND username = ${actor.username} AND deleted_at IS NULL
  `);
  return result.rows[0];
}

export async function deleteAccount(db: Db, account: Omit<Account, "password">): Promise<boolean> {
  // En Neon HTTP batch ejecuta ambas sentencias en una única transacción.
  // DO no recibe parámetros. Pasamos solo el ID bloqueado mediante un ajuste
  // local a la transacción, sobrescrito incluso cuando la fila ya no coincide.
  const [lock] = await db.batch([
    db.execute<{ matched: boolean }>(sql`
      SELECT set_config('vianova.closing_account', COALESCE((
        SELECT id FROM users
        WHERE id = ${account.id} AND username = ${account.username}
          AND xmin::text = ${account.version} AND deleted_at IS NULL
        FOR UPDATE
      ), ''), true) <> '' AS matched
    `),
    db.execute(sql`
      DO $close_account$
      DECLARE
        subject record;
      BEGIN
        IF current_setting('vianova.closing_account') = '' THEN RETURN; END IF;
        SELECT id, username INTO STRICT subject FROM users
          WHERE id = current_setting('vianova.closing_account');

        -- Algunos esquemas se crean al primer uso. Solo se omiten tablas
        -- ausentes. Cualquier fallo de integridad o permisos revierte la baja.
        IF to_regclass('social_messages') IS NOT NULL THEN
          DELETE FROM social_messages WHERE sender_username = subject.username OR recipient_username = subject.username;
        END IF;
        IF to_regclass('social_likes') IS NOT NULL THEN
          DELETE FROM social_likes WHERE user_id = subject.id;
        END IF;
        IF to_regclass('social_comments') IS NOT NULL THEN
          DELETE FROM social_comments WHERE user_id = subject.id;
        END IF;
        IF to_regclass('social_posts') IS NOT NULL THEN
          DELETE FROM social_posts WHERE user_id = subject.id;
        END IF;
        IF to_regclass('social_followers') IS NOT NULL THEN
          DELETE FROM social_followers WHERE follower_id = subject.id OR following_id = subject.id;
        END IF;
        IF to_regclass('social_blocks') IS NOT NULL THEN
          DELETE FROM social_blocks WHERE blocker_id = subject.id OR blocked_id = subject.id;
        END IF;
        IF to_regclass('social_reports') IS NOT NULL THEN
          DELETE FROM social_reports WHERE reporter_id = subject.id OR reported_id = subject.id;
        END IF;
        IF to_regclass('notifications') IS NOT NULL THEN
          DELETE FROM notifications WHERE provider_username = subject.username OR traveler_username = subject.username;
        END IF;
        IF to_regclass('reviews') IS NOT NULL THEN
          DELETE FROM reviews WHERE author_username = subject.username OR target_username = subject.username;
        END IF;
        IF to_regclass('payment_methods') IS NOT NULL THEN
          DELETE FROM payment_methods WHERE username = subject.username;
        END IF;
        IF to_regclass('password_reset_tokens') IS NOT NULL THEN
          DELETE FROM password_reset_tokens WHERE user_id = subject.id;
        END IF;
        IF to_regclass('user_roles') IS NOT NULL THEN
          DELETE FROM user_roles WHERE user_id = subject.id;
        END IF;
        IF to_regclass('chat_messages') IS NOT NULL THEN
          DELETE FROM chat_messages WHERE user_id = subject.id;
        END IF;
        IF to_regclass('conversations') IS NOT NULL THEN
          IF to_regclass('messages') IS NOT NULL THEN
            DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id = subject.id);
          END IF;
          DELETE FROM conversations WHERE user_id = subject.id;
        END IF;
        IF to_regclass('media') IS NOT NULL THEN
          DELETE FROM media WHERE user_id = subject.id;
        END IF;
        IF to_regclass('rides') IS NOT NULL THEN
          UPDATE rides SET traveler_username = 'Cuenta eliminada' WHERE traveler_username = subject.username;
          UPDATE rides SET taxi_username = 'Cuenta eliminada' WHERE taxi_username = subject.username;
        END IF;

        DELETE FROM users WHERE id = subject.id AND username = subject.username;
        IF NOT FOUND THEN RAISE EXCEPTION 'Baja incompleta'; END IF;
      END;
      $close_account$
    `),
  ]);
  return lock.rows[0]?.matched === true;
}
