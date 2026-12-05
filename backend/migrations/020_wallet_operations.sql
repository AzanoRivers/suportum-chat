-- skip-if: SELECT 1 FROM pragma_table_info('wallet_entries') WHERE name = 'operation'
-- b30: operaciones del admin en el wallet (recargar, enviar, retirar). No reconstruye `wallet_entries` ni toca datos existentes:
-- solo agrega columnas NULL (los movimientos viejos, ajustes del admin y pagos de ordenes, quedan con operation NULL).
--   operation       : topup, send_out, send_in, withdraw_out, withdraw_in.
--   transfer_id     : mismo valor en los dos movimientos de un envio o retiro.
--   counterparty_id : id de la otra cuenta (en topup es el propio admin).
-- Idempotencia: el `skip-if` de la primera linea evita repetir los ALTER en cada arranque.
ALTER TABLE wallet_entries ADD COLUMN operation TEXT;
ALTER TABLE wallet_entries ADD COLUMN transfer_id TEXT;
ALTER TABLE wallet_entries ADD COLUMN counterparty_id TEXT;
CREATE INDEX IF NOT EXISTS idx_wallet_entries_transfer ON wallet_entries(project_id, transfer_id);
