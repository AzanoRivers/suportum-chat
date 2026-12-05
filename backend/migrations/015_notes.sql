-- skip-if: SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes'
-- b24: notas personales por cuenta (reordenables). Siempre se consultan por project_id y user_id.
CREATE TABLE IF NOT EXISTS notes (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL DEFAULT '',
    position    INTEGER NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_owner ON notes(project_id, user_id, position);
