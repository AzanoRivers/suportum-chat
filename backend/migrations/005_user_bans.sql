-- Bloqueo de usuarios (/ban, /unban): un usuario bloqueado no puede enviar mensajes en
-- ningun chat (general, directo ni Soporte), pero sigue pudiendo leer.
--
-- banned        1 = bloqueado. 0 = libre.
-- banned_until  fecha UTC en que vence el bloqueo. NULL con banned = 1 = permanente.
--               Un bloqueo vencido se trata como inexistente sin necesidad de limpiarlo.
-- banned_at / banned_by  cuando y quien (id del admin) lo aplico, solo para trazabilidad.
--
-- run_migrations trata "duplicate column name" como ya aplicado y salta el resto del script,
-- asi que las cuatro columnas se agregan una sola vez.
ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN banned_until TEXT DEFAULT NULL;
ALTER TABLE users ADD COLUMN banned_at TEXT DEFAULT NULL;
ALTER TABLE users ADD COLUMN banned_by TEXT DEFAULT NULL;
