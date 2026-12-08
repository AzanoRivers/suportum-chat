-- skip-if: SELECT 1 FROM pragma_table_info('wallet_entries') WHERE name = 'operation'
-- b30: operaciones del admin en el wallet (recargar, enviar, retirar). No reconstruye `wallet_entries` ni toca datos existentes:
-- solo agrega columnas NULL (los movimientos viejos, ajustes del admin y pagos de ordenes, quedan con operation NULL).
--   operation       : topup, send_out, send_in, withdraw_out, withdraw_in.
--   transfer_id     : mismo valor en los dos movimientos de un envio o retiro.
--   counterparty_id : id de la otra cuenta (en topup es el propio admin).
-- Idempotencia (b39): `executescript` no es atomico, asi que cada sentencia lleva su propio `skip-if` y el runner
-- (app/database.py) omite o ejecuta cada bloque por separado. Si el proceso muere tras la primera columna, el siguiente
-- arranque agrega las demas. El resultado final es el mismo que con el script anterior.
ALTER TABLE wallet_entries ADD COLUMN operation TEXT;
-- skip-if: SELECT 1 FROM pragma_table_info('wallet_entries') WHERE name = 'transfer_id'
ALTER TABLE wallet_entries ADD COLUMN transfer_id TEXT;
-- skip-if: SELECT 1 FROM pragma_table_info('wallet_entries') WHERE name = 'counterparty_id'
ALTER TABLE wallet_entries ADD COLUMN counterparty_id TEXT;
-- skip-if: SELECT 1 FROM pragma_index_list('wallet_entries') WHERE name = 'idx_wallet_entries_transfer'
CREATE INDEX IF NOT EXISTS idx_wallet_entries_transfer ON wallet_entries(project_id, transfer_id);
