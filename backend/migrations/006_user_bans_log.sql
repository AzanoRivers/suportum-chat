-- Historial de bloqueos (/ban, /unban, y los botones de la pantalla Usuarios).
--
-- Solo se agregan filas, nunca se editan ni se borran. El estado ACTUAL del bloqueo sigue en las columnas
-- banned* de users (una consulta simple al enviar un mensaje); esta tabla es el registro de lo que paso.
--
-- Sin clave foranea a users a proposito: si una cuenta se borra o se anonimiza algun dia, su historial no
-- se va con ella. Por eso se guardan copias del correo y del nombre de usuario del momento (pueden cambiar:
-- un admin puede editar el correo). El historial de una persona se busca por user_id O por correo.
-- Cae junto con el proyecto (ON DELETE CASCADE), igual que el resto de las tablas.
--
-- action  'ban' | 'unban'. Un bloqueo que vence solo no genera evento: se deduce de `until` al leer.
-- until   vencimiento (UTC) de un 'ban'. NULL = permanente (y siempre NULL en un 'unban').
-- source  'command' (/ban, /unban en un chat) | 'users_screen' (pantalla Usuarios).
CREATE TABLE IF NOT EXISTS user_bans_log (
    id              TEXT PRIMARY KEY,
    project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id         TEXT NOT NULL,
    email           TEXT NOT NULL,
    username        TEXT NOT NULL,
    action          TEXT NOT NULL CHECK (action IN ('ban', 'unban')),
    until           TEXT DEFAULT NULL,
    actor_id        TEXT NOT NULL,
    actor_username  TEXT NOT NULL,
    source          TEXT NOT NULL CHECK (source IN ('command', 'users_screen')),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_user_bans_log_user  ON user_bans_log(project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_user_bans_log_email ON user_bans_log(project_id, email);
