-- b22: indices para el listado de ordenes paginado en el servidor (GET /orders).
-- Idempotente (IF NOT EXISTS). No reemplaza los de 012: solo agrega los que el listado necesita.
CREATE INDEX IF NOT EXISTS idx_orders_project_status_updated ON orders(project_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_orders_project_updated ON orders(project_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_orders_project_client_updated ON orders(project_id, client_id, updated_at);
