-- skip-if: SELECT 1 FROM pragma_table_info('account_creations') WHERE name = 'id' AND upper(type) = 'TEXT'
-- Reconstruye account_creations con `id TEXT PRIMARY KEY` (uuid, como el resto de PK del proyecto) en lugar del
-- `INTEGER PRIMARY KEY AUTOINCREMENT` de la 009, que ya esta aplicada en bases existentes y por eso no se edita.
--
-- Idempotencia: run_migrations corre todos los scripts en cada arranque. La primera linea es un `skip-if` que el
-- runner evalua antes de ejecutar: si la tabla ya tiene id TEXT, esta migracion no hace nada. En una base fresca la 009
-- crea la tabla vieja y esta la reconstruye (vacia); en una base ya migrada conserva las filas con un id nuevo
-- (lower(hex(randomblob(16))), 32 hex como uuid4().hex). Las filas son datos de limite que se purgan a 7 dias.
DROP TABLE IF EXISTS account_creations_new;

CREATE TABLE account_creations_new (
    id          TEXT PRIMARY KEY,
    ip          TEXT NOT NULL,
    project_id  TEXT,
    user_id     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO account_creations_new (id, ip, project_id, user_id, created_at)
SELECT lower(hex(randomblob(16))), ip, project_id, user_id, created_at FROM account_creations;

DROP TABLE account_creations;
ALTER TABLE account_creations_new RENAME TO account_creations;

CREATE INDEX IF NOT EXISTS idx_account_creations_ip_created ON account_creations(ip, created_at);
CREATE INDEX IF NOT EXISTS idx_account_creations_created ON account_creations(created_at);
