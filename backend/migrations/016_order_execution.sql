-- skip-if: SELECT 1 FROM pragma_table_info('orders') WHERE name = 'payment_state'
-- b25: ejecucion de la orden. No reconstruye `orders` ni toca datos existentes: solo agrega columnas NULL.
--   estimated_at  : fecha y hora ESTIMADA de entrega (ISO 8601 UTC). Distinta de details.due_at (limite del comercio).
--   payment_state : estado de pago INTERNO (paid, partial, voided, underpaid, overpaid, held). Solo staff lo ve.
--   extra_details : JSON con la lista de { label, value } editable por todos. Texto plano.
-- Idempotencia: el `skip-if` de la primera linea evita repetir los ALTER en cada arranque.
ALTER TABLE orders ADD COLUMN estimated_at TEXT;
ALTER TABLE orders ADD COLUMN payment_state TEXT;
ALTER TABLE orders ADD COLUMN extra_details TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_project_payment_state ON orders(project_id, payment_state);
