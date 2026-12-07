-- skip-if: SELECT 1 FROM pragma_table_info('users') WHERE name = 'preferences'
-- b37: preferencias de cuenta de cada usuario (JSON; hoy solo `theme`, el tema personal que manda sobre el del proyecto).
-- Los usuarios existentes quedan con '{}' (sin preferencias). No reconstruye `users` ni toca datos existentes.
-- Idempotencia: el `skip-if` de la primera linea evita repetir el ALTER en cada arranque.
ALTER TABLE users ADD COLUMN preferences TEXT NOT NULL DEFAULT '{}';
