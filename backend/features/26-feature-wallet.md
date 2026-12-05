# 26 - Wallet: libro de movimientos, pago de ordenes y estado "Completada y pagada" - Backend

> **Feature ID:** b26
> **Contraparte:** `frontend/features/27-feature-wallet-ui.md` (f27)
> **Dependencias:** b25 (payment_state, estimated_at, extra_details)
> **Origen:** pedido del usuario (2026-12-04), puntos 3.5 y 3.6. "Gestor" = rol `agent`.
> **Fuera de alcance (pendiente para despues):** sistema de puntuacion de clientes y gestores (3.7), basado en dinero recibido,
> tiempo gastado y satisfaccion del cliente. No se implementa ahora, pero el modelo debe permitirlo: guardar en el pago de la orden
> `created_by`, `created_at` y el monto, y no perder las fechas de la orden (`created_at`, asignacion, completada, pagada).

## 1. Modelo (migraciones nuevas, idempotentes, no editar anteriores)
Dinero SIEMPRE en enteros (unidades menores, p. ej. centavos), nunca floats.
```
wallet_entries(id TEXT PK, project_id TEXT NOT NULL, user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asset','liability')),   -- asset = Activo (entra dinero), liability = Pasivo (sale dinero)
  amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL,
  concept TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('order','admin')),
  order_id TEXT NULL, order_payment_id TEXT NULL, reversal_of TEXT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL)
order_payments(id TEXT PK, project_id TEXT NOT NULL, order_id TEXT NOT NULL,
  state TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL, note TEXT NULL,
  idempotency_key TEXT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL)
```
Indices: `wallet_entries(project_id, user_id, created_at)`, `(project_id, order_id)`, unico parcial en
`order_payments(project_id, idempotency_key)` y en `wallet_entries(reversal_of)`.
Los movimientos son INMUTABLES: no hay endpoints para editar ni borrar. Una correccion se hace con un contra-movimiento
(`reversal_of`). Saldo de una cuenta por moneda = suma de activos menos suma de pasivos.
Moneda: la de la orden (`details.currency`) o, si falta, la del proyecto (`settings.wallet_currency`, defecto `USD`). Una cuenta
puede tener saldo en mas de una moneda (el saldo se agrupa por moneda, sin convertir).

## 2. Estado de orden "Completada y pagada" (`settled`) y flujo de pago
- Nuevo estado de orden `settled`. `VALID_STATUSES` pasa a `pending, active, taken, completed, settled, cancelled`.
  `completed` DEJA de ser terminal: solo puede pasar a `settled` (solo admin). Terminales: `settled` y `cancelled`.
  Actualizar `validate_order_transition`, sus tests, `counts` del listado (clave `settled`) y filtros. `PATCH` con
  `status = settled` se RECHAZA (`400 VALIDATION_ERROR`): se llega solo por el endpoint de pago.
- `POST /api/v1/orders/{id}/payment` (solo admin) `{ state, amount, currency?, note? }` (`state` en `paid, partial, underpaid,
  overpaid`; `amount` obligatorio, entero positivo en unidades menores, tope 10^12; `Idempotency-Key` opcional):
  en UNA transaccion atomica:
  1. exige que la orden tenga `agent_id` (si no, `409 NO_AGENT`) y que no este `cancelled` ni `settled`;
  2. inserta `order_payments`;
  3. crea el ACTIVO del agente (`kind asset`, `source order`) por `amount`;
  4. si la orden tiene `client_id`, crea el PASIVO del cliente (`kind liability`) por `amount` (ordenes de invitado `api` sin
     cuenta: no hay movimiento de cliente);
  5. actualiza `orders.payment_state = state`;
  6. si `state = paid` y la orden esta `completed`, la pasa a `settled`; si `paid` y no esta completada, solo guarda el estado de
     pago (sin cambiar el estado de la orden);
  7. emite `order:updated` y `wallet:updated` a cada cuenta afectada.
  Pago `paid` repetido en una orden `settled` => `409 ALREADY_SETTLED`. Los pagos parciales pueden ser varios (cada uno con su
  monto); la respuesta incluye el total pagado hasta ahora.
- `state = voided` (anulado) por el endpoint: crea los contra-movimientos de todos los movimientos de esa orden aun no revertidos,
  deja `payment_state = voided` y, si estaba `settled`, NO cambia el estado de la orden (documentar). `held` (retenido): solo marca,
  sin movimiento. Ambos aceptan `amount` ausente.
- `GET /orders/{id}/payments` (staff) lista los pagos de la orden con su total.

## 3. Endpoints del wallet (`app/api/v1/wallet.py`, JWT, cualquier rol)
- `GET /wallet` => saldo propio por moneda `{ balances: [{currency, balance, assets, liabilities}], counts }`.
- `GET /wallet/entries` => movimientos PROPIOS con `kind`, `currency`, `order_id`, `q` (concepto), `from`/`to` (fechas), `sort`
  (`created`, `amount`), `dir`, `limit` (max 100), `offset`; devuelve `{ entries, total, limit, offset, totals }` (totales con los
  mismos filtros). Cada movimiento incluye el id y la referencia de la orden si existe.
- ADMIN: `GET /wallet/accounts` (cuentas del proyecto con saldos, filtros por rol y busqueda), `GET /wallet/entries?user_id=`
  (movimientos de otra cuenta; solo admin), y `POST /wallet/transfer` `{ user_id, kind, amount, currency, concept }` (solo admin;
  la cuenta destino debe ser del mismo proyecto y estar activa; `concept` obligatorio 1..200; tope 10^12; `Idempotency-Key`
  opcional; `source = admin`; registra `security_events` `wallet_transfer` con ids y monto, sin concepto).
- Para `client` y `agent` el wallet es SOLO lectura de lo propio. No hay endpoint de recarga: el boton del cliente esta
  deshabilitado en el frontend ("funcion deshabilitada").
- `project_id` siempre del JWT; el cliente nunca elige proyecto ni cuenta salvo el admin por `user_id` validado dentro del proyecto.
  Una cuenta ajena solicitada por un no admin responde `404 NOT_FOUND`, y por admin de otro proyecto tambien.
- Socket: evento `wallet:updated` (`{ user_id, balances }` sin datos de otros) al room de usuario de cada cuenta afectada.
  Verificar que ningun otro usuario lo recibe.

## 4. Tests
Saldo y movimientos tras pago `paid`, `partial`, `underpaid`, `overpaid`; atomicidad (si falla el segundo paso, no queda nada);
sin agente (409); cancelada o settled; orden de invitado (solo activo del agente); varios parciales y total; `voided` con
contra-movimientos exactos y una sola vez; `held` sin movimientos; idempotencia por `Idempotency-Key` (mismo cuerpo, mismo
resultado; distinto cuerpo, 409); transicion `completed -> settled` y `PATCH status=settled` rechazado; solo admin paga; client y
agent no ven cuentas ajenas ni hacen transfer (403/404); transfer del admin con destino de otro proyecto (404); montos invalidos
(0, negativo, decimal, enorme); filtros, orden y paginacion de movimientos con totales; inmutabilidad (no hay rutas PUT/DELETE
sobre movimientos); `wallet:updated` solo al dueno; aislamiento entre proyectos; test estatico de alcance para `wallet_entries`
y `order_payments`; `counts` con `settled`; seed con ordenes pagadas.

## 5. Reglas
Python 3.9, sin dependencias, sin em dash, sin `throw` de control de flujo, errores genericos, transacciones explicitas, solo bases
temporales, no tocar `.env`, la base real ni `uploads`, sin commit. Documentar en README, `/guide`, `/guide-ai`. "Decisiones" al final.
