-- Aplicar primero en una base de QA seleccionada de forma explícita.
-- Migración aditiva: no renombra usuarios, no toca credenciales ni FK.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS public_handle text;
ALTER TABLE users ALTER COLUMN public_handle
  SET DEFAULT ('vn_' || replace(gen_random_uuid()::text, '-', ''));

CREATE UNIQUE INDEX IF NOT EXISTS users_public_handle_uidx
  ON users (public_handle)
  WHERE public_handle IS NOT NULL;

UPDATE users
   SET public_handle = 'vn_' || replace(gen_random_uuid()::text, '-', '')
 WHERE public_handle IS NULL AND deleted_at IS NULL;

COMMIT;
