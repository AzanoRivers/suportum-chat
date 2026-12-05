-- skip-if: SELECT 1 FROM pragma_table_info('notes') WHERE name = 'color'
-- b29: color opcional de cada nota (`#rrggbb` en minusculas, validado por la API). NULL = sin color: las notas existentes quedan asi.
-- Idempotencia: el `skip-if` de la primera linea evita repetir el ALTER en cada arranque.
ALTER TABLE notes ADD COLUMN color TEXT;
