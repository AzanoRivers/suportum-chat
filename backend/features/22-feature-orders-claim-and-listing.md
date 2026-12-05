# 22 - Reclamo de compras por el comprador y listado de ordenes paginado en el servidor - Backend

> **Feature ID:** b22
> **Contraparte:** `frontend/features/23-feature-orders-claim-and-listing-ui.md` (f23)
> **Dependencias:** b03 (Orders), b21 (ingreso por pago, ordenes `source='api'` de invitado)
> **Origen:** pedido del usuario (2026-12-02): (1) asociar las compras al correo del chat de forma segura, (2) paginar,
> filtrar, buscar y ordenar las ordenes en el servidor en vez de cargar todo en el widget.

## 1. Reclamo de una compra (`POST /api/v1/orders/claim`)

### 1.1 Por que existe
Las ordenes de ingreso por pago (b21) quedan como invitado (`client_id = NULL`) porque el registro publico del chat NO verifica
el correo: vincular por correo permitiria que alguien se registre con el correo de otro y vea sus compras (hallazgo A1 de la
revision de b21). La verificacion de dominio y la `api_key` publica NO ayudan aqui (son publicas, y el riesgo esta en el
registro del chat, no en quien envia la compra). El reclamo prueba POSESION del comprobante: solo quien tiene el recibo conoce
la referencia `ORD-XXXXXXXX` y el id de pago.

### 1.2 Contrato
```
POST /api/v1/orders/claim            (JWT, solo rol client)
{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_3Nx..." }
```
Respuesta de exito 200: `{ "order": {...mismo shape que GET /orders...} }` con `client_id` = el usuario. Se emite `order:updated`
(`action: "updated"`) al room del proyecto como cualquier cambio.

Condiciones (TODAS deben cumplirse, dentro del proyecto del JWT; el proyecto sale del token, nunca del cuerpo):
1. existe una orden con `source = 'api'` y `client_id IS NULL` cuyo `id` empieza por la referencia (sin `ORD-`, sin distinguir
   mayusculas, exactamente 8 caracteres hex; cualquier otro formato falla);
2. su `payment_id` coincide con el enviado (comparacion exacta tras `strip`, en tiempo constante con `hmac.compare_digest`);
3. su `customer_email` (minusculas) coincide con el correo de la cuenta del usuario (minusculas, sin espacios);
4. el usuario esta activo y no esta bloqueado.
Si el prefijo coincidiera con mas de una orden, se exige ademas el `payment_id` y se elige solo si la combinacion es unica; si
sigue ambiguo, falla.

### 1.3 Errores y defensas
- TODO fallo (formato, no existe, payment_id distinto, correo distinto, ya vinculada, de otro proyecto) responde lo mismo:
  `404 NOT_FOUND` con el sobre generico y latencia aproximada igual (hacer siempre la misma cantidad de trabajo: consulta,
  comparaciones en tiempo constante). Nunca decir que parte fallo.
- Rate limit por usuario: 5 fallos por hora; por IP (helper `client_ip` de b21): 20 fallos por hora. Al excederse: `429 RATE_LIMITED`
  con `Retry-After`. Los exitos no cuentan. Un exito no reinicia los fallos previos.
- `security_events` agregado por IP y hora: tipo nuevo `order_claim_failed` (sin guardar referencia ni payment_id, solo
  `user_id` y conteo) y `order_claim_success` (user_id, order id).
- Una orden vinculada no se puede reclamar otra vez ni desvincular desde el cliente.
- Solo `role == client` (agent y admin: 403 FORBIDDEN). Cuerpo con `extra = forbid`, longitudes maximas (`reference` 12,
  `payment_id` 200).
- Nunca registrar `payment_id` ni `reference` en logs.

### 1.4 Tests
exito; correo distinto; payment_id distinto; referencia mal formada, inexistente, de otro proyecto, ya vinculada, ordenes `chat`;
respuestas identicas entre todos los fallos (cuerpo y codigo); rate limit por usuario y por IP, y que un exito no cuente;
agent y admin 403; el cliente reclamado ve la orden en `GET /orders` y `GET /orders/{id}` y otro cliente no; evento emitido solo
al proyecto correcto; un cliente de B no puede reclamar una orden de A aunque conozca ambos datos.

