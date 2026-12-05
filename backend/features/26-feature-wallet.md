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

## Empalme con b25 (estado de pago de la orden)
- `orders.payment_state` ya existe (migracion 016). El endpoint de pago de esta feature es el UNICO camino que lo fija a `paid`,
  `partial`, `underpaid` y `overpaid`; el PATCH del admin de b25 solo admite `voided` y `held`.
- Reglas heredadas: el client NUNCA recibe `payment_state` (respuesta, evento ni filtro). Para armar la orden usar
  `app.api.v1.orders._row_to_order(row, include_payment_state=...)` y `_view_for_role(row, role)`; el evento `order:updated` al room
  `orders:board` (solo staff) va con `include_payment_state=True`. El endpoint de pago debe ser solo admin.

## Decisiones (implementacion backend)
- Migracion `017_wallet.sql` (`skip-if` sobre `sqlite_master` por `wallet_entries`, el resto con `IF NOT EXISTS`). Sin claves foraneas a `orders` ni `users`
  (solo `project_id` a `projects`): el libro conserva su historia si se borra una orden. Indices extra a los pedidos: unico parcial
  `(project_id, idempotency_key)` en `wallet_entries` (para `transfer`) y `idempotency_key` como columna de `wallet_entries`.
- Atomicidad: la conexion compartida de la app no puede garantizar una transaccion (otra peticion puede hacer `commit` a mitad).
  `core/wallet.run_transaction` abre una conexion propia, toma un candado por bucle de eventos y corre `BEGIN IMMEDIATE`: o confirma todo
  o hace `ROLLBACK`. Un fallo inesperado responde `500 INTERNAL_ERROR` sin dejar nada. El doble pago en paralelo da un `201` y un `409`.
- Idempotencia sin columna de huella: se compara el cuerpo normalizado con lo guardado (`order_id`, `state`, `amount`, `note`; en
  `transfer` usuario, tipo, monto, moneda y concepto). Misma clave y mismo cuerpo: `200` con `duplicate: true` y sin movimientos ni eventos
  nuevos; otro cuerpo: `409 IDEMPOTENCY_CONFLICT`. La clave es por proyecto.
- Moneda de un pago: la de pagos previos de la orden, si no `details.currency`, si no la enviada, si no `settings.wallet_currency`, si no `USD`.
  Enviar una moneda distinta de la ya fijada es `400 VALIDATION_ERROR`.
- `paid` en una orden no completada solo guarda el estado de pago. Para no dejarla sin salida, completar una orden con `payment_state = paid`
  desde el PATCH la deja en `settled` (la unica ruta a `settled` junto con el endpoint de pago). Una orden con `payment_state = paid` rechaza
  otro pago de dinero con `409 ALREADY_SETTLED` aunque no este `settled`.
- `voided`: contra-movimiento exacto de cada movimiento no revertido de la orden (indice unico en `reversal_of`), `payment_state = voided`,
  el estado de la orden no cambia (un `settled` sigue `settled`). `total_paid` vuelve a 0 y la orden se puede pagar de nuevo. Un segundo
  `voided` sin nada vigente es `409 ALREADY_VOIDED`. El `PATCH payment_state = voided` del admin con movimientos vigentes es
  `409 PAYMENT_ENDPOINT_REQUIRED` (si no, el libro quedaria inconsistente con la marca); sin movimientos sigue siendo solo una marca.
- `held` y `voided` no admiten `amount` (`400` si llega). `amount` de los que mueven dinero: entero estricto (sin float aunque sea `5.0`,
  sin texto ni booleano), 1 a 10^12.
- Concepto de los movimientos de una orden: codigos `ORDER_PAYMENT` y `ORDER_REVERSAL` (el frontend los traduce); el del admin es texto libre
  (1 a 200, sin caracteres de control). `created_by` del pago y de sus movimientos es el admin; la siembra usa `seed`.
