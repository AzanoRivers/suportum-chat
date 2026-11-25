-- Proteccion del registro de cuentas (extension b07, seccion 10).
--
-- account_creations: una fila por cuenta creada CON EXITO por POST /auth/register (misma transaccion que el INSERT
--   de users). Es la fuente de los limites por IP (hora y minuto), del limite global por minuto y del interruptor
--   de circuito (cuentas creadas en los ultimos 60 min). `ip` sale de _extract_client_ip. `id` autoincremental
--   porque no se expone fuera del servidor. `created_at` usa el formato de SQLite 'YYYY-MM-DD HH:MM:SS' (UTC).
--
-- security_events: registro de eventos de seguridad para un monitor futuro (no hay endpoint de lectura todavia).
--   kind: REGISTRATION_CIRCUIT_OPEN | REGISTRATION_RATE_LIMITED | CAPTCHA_ABUSE.
--   severity: 'info' | 'warning' | 'critical'. resolved_at: se completa cuando el evento se cierra (circuito).
--   payload: JSON con el detalle del evento.
--
-- Idempotente: CREATE ... IF NOT EXISTS (run_migrations corre todos los scripts en cada arranque).
CREATE TABLE IF NOT EXISTS account_creations (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ip          TEXT NOT NULL,
    project_id  TEXT,
    user_id     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_account_creations_ip_created ON account_creations(ip, created_at);
CREATE INDEX IF NOT EXISTS idx_account_creations_created ON account_creations(created_at);

CREATE TABLE IF NOT EXISTS security_events (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    severity    TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT,
    project_id  TEXT,
    ip          TEXT,
    payload     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_events_kind_created ON security_events(kind, created_at);
CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(created_at);
