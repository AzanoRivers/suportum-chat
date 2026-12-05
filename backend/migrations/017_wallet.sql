-- skip-if: SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'wallet_entries'
-- b26: wallet (libro de movimientos) y pagos de ordenes. Dinero SIEMPRE en enteros (unidades menores), nunca floats.
-- Los movimientos son INMUTABLES: la app no tiene rutas para editarlos ni borrarlos. Una correccion es un contra-movimiento
-- (`reversal_of`). Sin claves foraneas a orders ni users a proposito: el libro conserva su historia aunque se borre la orden.
-- Idempotencia: el `skip-if` de la primera linea evita repetir el script en cada arranque; el resto usa IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS wallet_entries (
    id                TEXT PRIMARY KEY,
    project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id           TEXT NOT NULL,
    kind              TEXT NOT NULL CHECK (kind IN ('asset', 'liability')),
    amount            INTEGER NOT NULL CHECK (amount > 0),
    currency          TEXT NOT NULL,
    concept           TEXT NOT NULL,
    source            TEXT NOT NULL CHECK (source IN ('order', 'admin')),
    order_id          TEXT,
    order_payment_id  TEXT,
    reversal_of       TEXT,
    idempotency_key   TEXT,
    created_by        TEXT NOT NULL,
    created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_payments (
    id               TEXT PRIMARY KEY,
    project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    order_id         TEXT NOT NULL,
    state            TEXT NOT NULL,
    amount           INTEGER NOT NULL,
    currency         TEXT NOT NULL,
    note             TEXT,
    idempotency_key  TEXT,
    created_by       TEXT NOT NULL,
    created_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_entries_owner ON wallet_entries(project_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wallet_entries_order ON wallet_entries(project_id, order_id);
CREATE INDEX IF NOT EXISTS idx_order_payments_order ON order_payments(project_id, order_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_payments_idempotency
    ON order_payments(project_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_entries_idempotency
    ON wallet_entries(project_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
-- Un movimiento solo se revierte una vez
CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_entries_reversal
    ON wallet_entries(reversal_of) WHERE reversal_of IS NOT NULL;
