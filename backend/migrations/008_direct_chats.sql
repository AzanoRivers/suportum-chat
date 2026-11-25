-- Buzon de chats directos (feature 18).
--
-- Hasta ahora un directo era solo el texto `direct:<a>:<b>` en messages.room_id. Esta migracion agrega la
-- conversacion como entidad: una fila por pareja (`direct_chats`) y una por participante (`direct_chat_members`,
-- con el estado personal de cada uno: oculto, ultima lectura y no leidos). Los mensajes siguen en `messages` con el
-- mismo room_id `direct:<min>:<max>`, asi el historial existente se conserva.
--
-- Todo es idempotente (run_migrations corre todos los scripts en cada arranque): CREATE ... IF NOT EXISTS e
-- INSERT OR IGNORE contra las dos UNIQUE de abajo.
--
-- Sin clave foranea a users a proposito: las cuentas solo se desactivan (soft delete) y el chat debe poder
-- mostrarlas igual. Cae junto con el proyecto (ON DELETE CASCADE).
--
-- user_a < user_b (orden de texto): una sola conversacion por pareja, sin importar quien la abrio.
-- last_message_preview: texto truncado a 80 caracteres. NULL si el ultimo mensaje es solo una imagen
--   (la interfaz lo rotula con last_message_type). Las marcas de sistema (cerrar y reabrir) no cuentan.
-- status: 'open' | 'closed'. Cerrado es solo lectura hasta que el staff lo reabre.
CREATE TABLE IF NOT EXISTS direct_chats (
    id                      TEXT PRIMARY KEY,
    project_id              TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_a                  TEXT NOT NULL,
    user_b                  TEXT NOT NULL,
    room_id                 TEXT NOT NULL,
    opened_by               TEXT NOT NULL,
    status                  TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    closed_by               TEXT DEFAULT NULL,
    closed_at               TEXT DEFAULT NULL,
    created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_message_at         TEXT DEFAULT NULL,
    last_message_sender_id  TEXT DEFAULT NULL,
    last_message_preview    TEXT DEFAULT NULL,
    last_message_type       TEXT DEFAULT NULL,
    UNIQUE (project_id, room_id),
    UNIQUE (project_id, user_a, user_b),
    CHECK (user_a < user_b)
);

CREATE TABLE IF NOT EXISTS direct_chat_members (
    chat_id       TEXT NOT NULL REFERENCES direct_chats(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL,
    hidden_at     TEXT DEFAULT NULL,
    last_read_at  TEXT DEFAULT NULL,
    unread_count  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, user_id)
);

-- Listar el Buzon de una persona: sus filas de miembro, y la purga por estado y fecha.
CREATE INDEX IF NOT EXISTS idx_direct_members_user  ON direct_chat_members(user_id, chat_id);
CREATE INDEX IF NOT EXISTS idx_direct_chats_project ON direct_chats(project_id, user_a, user_b);
CREATE INDEX IF NOT EXISTS idx_direct_chats_purge   ON direct_chats(project_id, status, closed_at);

-- Backfill: una conversacion por cada sala `direct:%` que ya tiene mensajes y cuyo par existe como usuarios del
-- proyecto. Se ignoran las salas con ids fuera de orden (no canonicas) o de cuentas que no existen.
--   opened_by: el primer remitente que sea staff y participante; si no hay, el primer remitente participante.
--   last_message_*: el ultimo mensaje que no es de sistema.
INSERT OR IGNORE INTO direct_chats
    (id, project_id, user_a, user_b, room_id, opened_by, status, created_at,
     last_message_at, last_message_sender_id, last_message_preview, last_message_type)
SELECT
    lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-'
          || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
    r.project_id, r.ua, r.ub, r.room_id,
    COALESCE(
        (SELECT m2.sender_id FROM messages m2 JOIN users u2 ON u2.id = m2.sender_id
          WHERE m2.project_id = r.project_id AND m2.room_id = r.room_id AND m2.sender_id IN (r.ua, r.ub)
            AND u2.role IN ('agent', 'admin')
          ORDER BY m2.created_at, m2.id LIMIT 1),
        (SELECT m3.sender_id FROM messages m3
          WHERE m3.project_id = r.project_id AND m3.room_id = r.room_id AND m3.sender_id IN (r.ua, r.ub)
          ORDER BY m3.created_at, m3.id LIMIT 1),
        r.ua
    ),
    'open',
    r.first_at,
    COALESCE(
        (SELECT m4.created_at FROM messages m4
          WHERE m4.project_id = r.project_id AND m4.room_id = r.room_id AND m4.content_type != 'system'
          ORDER BY m4.created_at DESC, m4.id DESC LIMIT 1),
        r.last_at
    ),
    (SELECT m5.sender_id FROM messages m5
      WHERE m5.project_id = r.project_id AND m5.room_id = r.room_id AND m5.content_type != 'system'
      ORDER BY m5.created_at DESC, m5.id DESC LIMIT 1),
    (SELECT CASE WHEN m6.content_type = 'image' THEN NULL ELSE substr(m6.content, 1, 80) END FROM messages m6
      WHERE m6.project_id = r.project_id AND m6.room_id = r.room_id AND m6.content_type != 'system'
      ORDER BY m6.created_at DESC, m6.id DESC LIMIT 1),
    (SELECT m7.content_type FROM messages m7
      WHERE m7.project_id = r.project_id AND m7.room_id = r.room_id AND m7.content_type != 'system'
      ORDER BY m7.created_at DESC, m7.id DESC LIMIT 1)
FROM (
    SELECT
        g.project_id AS project_id,
        g.room_id AS room_id,
        substr(g.room_id, 8, instr(substr(g.room_id, 8), ':') - 1) AS ua,
        substr(g.room_id, 8 + instr(substr(g.room_id, 8), ':')) AS ub,
        g.first_at AS first_at,
        g.last_at AS last_at
    FROM (
        SELECT project_id, room_id, MIN(created_at) AS first_at, MAX(created_at) AS last_at
        FROM messages
        WHERE room_id LIKE 'direct:%'
        GROUP BY project_id, room_id
    ) g
) r
WHERE instr(substr(r.room_id, 8), ':') > 1
  AND r.ua < r.ub
  AND r.room_id = 'direct:' || r.ua || ':' || r.ub
  AND instr(r.ub, ':') = 0
  AND EXISTS (SELECT 1 FROM users ua WHERE ua.id = r.ua AND ua.project_id = r.project_id)
  AND EXISTS (SELECT 1 FROM users ub WHERE ub.id = r.ub AND ub.project_id = r.project_id);

-- Los dos participantes de cada conversacion, sin ocultar y con 0 no leidos. Si ya existen no se tocan.
INSERT OR IGNORE INTO direct_chat_members (chat_id, user_id)
SELECT c.id, c.user_a FROM direct_chats c;

INSERT OR IGNORE INTO direct_chat_members (chat_id, user_id)
SELECT c.id, c.user_b FROM direct_chats c;