## 2. Listado de ordenes con filtros, busqueda, orden y paginacion en el servidor

### 2.1 Contrato de `GET /api/v1/orders`
Parametros opcionales (todos validados; invalidos => `400 VALIDATION_ERROR`):
- `limit` (defecto 500 para compatibilidad, max 200 cuando se pasa explicito `offset` o `sort`; en resumen: sin parametros se
  mantiene el comportamiento actual de hasta 500; el widget siempre manda `limit`), `offset` >= 0.
- `status` (csv, ya existe), `type` (csv, hasta 20 valores), `priority` (`low|normal|high|urgent`, una; ausente = `normal`
  cuenta como normal), `assignment` (`all|mine|unassigned`, solo staff; un client lo ignora), `source` (`chat|api`, solo staff),
  `agent_id` y `client_id` (ya existen, siguen funcionando).
- `q`: busqueda de texto (max 100 chars) sobre titulo, referencia (con o sin `ORD-`), tipo, nombre del cliente (`client_name`
  resuelto), nombre del agente, `customer_email`, `payment_id`, `external_order_id`. Sin distinguir mayusculas ni acentos
  (registrar una funcion SQL determinista de normalizacion en la conexion, o normalizar con una columna/consulta equivalente;
  elegir lo mas simple que funcione con `aiosqlite` en Python 3.9). Escapar `%`, `_` y `\` en el termino (`LIKE ... ESCAPE`).
- `sort` (`activity` = updated_at, `created`, `amount`, `priority`) y `dir` (`asc|desc`), defectos `activity` y `desc`.
  `amount` y `priority` salen de `details` con `json_extract` (verificar que SQLite del VPS tenga JSON1; si no, caer a un orden
  estable por `updated_at` y documentarlo); los sin valor van siempre al final; desempate por `id`. `priority` ordena
  urgent > high > normal > low.

### 2.2 Respuesta
```json
{
  "orders": [ ... ],
  "total": 137,                       // cuantas cumplen TODOS los filtros
  "limit": 20, "offset": 0,
  "counts": { "pending": 12, "active": 3, "taken": 9, "completed": 80, "cancelled": 33 },   // con todos los filtros MENOS status
  "types": ["consulting", "custom", "purchase"]       // tipos distintos con todos los filtros MENOS type, orden alfabetico, max 50
}
```
`counts` y `types` alimentan las pildoras de la UI sin cargar todo. Sin parametros nuevos la respuesta sigue incluyendo
`orders`; los campos nuevos son aditivos.

### 2.3 Seguridad y rendimiento
- Toda consulta sigue filtrando por `project_id` del JWT; un client solo ve `client_id = su id` (el `q` y los filtros nunca
  amplian esa restriccion; construir WHERE por acumulacion de condiciones, parametros siempre enlazados, nada interpolado salvo
  nombres de columna de una lista blanca fija para el orden).
- Indices: revisar los de la migracion 012 y agregar solo los necesarios (nueva migracion `013_orders_listing.sql`, idempotente,
  por ejemplo `idx_orders_project_status_updated ON orders(project_id, status, updated_at)`). No editar migraciones anteriores.
- `EXPLAIN QUERY PLAN` de la consulta principal con un proyecto de 5000 ordenes en una base temporal: sin scan completo cuando hay
  filtro por status o paginacion simple; medir y anotar en la spec.
- El test estatico `test_orders_project_scope.py` debe seguir pasando.

### 2.4 Tests
cada filtro por separado y combinado; `total`, `counts` y `types` correctos con y sin filtros; busqueda sin acentos ni mayusculas;
caracteres especiales (`%`, `_`, comillas, unicode) sin inyeccion; limites y offsets fuera de rango; orden por cada campo y
direccion con nulos al final y desempate estable; paginacion sin solapes ni huecos; un client no ve ordenes ajenas con ningun
parametro (incluido `client_id` ajeno, `q` con correo de otro); aislamiento entre proyectos; compatibilidad sin parametros.

## 3. Documentacion y reglas
Actualizar `README`, `guide.py`/`guide_reference.py`/`guide_payments.py`, `guide_ai.py`/`guide_ai_payments.py` y
`docs/integrations/order-intake.md`: el endpoint de reclamo, el listado con sus parametros y respuesta, y una nota clara de
seguridad: "la api_key publica (la de Vite) y la validacion de dominio no son secretos; la clave de servidor `sk_` es la que
protege el ingreso de pagos; el comprador vincula su compra reclamandola con su comprobante". Reglas: Python 3.9, sin dependencias
nuevas, sin em dash, errores genericos, no tocar `.env`, la base real ni `uploads`; solo bases temporales.

## 4. Decisiones (implementacion, 2026-12-02)

Contrato final para el frontend (f23). Todo lo no listado aqui es como lo dicen las secciones 1 a 3.

### 4.1 Reclamo
- `POST /api/v1/orders/claim`, JWT de rol `client` (agent y admin: `403 FORBIDDEN`). Cuerpo `{ "reference", "payment_id" }`, nada mas
  (campo extra, faltante, tipo erroneo o mas largo que 12 y 200 caracteres: `400 VALIDATION_ERROR`, que no cuenta como fallo del reclamo
  porque no revela nada de ninguna orden).
- Exito `200`: `{ "order": { ...shape de GET /orders... } }` con `client_id` = el usuario y `updated_at` renovado. Se emite
  `order:updated` con `action: "updated"` al room `orders:board` del namespace del proyecto.
- Todo fallo: `404 {"error":{"code":"NOT_FOUND"}}`. Incluye formato malo, inexistente, `payment_id` o correo distinto, ya vinculada, de
  otro proyecto, orden `chat`, cuenta bloqueada y coincidencia ambigua. Un cliente bloqueado (`/ban`) no puede reclamar.
- Limites: 5 fallos por hora por usuario y 20 por hora por IP (`client_ip`), en memoria (`rate_limit`, 1 worker; se reinician al
  reiniciar el servicio). Superados: `429 RATE_LIMITED` con `Retry-After: 3600`. La comprobacion es de solo lectura y va ANTES de evaluar:
  quien agoto sus fallos no puede probar nada mas esa hora, ni siquiera con los datos correctos. Los exitos no cuentan ni reinician.
- Mismo trabajo en todos los caminos: siempre la consulta de candidatas del proyecto (`source='api'`, `client_id IS NULL`, prefijo),
  la lectura de la cuenta, la comprobacion de bloqueo y una comparacion `hmac.compare_digest` por candidata y campo (referencia mal
  formada usa un prefijo imposible). El exito ademas escribe, y la latencia del exito es mayor por eso (inevitable).
  El `UPDATE` repite `client_id IS NULL`: de dos reclamos simultaneos solo uno gana, el otro responde el mismo 404.
- `security_events`: `order_claim_failed` (warning, agregado por IP, usuario y hora con `hits`, payload `{scope, hits, user_id,
  project_id}`) y `order_claim_success` (info, `{user_id, order_id}`, `project_id` en la columna). Nunca referencia ni `payment_id`.

### 4.2 Listado `GET /api/v1/orders`
- Respuesta exacta: `{ "orders": [...], "total": N, "limit": N, "offset": N, "counts": { "pending", "active", "taken", "completed",
  "cancelled" }, "types": [...] }`. `counts` siempre trae las cinco claves (0 si no hay). `limit` y `offset` son los efectivos.
- Orden por defecto: `activity` (= `updated_at`) `desc`, desempate por `o.id` en el mismo sentido. Antes era `created_at DESC`: en la
  practica solo cambia si una orden se modifico despues de crearse.
- `limit`: sin `limit` el defecto es 500 (tambien con `offset` o `sort`). Un `limit` explicito debe estar entre 1 y 1000 y, junto con `offset`
  o `sort`, entre 1 y 200; si no, `400 VALIDATION_ERROR`. El widget debe mandar `limit` <= 200.
- `status` conserva su tolerancia (valores desconocidos se ignoran). `type`: hasta 20 valores de hasta 100 caracteres, si no `400`.
  `priority`, `assignment`, `source`, `sort`, `dir`: valor fuera de la lista `400`. `q`: mas de 100 caracteres `400`; solo espacios se ignora.
- Un `client` ignora `client_id`, `agent_id`, `assignment` y `source`; `q`, `status`, `type`, `priority`, `sort` solo filtran dentro de
  `client_id = su id`. `total`, `counts` y `types` tambien salen solo de lo suyo.
- `q`: `suportum_fold(campo) LIKE ? ESCAPE '\'` con el termino normalizado en Python igual que la funcion. `suportum_fold` (NFKD sin marcas
  combinantes y `casefold`) se registra con `create_function(..., deterministic=True)` al abrir la conexion singleton en `get_db`
  (`app/database.py`). Cualquier otra conexion que se abra por fuera (scripts) no la tiene: solo el listado la usa. Campos: titulo,
  `'ORD-' || substr(id, 1, 8)` (por eso sirve con o sin `ORD-`, y con un trozo), tipo, nombre del cliente (`COALESCE(username,
  customer_name, customer_email)`), nombre del agente, `customer_email`, `payment_id`, `external_order_id`. Es un escaneo del proyecto
  (no hay indice para `LIKE '%x%'`): aceptable para el volumen por proyecto, ver 4.3.
