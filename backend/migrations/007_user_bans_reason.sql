-- Motivo del bloqueo (obligatorio al bloquear, ver app/core/bans.py). Va en su propia migracion porque la 006 ya se
-- aplico en algunas bases sin esta columna, y CREATE TABLE IF NOT EXISTS no agrega columnas a una tabla existente.
--
-- run_migrations trata "duplicate column name" como ya aplicado, asi que correr esto de nuevo es inofensivo.
-- reason  motivo de un 'ban' (max 200 caracteres). NULL en un 'unban' y en los bloqueos anteriores a esta columna.
ALTER TABLE user_bans_log ADD COLUMN reason TEXT DEFAULT NULL;
