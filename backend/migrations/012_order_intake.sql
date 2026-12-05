-- skip-if: SELECT 1 FROM pragma_table_info('orders') WHERE name = 'source'
-- b21: ingreso de ordenes desde sitios externos (server a server).
--
-- 1) project_server_keys: claves de servidor `sk_live_...` del comercio. Solo se guarda el sha256 y el prefijo visible.
-- 2) Reconstruccion de `orders`: SQLite no altera NOT NULL, asi que se crea orders_new, se copian las filas y se
--    intercambia. `client_id` pasa a admitir NULL (comprador sin cuenta) y se agregan source,
--    payment_id, external_order_id, customer_email, customer_name,
--    customer_external_id, idempotency_key e idempotency_hash. Las ordenes existentes (incluidas las sembradas) se
--    conservan con source = 'chat'.
--
-- Idempotencia: run_migrations corre todos los scripts en cada arranque. La primera linea es un `skip-if` que se
-- evalua antes de ejecutar: si orders ya tiene la columna `source`, el script no hace nada. Todo va en una sola
-- transaccion: si algo falla, no queda ni la tabla nueva ni la vieja a medias. Ninguna otra tabla referencia a orders.
BEGIN;

CREATE TABLE IF NOT EXISTS project_server_keys (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label        TEXT NOT NULL,
    key_prefix   TEXT NOT NULL,
    key_hash     TEXT NOT NULL UNIQUE,
    allowed_ips  TEXT,
    created_by   TEXT NOT NULL REFERENCES users(id),
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_used_at TEXT,
    revoked_at   TEXT
);

CREATE INDEX IF NOT EXISTS idx_server_keys_project ON project_server_keys(project_id, revoked_at);

DROP TABLE IF EXISTS orders_new;

CREATE TABLE orders_new (
    id                   TEXT PRIMARY KEY,
    project_id           TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    type                 TEXT NOT NULL,
    title                TEXT NOT NULL,
    details              TEXT,
    status               TEXT NOT NULL DEFAULT 'pending',
    client_id            TEXT REFERENCES users(id),
    agent_id             TEXT REFERENCES users(id),
    created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    source               TEXT NOT NULL DEFAULT 'chat',
    payment_id           TEXT,
    external_order_id    TEXT,
    customer_email       TEXT,
    customer_name        TEXT,
    customer_external_id TEXT,
    idempotency_key      TEXT,
    idempotency_hash     TEXT
);

INSERT INTO orders_new (id, project_id, type, title, details, status, client_id, agent_id, created_at, updated_at)
SELECT id, project_id, type, title, details, status, client_id, agent_id, created_at, updated_at FROM orders;

DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;

CREATE INDEX IF NOT EXISTS idx_orders_project ON orders(project_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_project_created ON orders(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_project_payment ON orders(project_id, payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_project_email ON orders(project_id, customer_email);
-- Unico parcial SOLO para reintentos explicitos (cabecera Idempotency-Key). payment_id NO es llave: lo trae el cliente.
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_idem ON orders(project_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

COMMIT;
