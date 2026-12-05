# 25 - Ejecucion de la orden: tiempo estimado, estado de pago y detalles adicionales - Backend

> **Feature ID:** b25
> **Contraparte:** `frontend/features/26-feature-order-execution-ui.md` (f26)
> **Dependencias:** b21 (ingreso por pago), b22 (listado en servidor). Precede a b26 (wallet).
> **Origen:** pedido del usuario (2026-12-04), puntos 3.2, 3.3 y 3.4. "Gestor" = rol `agent`.

## 1. Cambios de modelo (migracion nueva, idempotente, `ALTER TABLE ... ADD COLUMN`, no reconstruir `orders`)
- `orders.estimated_at TEXT NULL`: fecha y hora ESTIMADA de entrega, ISO 8601 UTC. Es distinta de `details.due_at` (limite que
  fija el comercio); ambas conviven.
- `orders.payment_state TEXT NULL`: estado de pago INTERNO. Valores: `paid` (Pagado), `partial` (Pagado parcial), `voided`
  (Anulado), `underpaid` (Pago menor), `overpaid` (Pago mayor), `held` (Retenido). `NULL` = sin estado. Es un campo APARTE del
  `status` de la orden.
- `orders.extra_details TEXT NULL`: JSON con una lista de `{ "label": str(1..60), "value": str(0..500) }`, maximo 20 elementos.
  Es APARTE de `details` (que sigue bloqueado para ordenes `api`, ver b21 hallazgo A2): lo editable por todos va aqui y NUNCA se
  usa para montos, pago ni referencia. Texto plano.
- Indices: solo los necesarios (p. ej. `(project_id, payment_state)`).

## 2. Reglas por rol
- `estimated_at`: lo fijan y editan `agent` y `admin` (PATCH) y se puede enviar al crear (staff por `POST /orders`, y el comercio
  por `POST /integrations/orders`). El `client` NO lo edita (`403 FORBIDDEN` si lo envia al crear o editar) pero SI lo ve. Se puede
  limpiar con `null`. Validacion: fecha valida, no anterior a hace 1 dia ni posterior a 2 anos; fecha mal formada `400`.
- `payment_state`: lo VEN `agent` y `admin`; el `client` NUNCA (se elimina de toda respuesta, evento de socket y filtro para client;
  un client que lo envie recibe 403). Lo CAMBIA solo el `admin` (decision: porque en b26 mueve dinero; un agent no puede
  marcarse como pagado a si mismo). En esta feature solo guarda el valor (el movimiento de dinero lo agrega b26: el endpoint
  de pago de b26 es el unico camino que lo cambia a `paid`, `partial`, `underpaid` y `overpaid`; aqui `voided` y `held` pueden
  fijarse con PATCH del admin). Documentar en la spec b26 el empalme.
- `extra_details`: lo VEN y EDITAN en cualquier momento `client` (solo sus ordenes), `agent` y `admin`, incluso en ordenes `api`.
  Se envia completo (reemplaza la lista). Se puede enviar al crear en `POST /orders` y en `POST /integrations/orders` (campo
  `extra_details`, mismas validaciones; el comercio lo ve como parte del contrato publico y de la idempotencia: cuerpo distinto =
  otro hash). Cada edicion actualiza `updated_at` y emite `order:updated`. No registrar el contenido en logs ni security_events.
- Confirmar que `POST /orders` ya acepta `details` libres (si) y documentar que `extra_details` es el lugar recomendado para los
  datos adicionales del cliente y del staff.

## 3. API
- `GET /orders` y `GET /orders/{id}`: agregan `estimated_at`, `extra_details` (lista, vacia si no hay) y `payment_state` (solo
  staff). Nuevos filtros del listado (staff): `payment_state` (csv o `none`) y orden por `estimated` (nulos al final).
  `counts` y `types` no cambian de forma.
- `PATCH /orders/{id}`: acepta `estimated_at`, `payment_state` (admin) y `extra_details` con las reglas de arriba.
- `POST /orders` y `POST /integrations/orders`: aceptan `estimated_at` y `extra_details` opcionales.
- Seed (`scripts/seed_orders.py`): poblar `estimated_at` (futuras, cercanas y vencidas), `extra_details` variados y distintos
  `payment_state` para ver como quedan. Mantener la marca y las protecciones del script.
- Sin reconstruir `orders`; la migracion no toca datos existentes.

