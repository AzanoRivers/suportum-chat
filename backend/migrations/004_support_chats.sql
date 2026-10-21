-- Chats de Soporte sobre la tabla tickets.
--
-- IMPORTANTE: el ALTER va primero a proposito. run_migrations ejecuta todos los scripts
-- en cada arranque y trata "duplicate column name" como ya aplicado, saltando el resto
-- del script. Asi el backfill de abajo corre una sola vez.

-- Fecha de la primera respuesta del staff (agent/admin). NULL = pendiente de respuesta.
ALTER TABLE tickets ADD COLUMN staff_replied_at TEXT DEFAULT NULL;

UPDATE tickets
SET staff_replied_at = (
    SELECT MIN(m.created_at)
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.room_id = 'ticket:' || tickets.id
      AND m.sender_id != tickets.client_id
      AND u.role IN ('agent', 'admin')
);

-- Estados anteriores a los nuevos
UPDATE tickets SET status = 'processing' WHERE status = 'in_progress';
UPDATE tickets SET status = 'pending' WHERE status = 'open' AND staff_replied_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tickets_client ON tickets(project_id, client_id, status);
