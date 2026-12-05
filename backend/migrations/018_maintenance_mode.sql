-- skip-if: SELECT 1 FROM pragma_table_info('projects') WHERE name = 'sessions_valid_after'
-- b27: modo mantenimiento del proyecto. Solo agrega columnas con valor por defecto: los proyectos existentes quedan sin mantenimiento.
--   maintenance_enabled : 1 = client y agent no pueden entrar (el admin si).
--   maintenance_message : texto opcional del admin (max 200), visible en la pagina de mantenimiento. NULL si no hay.
--   sessions_valid_after: epoch en segundos. Un token de rol no admin con `iat` menor a este valor esta vencido.
-- Idempotencia: el `skip-if` de la primera linea evita repetir los ALTER en cada arranque.
ALTER TABLE projects ADD COLUMN maintenance_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN maintenance_message TEXT;
ALTER TABLE projects ADD COLUMN sessions_valid_after INTEGER NOT NULL DEFAULT 0;