- `GET /wallet/entries`: `q` busca en concepto y en el titulo de la orden; `from` y `to` aceptan `YYYY-MM-DD` (dia completo, `to` inclusivo) o ISO 8601;
  `sort` `created` (por defecto) o `amount`, `dir` por defecto `desc`, desempate por `rowid`; `limit` 50 por defecto y 100 maximo. `totals` son los
  mismos filtros sin la pagina, agrupados por moneda. Sin `user_id` el admin ve SU cuenta, no todo el proyecto. `user_id` ajeno: `404` para
  no admin, para una cuenta de otro proyecto y para una inexistente.
- `GET /wallet/accounts` lista cuentas ACTIVAS del proyecto (con o sin movimientos), orden por usuario. `POST /wallet/transfer` exige destino activo del
  proyecto, 60 por minuto por admin, y registra el evento de seguridad `wallet_transfer` (info) con ids, tipo, monto, moneda y entry id, sin el concepto.
- Socket `wallet:updated { user_id, balances }` solo a `user:<id>` de cada cuenta afectada (a esa sala solo entra su dueno; `validate_room_access`
  deniega `user:<otro>`), con los saldos de esa cuenta. Se emite despues del commit y nunca en un reintento idempotente ni en `held`.
- Listado de ordenes: `counts` gana `settled`; `status` acepta `settled`. El contrato de las maquinas no cambia (las ordenes no tienen maquina).
  La app `wallet` del lanzador la agrega el frontend (`APPS_BY_ROLE` no se toco).
- Siembra: 10 `completed` y 6 `settled` (60 en total), pagos y movimientos coherentes con el estado de pago de cada orden (settled siempre `paid`,
  completed nunca `paid`, los estados de dinero exigen agente y orden no cancelada, anuladas con sus contra-movimientos, invitados solo con el
  activo del agente). `--clean` y `--reset` borran los movimientos y pagos de las ordenes sembradas y nada mas.
- Tests: `tests/test_wallet.py`, `tests/test_wallet_scope.py` (estatico para `wallet_entries` y `order_payments`), casos nuevos en
  `tests/test_seed_orders.py` y `counts` con `settled` en `tests/test_orders_listing.py`.

## Decisiones (correcciones de la revision de dinero, H1 a H5)
- **H1, "ya pagada" sale del libro.** Un pago de dinero es `409 ALREADY_SETTLED` si hay un `paid` vigente, es decir un `paid` posterior al ultimo
  `voided` en `order_payments` (`core/wallet.has_live_paid`). Ya no se mira `orders.payment_state` ni `status = settled`: la marca es mutable
  (`held` la sobrescribia) y permitia paid, held, paid con doble cobro. Una orden `settled` sin `paid` vigente (pago anulado) se puede pagar.
- **H1/H3, `held`.** Se rechaza por el endpoint y por PATCH sobre una orden `cancelled` (`409 ORDER_CANCELLED`) y sobre una `settled`
  (`409 ALREADY_SETTLED`). Con un `paid` vigente: por el endpoint `409 ALREADY_SETTLED`, por PATCH `409 PAYMENT_ENDPOINT_REQUIRED` (primero se anula
  el pago, igual que con `voided`). Con solo parciales vigentes si se puede retener.
- **H2, repago tras anular (decision del usuario).** Una `settled` cuyo pago se anulo se puede pagar de nuevo y sigue `settled`; un segundo `paid`
  vigente vuelve a dar `409`. Un `voided` posterior revierte solo los movimientos vigentes.
- **H4, PATCH atomico.** Si el PATCH cambia `payment_state` o completa la orden, la lectura del estado y del libro, las validaciones y el `UPDATE`
  corren dentro de `run_transaction` (`BEGIN IMMEDIATE`). `completed` pasa a `settled` si el libro tiene un `paid` vigente en ese momento (no un valor
  leido al inicio). Las pruebas de carrera (`asyncio.gather` de PATCH y pago) pasan, pero en un solo bucle de eventos el entrelazado anterior era
  dificil de reproducir; la garantia viene del candado y de leer dentro de la transaccion. Los PATCH que no tocan dinero siguen por la conexion compartida.
- **H5, `run_transaction` y la cancelacion.** `asyncio.CancelledError` hace `ROLLBACK` explicito (protegido con `shield`), el `async with` libera el candado
  y la cancelacion se relanza. Prueba: no queda nada confirmado, el candado queda libre y se vio el `ROLLBACK`.
