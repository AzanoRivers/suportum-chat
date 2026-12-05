-- skip-if: SELECT 1 FROM pragma_table_info('projects') WHERE name = 'enforce_domain'
-- b23 T4: politica de dominio por proyecto. 1 = valida y enlaza el dominio (comportamiento previo), 0 = solo vale la api_key.
-- Idempotente: el skip-if evita repetir el ALTER en cada arranque. Los proyectos existentes quedan en 1.
ALTER TABLE projects ADD COLUMN enforce_domain INTEGER NOT NULL DEFAULT 1;