- Prioridad y monto: `json_extract` protegido con `json_valid` (un `details` que no es JSON cuenta como sin valor y nunca rompe el
  listado). `amount` solo cuenta si es numero (`json_type` integer o real). Sin prioridad = `normal`.
- Sin JSON1 (`_json_available`, se comprueba una vez): `sort=amount` y `sort=priority` caen a `updated_at` estable y el filtro de
  prioridad busca el texto `"priority": "x"` en `details`. Un log warning lo deja anotado. El SQLite de este entorno (3.42) tiene JSON1.
- Son 4 consultas por peticion (pagina, `total`, `counts`, `types`), todas con el mismo `project_id` y las mismas condiciones base.
- El test estatico `test_orders_project_scope.py` sigue pasando: las condiciones se acumulan en listas y el WHERE se arma con
  `" WHERE " + " AND ".join(...)` en la misma funcion.

### 4.3 Indices y EXPLAIN QUERY PLAN
Migracion `013_orders_listing.sql` (idempotente, `IF NOT EXISTS`): `idx_orders_project_status_updated(project_id, status, updated_at)`,
`idx_orders_project_updated(project_id, updated_at)` e `idx_orders_project_client_updated(project_id, client_id, updated_at)`.

Medido con una base temporal de 5000 ordenes (4500 en el proyecto A) y las consultas reales del endpoint (la pagina; `total`,
`counts` y `types` usan el mismo indice por `project_id`):
- Sin la 013: `SEARCH o USING INDEX idx_orders_project_email (project_id=?)` + `USE TEMP B-TREE FOR ORDER BY` (ordena todo el proyecto), y con
  `status` `idx_orders_project (project_id=? AND status=?)` + temp b-tree.
- Con la 013, paginacion simple `sort=activity`: `SEARCH o USING INDEX idx_orders_project_updated (project_id=?)` y solo
  `USE TEMP B-TREE FOR RIGHT PART OF ORDER BY` (el desempate por `id` de las filas con el mismo `updated_at`).
- Con `status`: `idx_orders_project_status_updated (project_id=? AND status=?)`. Para un client: `idx_orders_project_client_updated
  (project_id=? AND client_id=?)`. `sort=created`: `idx_orders_project_created`.
- `sort=amount` y `sort=priority` (expresion sobre JSON) usan el indice por proyecto y ordenan en un temp b-tree (`USE TEMP B-TREE FOR
  ORDER BY`): no hay indice posible sobre el JSON, aceptable a este volumen.
- `counts` (GROUP BY status) usa `idx_orders_project` y recorre el proyecto por indice; `q` recorre el proyecto por indice y evalua el
  `LIKE`. Ninguna consulta hace `SCAN o` completo de la tabla: todas son `SEARCH` acotadas por `project_id`.
