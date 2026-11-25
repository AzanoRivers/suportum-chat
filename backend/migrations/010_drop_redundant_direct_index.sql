-- Quita idx_direct_chats_project (project_id, user_a, user_b): duplica el indice automatico de
-- UNIQUE (project_id, user_a, user_b) de la tabla direct_chats (migracion 008), que ya sirve toda busqueda por proyecto
-- y pareja. La 008 no se edita porque ya esta aplicada en bases existentes. Es idempotente.
--
-- run_migrations ejecuta todos los scripts en cada arranque: la 008 vuelve a emitir su CREATE INDEX IF NOT EXISTS y
-- esta migracion lo quita justo despues, asi que el estado final es siempre sin el indice redundante.
DROP INDEX IF EXISTS idx_direct_chats_project;