## 4. Tests
Cada campo por rol (client no edita estimated_at ni ve payment_state, agent no cambia payment_state, admin si); creacion por
`/orders` y por `/integrations/orders` con y sin los campos; idempotencia con `extra_details`; client edita `extra_details` de su
orden `api` y no de una ajena (IDOR, 404); limites (21 elementos, label 61, value 501, fecha fuera de rango); client nunca recibe
`payment_state` en listado, detalle, PATCH ni socket; filtro y orden nuevos; aislamiento entre proyectos; el test estatico de
alcance y `test_project_isolation.py` siguen pasando; seed idempotente.

## 5. Reglas
Python 3.9, sin dependencias, sin em dash, sin `throw` de control de flujo, errores genericos, solo bases temporales, no tocar
`.env`, la base real ni `uploads`, sin commit. Actualizar README, `/guide`, `/guide-ai` y `docs/integrations/order-intake.md`.
Agregar "Decisiones".

## 6. Decisiones (implementacion backend)
- Migracion `016_order_execution.sql` (`skip-if` sobre `pragma_table_info('orders')` por `payment_state`): tres `ADD COLUMN` NULL y el
  indice `(project_id, payment_state)`. No reconstruye `orders` ni toca datos.
- Validaciones puras en `app/core/order_fields.py` (no lanzan, devuelven `None`): `normalize_estimated_at`, `normalize_extra_details`,
  `parse_payment_state_filter`. Las usan `orders.py` e `integrations.py`.
- `estimated_at`: acepta ISO 8601 con o sin zona (sin zona se toma UTC) y se guarda y responde como `YYYY-MM-DDTHH:MM:SSZ`. Rango: no
  antes de hace 1 dia, no despues de 2 anos. `null` limpia (solo PATCH). El client recibe `403` al enviarlo (en PATCH y POST) ANTES de
  validar el valor.
- `payment_state` NUNCA viaja a un client: `_row_to_order(row, include_payment_state=False)` lo omite por defecto; solo
  `_view_for_role` (agent y admin) y el evento `order:updated` al room `orders:board` (solo staff, verificado por
  `validate_room_access`) lo incluyen. Las respuestas al comercio (`/integrations/orders*`) y del reclamo (`/claim`) lo omiten.
  Un client que lo envie (POST o PATCH) o lo use como filtro del listado recibe `403 FORBIDDEN`.
- PATCH de `payment_state`: solo admin (`403` para agent), solo `voided` o `held`; cualquier otro valor, `null` incluido, es
  `400 VALIDATION_ERROR` (limpiar o poner `paid`, `partial`, `underpaid`, `overpaid` es del endpoint de pago de b26). Por POST nadie lo
  fija (`403` client, `400` staff). No se agrego evento de seguridad en esta feature (b26 es quien mueve dinero).
- `extra_details`: lista completa que reemplaza; `[]` guarda NULL y se responde como `[]`. Se recortan label y value, se rechazan
  caracteres de control (salvo tabulador y salto de linea en value) y claves extra. Client (solo ordenes propias, el fetch ya filtra por
  `client_id`: ajena = 404), agent y admin editan siempre, tambien en ordenes `api` (no pasa por `_preserve_locked_details`). Nunca se
  loguea su contenido (test con caplog sobre los loggers `suportum*`).
- Integraciones: `estimated_at` y `extra_details` entran al modelo estricto; la huella de idempotencia es sobre el cuerpo crudo, asi que
  ya los incluye. El RANGO de `estimated_at` (hace 1 dia a 2 anos) se valida solo al CREAR la orden, despues de resolver la
  idempotencia (corregido en b26): un reintento con la misma `Idempotency-Key` y el mismo cuerpo responde `200 duplicate` aunque su
  `estimated_at` ya cayera en el pasado. La forma y el formato se validan siempre (modelo de entrada, `check_range=False`).
- Listado: filtro `payment_state` (csv o `none`, solo staff, se combina con AND con los demas y afecta `counts` y `total` como los otros
  filtros) y `sort=estimated` (`estimated_at IS NULL` primero en el ORDER BY, nulos al final en asc y desc). `types` y `counts` no
  cambian de forma.
- Seed: generador aparte (`RNG_SEED + 2`) para no alterar el resto; estimados vencidos, cercanos y futuros en ordenes no finales,
  `extra_details` (1 a 4) en ~55 % y mezcla de estados de pago. El reset vuelve al mismo estado (test).
- Empalme con b26 (wallet): el endpoint de pago de b26 es el UNICO camino que fija `paid`, `partial`, `underpaid` y `overpaid` y que
  puede limpiar `payment_state`; debe usar `ADMIN_SETTABLE_PAYMENT_STATES` solo como referencia de lo que ya permite el PATCH
  y emitir `order:updated` con `_row_to_order(row, include_payment_state=True)` al tablero.
- Tests: `tests/test_order_execution.py` (nuevo, 44) y un caso nuevo en `tests/test_seed_orders.py`.
