-- Ejecutar fuera de una transacción y solo después de revisar el esquema destino.
-- La PK (follower_id, following_id) ya cubre las búsquedas por follower_id.
-- Este índice cubre el conteo en dirección inversa, sin bloquear escrituras.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_social_followers_following
  ON public.social_followers (following_id);
