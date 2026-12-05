# 21 - Ingreso de ordenes desde sitios externos (pagos) - Backend

> **Feature ID:** b21
> **Contraparte:** `frontend/features/22-feature-orders-intake-ui.md` (f22)
> **Dependencias:** b03 (Orders), b06/b09 (proyecto, api_key y dominio), b07 (seguridad), f20 (tarjetas de ordenes)
> **Origen:** pedido del usuario (2026-12-02): que el sitio donde se instala el chat (tienda de ropa, servicios de
> programacion, boosts de un juego, etc.) pueda enviar al backend la confirmacion de un pago y que la orden se guarde en la
> DB del proyecto y aparezca en vivo en la app Ordenes. Un solo contrato que sirva a cualquier tipo de negocio.

## 1. Principio de seguridad (lo que decide todo el diseno)

**Nada que viaje por el navegador es un secreto.** La `api_key` publica (`sproj_...`) se arma en el sitio donde se carga el
chat, por lo que cualquiera puede copiarla. La validacion por dominio (`Origin`/`Referer`, b09) solo frena a un navegador
en OTRO sitio: un script, `curl` o Postman manda el `Origin` que quiera. Por tanto:

| Credencial | Donde vive | Sirve para | NUNCA sirve para |
|---|---|---|---|
| `api_key` publica `sproj_...` (existe) | navegador, widget | identificar el proyecto en el flujo del widget (login, chat) | crear ordenes de pago |
| **Clave de servidor `sk_...` (nueva)** | **solo el backend del comercio** (variable de entorno) | crear ordenes confirmadas por pago (server a server) | ser usada desde un navegador |

Ademas: un pago NUNCA lo confirma el navegador. El backend del comercio verifica el pago con su pasarela (Stripe,
PayPal, MercadoPago, ...) y recien entonces llama a Suportum con su clave de servidor. Suportum no valida el pago: confia
en quien tiene la clave. Por eso la clave se protege como una contrasena.

## 2. Modelo de datos (migracion `012_order_intake.sql`, NO editar migraciones anteriores)

Usar `-- skip-if: <SELECT>` en la primera linea para ser idempotente (el runner corre todo en cada arranque), como la 011.

### 2.1 Tabla `project_server_keys`
```sql
CREATE TABLE IF NOT EXISTS project_server_keys (
    id           TEXT PRIMARY KEY,                       -- uuid hex
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label        TEXT NOT NULL,                          -- "Tienda web", "Backend de pagos" (1 a 60 chars)
    key_prefix   TEXT NOT NULL,                          -- primeros 12 chars visibles: sk_live_ab12
    key_hash     TEXT NOT NULL UNIQUE,                   -- sha256 hex de la clave completa
    allowed_ips  TEXT,                                   -- JSON lista de IPs permitidas, NULL = cualquiera
    created_by   TEXT NOT NULL REFERENCES users(id),
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_used_at TEXT,
    revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_server_keys_project ON project_server_keys(project_id, revoked_at);
```
La clave completa es `sk_live_` + 32 bytes aleatorios en base64url (`secrets.token_urlsafe(32)`), ~43 chars de entropia alta:
basta `sha256` (no hace falta bcrypt, no es una contrasena humana). Se muestra **una sola vez** al crearla; en la DB solo
queda el hash y el prefijo. Comparar hashes con `hmac.compare_digest`.

### 2.2 Cambios en `orders` (reconstruccion de tabla, SQLite no altera NOT NULL)
Reconstruir `orders` conservando datos y todos los indices existentes (`idx_orders_project` y los que cree la 001 en adelante):
- `client_id` pasa a **NULL permitido** (un comprador puede no tener cuenta en el chat).
- Columnas nuevas: `source TEXT NOT NULL DEFAULT 'chat'` (`'chat'` o `'api'`), `payment_id TEXT` (id del pago emitido por la
  pasarela o por la web del comercio, **texto libre del cliente, NO unico, NO validado**), `external_order_id TEXT` (numero de
  pedido propio del comercio, opcional, mismo trato), `customer_email TEXT`, `customer_name TEXT`, `customer_external_id TEXT`,
  `idempotency_key TEXT`.
- **Una orden tiene DOS ids distintos**: `id` (uuid generado por Suportum, unico, es la identidad real de la orden y siempre va
  atada a su `project_id`) y `payment_id` (el que trae el comercio; se guarda tal cual llega, sin tratarlo como unico: no
  controlamos esa validacion, es dato del cliente). Nunca se usa `payment_id` como llave de nada.
- Indices NO unicos: `idx_orders_project_payment ON orders(project_id, payment_id) WHERE payment_id IS NOT NULL`,
  `idx_orders_project_email ON orders(project_id, customer_email)`, `idx_orders_project_created ON orders(project_id, created_at)`.
- Unico parcial SOLO para reintentos explicitos: `CREATE UNIQUE INDEX uq_orders_idem ON orders(project_id, idempotency_key) WHERE idempotency_key IS NOT NULL;`
- Referencia corta de lectura humana (la que el comprador cita en un ticket): `reference` = `ORD-` + los 8 primeros caracteres
  del `id` en mayusculas (se deriva, no se guarda aparte; la busqueda por referencia acepta con o sin `ORD-`).

Todo lo que hace JOIN con `users c ON o.client_id = c.id` en `app/api/v1/orders.py` (y en cualquier otro modulo que lea
ordenes: grep `FROM orders`) pasa a `LEFT JOIN` y `client_name` se arma como `COALESCE(c.username, o.customer_name, o.customer_email)`.
`_row_to_order` expone ademas `source`, `reference`, `payment_id`, `external_order_id`, `customer_email` y `client_id` puede ser `null`.
Un cliente (`role == client`) sigue viendo solo ordenes con `client_id = su id`. Las ordenes de invitado (sin `client_id`)
las ven solo agent y admin.

## 3. Endpoint de ingreso (server a server)

```
POST /api/v1/integrations/orders
Authorization: Bearer sk_live_xxxxxxxx
Content-Type: application/json
Idempotency-Key: <opcional, lo elige el comercio para reintentos de la MISMA peticion; ver 3.3>
```

Router nuevo `app/api/v1/integrations.py` (registrar en `router.py`). Dependencia nueva `get_server_key_project` en
`app/core/server_keys.py` (NO usa `get_scoped_project`: no hay usuario ni JWT).

### 3.1 Cuerpo (contrato universal para cualquier negocio)
```json
{
  "type": "boosting",                     // obligatorio, 1 a 100 chars, categoria libre del negocio
  "title": "Boost WoW 1500 a 2100 rating",// obligatorio, 1 a 200 chars
  "external_order_id": "SHOP-1042",       // opcional, max 120, numero de pedido propio del comercio (no validado)
  "customer": {                           // obligatorio
    "email": "ana@correo.com",            // OBLIGATORIO: toda orden queda atada a un correo, pero NUNCA se vincula a una cuenta del chat (seccion 7). Formato email, max 254, se guarda en minusculas
    "name": "Ana Perez",                  // opcional, max 120
    "external_id": "user_881"             // opcional, id del cliente en el sitio, max 120
  },
  "payment": {                            // obligatorio
    "id": "pi_3Nx...",                    // OBLIGATORIO: id del pago emitido por la pasarela o por la web. 1 a 200 chars. Se guarda sin validar ni exigir unicidad
    "status": "paid",                     // obligatorio: solo "paid" crea orden (otro valor => 422 PAYMENT_NOT_CONFIRMED)
    "amount": 49.90,                      // obligatorio, numero finito > 0 y <= 1_000_000_000
    "currency": "USD",                    // obligatorio, 3 letras ISO 4217 en mayusculas
    "provider": "stripe"                  // opcional, max 40
  },
  "priority": "normal",                   // opcional: low | normal | high | urgent (defecto normal)
  "due_at": "2026-12-10T00:00:00Z",       // opcional. Formatos exactos en la seccion 13 (B4): YYYY-MM-DD, YYYY-MM-DDTHH:MM, YYYY-MM-DDTHH:MM:SS, fraccion 1 a 9 digitos y zona Z o +HH:MM
  "notes": "Cuenta en servidor EU",       // opcional, max 2000
  "items": [                              // opcional, max 50
    { "sku": "WOW-BOOST-15", "name": "Boost 1500-2100", "quantity": 1, "unit_amount": 49.90 }
  ],
  "details": { }                          // opcional, JSON libre, claves del negocio (servidor, plan, talla, repositorio...)
}
```
Validar con modelos Pydantic estrictos (`extra = forbid` en los objetos conocidos, `details` libre pero con limite). Tamano
maximo del cuerpo 50 KB (`413 UPLOAD_TOO_LARGE`, el mismo tope que `details` hoy; verificar el `Content-Length` y tambien
el tamano real).

### 3.2 Como se guarda (mapeo, sin cambiar lo que ya pinta la UI de f20)
- Fila `orders`: `id` = uuid4 generado por Suportum, `source='api'`, `status='pending'`, `payment_id` (= `payment.id`),
  `external_order_id`, `idempotency_key`, `type`, `title`, `customer_email` (minusculas), `customer_name`,
  `customer_external_id`, y `client_id` = **siempre `NULL`** (orden de invitado). CORREGIDO en la revision (A1): vincular por
  correo es inseguro porque el registro publico del chat NO verifica el correo (un tercero que se registre con el correo de un
  comprador veria sus ordenes futuras). No se vincula al crear ni despues, hasta que exista verificacion de correo (seccion 7).
  El comprador cita `ORD-XXXXXXXX` o el id de pago en un ticket y el staff la encuentra.
- `details` (JSON) se arma asi, para que la UI ya lo muestre: `reference` = `ORD-` + 8 primeros del `id` (referencia de Suportum, NO el id de pago), `amount`, `currency`,
  `priority`, `due_at`, `notes`, `payment` = `{id, provider, status}`, `items`, mas todo lo que venga en
  `details` del cuerpo (las claves del cuerpo no pisan las reservadas `reference`, `amount`, `currency`, `priority`,
  `due_at`, `notes`, `payment`, `items`: si chocan se ignora la del cliente). Claves `_` reservadas para uso interno.

### 3.3 Reintentos e id de pago repetido
- `payment.id` **no es una llave**: no se rechaza ni se deduplica por el. Si el comercio envia dos ordenes con el mismo
  `payment.id` se crean dos ordenes con `id` propios distintos (no controlamos la calidad de ese dato). La respuesta incluye
  `"warnings": ["PAYMENT_ID_REPEATED"]` cuando ya existia al menos otra orden del MISMO proyecto con ese `payment.id`. El aviso
  viaja SOLO en la respuesta del `POST` (el comercio lo ve en `warnings`); no hay columna ni campo guardado. El panel de staff
  muestra un aviso en el detalle de la orden que calcula el frontend con la lista de ordenes cargada (B3).
- Para reintentos de red existe la cabecera opcional estandar `Idempotency-Key` (1 a 120 chars, elegida por el comercio, por
  ejemplo un uuid por intento de cobro). Misma clave y mismo cuerpo en el mismo proyecto: **200** con la orden ya creada y
  `"duplicate": true`, sin crear nada ni emitir evento. Misma clave con cuerpo distinto: **409 `IDEMPOTENCY_CONFLICT`**.
  Carrera de dos peticiones simultaneas: el indice unico parcial decide; capturar `IntegrityError` y responder como duplicado.
  Sin la cabecera cada peticion crea una orden nueva. Crear: **201**.

### 3.4 Respuesta
```json
{ "order": { "id": "<uuid de Suportum>", "reference": "ORD-1A2B3C4D", "payment_id": "<el del comercio>", ...mismo shape que GET /orders, con source y customer_email... }, "duplicate": false, "warnings": [] }
```
Y al crear se emite `order:updated` con `action: "created"` al room `orders:board` (reusar `_emit_order_updated`), de modo
que aparece en vivo en la app de agentes y admins.

### 3.5 Consulta (para que el comercio sincronice)
```
GET /api/v1/integrations/orders/{order_id}          # por el id de Suportum (uuid)
GET /api/v1/integrations/orders?payment_id=...      # por el id de pago del comercio, puede devolver varias, max 50
```
Misma autenticacion; SIEMPRE filtrado por el `project_id` de la clave. Si el `order_id` no existe o es de otro proyecto:
404 `NOT_FOUND` (nunca distinguir). Util para que el comercio vea si la orden fue `completed`.

## 4. Autenticacion y defensas del endpoint (`get_server_key_project`)

1. Exigir `Authorization: Bearer sk_live_...`. Formato invalido o ausente: **401 `AUTH_MISSING_TOKEN`** (mismo error generico).
2. **Rechazar si la peticion trae cabecera `Origin`**: un navegador la agrega siempre; esta clave nunca debe usarse ahi
   (`403 SERVER_KEY_IN_BROWSER`). Es una defensa barata contra el uso accidental en el front y contra paginas maliciosas.
   No agregar este endpoint a la lista CORS (revisar `app/core/cors.py`): sin `Access-Control-Allow-Origin`.
3. Buscar por `sha256(clave)` en `project_server_keys` con `revoked_at IS NULL` y el proyecto `is_active = 1`.
   No existe o esta revocada: **401 `AUTH_INVALID_TOKEN`**, siempre el mismo mensaje y misma latencia aproximada (no filtrar
   si la clave existio ni de que proyecto es). Registrar el intento en `security_events` (tipo `server_key_invalid`, IP,
   `key_prefix` si el formato era valido; nunca la clave completa).
4. `allowed_ips`: si la clave tiene lista y la IP del cliente no esta, **403 `IP_NOT_ALLOWED`** (+ `security_events`).
   Reusar el helper de IP real que ya use el proyecto (cabeceras de proxy de Nginx; ver `request_logger.py`/`signup_guard.py`).
5. **Rate limit por clave** (`app/core/rate_limit.py`): 60 peticiones por minuto por `key_id` y 20 por minuto por IP antes de
   autenticar (para frenar fuerza bruta de claves). Excedido: **429 `RATE_LIMITED`** con `Retry-After`.
6. Actualizar `last_used_at` (como mucho una vez por minuto por clave, para no escribir en cada peticion).
7. Todo error con el sobre generico `error_response(code, status)` de `app/core/errors.py`; nunca texto interno ni trazas.
8. Nunca registrar en logs la clave, el `Authorization` ni el cuerpo completo (puede traer email y datos de pago). Revisar
   `request_logger.py` para que no vuelque cabeceras de autorizacion.

## 5. Gestion de claves (la usa el admin desde el widget)

Autenticacion normal con JWT, **solo rol `admin`** (`require_admin`), proyecto del token:
```
POST   /api/v1/integrations/keys        body {label, allowed_ips?}  -> 201 {key: "sk_live_..." (UNICA vez), id, label, key_prefix, created_at}
GET    /api/v1/integrations/keys        -> {keys: [{id, label, key_prefix, allowed_ips, created_at, last_used_at, revoked_at}]}
DELETE /api/v1/integrations/keys/{id}   -> 204 (revoca: pone revoked_at; no borra la fila, queda auditoria)
```
- Maximo 5 claves activas por proyecto (`409 LIMIT_REACHED` o el codigo generico mas parecido de `errors.py`; agregarlo si no existe).
- `allowed_ips`: lista de hasta 20 IPv4/IPv6 validas (modulo `ipaddress`), sin rangos en v1.
- Rotar = crear una nueva, cambiarla en el comercio y revocar la vieja (sin ventana sin servicio).
- Registrar creacion y revocacion en `security_events` (quien, que prefijo).
- Agregar los codigos nuevos a `app/core/errors.py` y al catalogo que consuma el frontend (`errors.<CODE>` en i18n).

## 6. Sobre la api_key publica y el dominio (refuerzo menor, mismo alcance)

- No cambiar el flujo de b09. Solo documentar en el README y la guia que la `api_key` publica **no es un secreto** y que el
  chequeo de dominio no protege los endpoints server a server.
- Los endpoints de ordenes del widget (`POST /orders` con JWT de cliente) se mantienen; el comprador-con-cuenta puede seguir
  creando una orden manual desde el chat si el proyecto lo permite (sin cambios).

## 7. Fuera de alcance (decidido, no olvidado)

- Vincular una orden a una cuenta del chat por correo, **ni al crear ni despues**: **no** en v1, porque el registro no
  verifica el correo y alguien podria registrarse con el correo de otro para ver sus ordenes (la version inicial vinculaba al
  crear solo si ya existia la cuenta; se quito en la revision, A1).
  Requiere verificacion de correo (feature futura). Mientras tanto las ordenes de invitado las gestionan agentes y admins. El
  caso de uso real se resuelve asi: el comprador abre un ticket con su cuenta del chat (que puede ser otra), cita la
  referencia `ORD-XXXXXXXX` y/o el id de pago, y el staff encuentra la orden buscando por referencia, id de pago o correo.
- Firma HMAC por peticion con marca de tiempo (estilo webhook de Stripe): mejora posible sobre el Bearer, no necesaria en v1.
- Webhooks de Suportum hacia el comercio (avisar cuando la orden se completa): futuro; hoy el comercio consulta con el GET.
- Reembolsos y cancelacion desde el comercio: futuro (`PATCH` por `id` de la orden).
- Validacion de la pasarela de pago dentro de Suportum: no, la hace el comercio.

## 7b. Aislamiento entre proyectos (requisito critico, con tests propios)

Las ordenes de un proyecto NUNCA pueden verse, listarse, buscarse, modificarse ni recibirse por socket desde otro proyecto.
- El `project_id` sale SIEMPRE de la clave de servidor o del JWT, jamas del cuerpo, de la URL ni de parametros. Ningun
  campo de la peticion puede elegir proyecto.
- Toda sentencia SQL sobre `orders` (y `project_server_keys`) filtra por `project_id`, tambien las de busqueda por `id`,
  `payment_id`, `customer_email` y `reference`. Helper unico en `app/core/` para armar ese filtro.
- Test de regresion estatico `backend/tests/test_orders_project_scope.py`: recorre `app/**/*.py`, extrae cada literal SQL
  que toque la tabla `orders` o `project_server_keys` y falla si alguno no contiene `project_id` (con una lista corta de
  excepciones documentadas y justificadas, por ejemplo el SELECT de proyecto por clave y las migraciones).
- Test de aislamiento extremo a extremo con DOS proyectos (A y B, cada uno con admin, agente, cliente y clave de servidor) y
  ordenes en ambos: la clave de A no lista, lee, busca por `payment_id`/`id`/correo ni reenvia con idempotencia sobre datos
  de B; el JWT de un agente de A no ve ordenes de B por `GET /orders`, `GET /orders/{id}`, `PATCH` ni `DELETE`; el mismo
  `payment.id` y el mismo `Idempotency-Key` en A y B generan ordenes independientes; un `order:updated` de A se emite solo al
  namespace y room del proyecto A (patch de `sio.emit` y verificacion del `namespace=`/`room=`), y un socket de B no puede
  unirse al room de A. Revisar tambien `app/sockets/rooms.py` y `validate_room_access` con ordenes.
- Una clave revocada o de un proyecto inactivo no abre nada, ni siquiera lectura.

## 8. Tests (`backend/tests/test_order_intake.py`, `test_server_keys.py`)

Con el cliente de pruebas de `conftest.py`, sin red real:
- crear clave (admin), mostrar una sola vez, la lista solo trae prefijo; agent y client reciben 403; maximo 5 activas; revocar.
- ingreso feliz: 201, orden `source=api`, `status=pending`, `details` con `reference/amount/currency/priority/payment`,
  `order:updated` emitido (patch de `sio.emit`), aparece en `GET /orders` de un agente y NO en el de un cliente ajeno.
- cuenta cliente con el mismo correo del comprador (existente o registrada despues): `client_id` queda `NULL` y esa cuenta NO
  ve la orden ni por `GET /orders` ni por `GET /orders/{id}` (A1).
- ids: la orden tiene `id` uuid propio y `payment_id` del comercio; dos ordenes con el mismo `payment.id` se crean ambas (con
  `warnings`), `reference` deriva del `id` y no del id de pago; el correo es obligatorio (sin correo o invalido 400) y se
  guarda en minusculas; la orden se guarda siempre con `client_id` NULL.
- reintentos: `Idempotency-Key` repetido con mismo cuerpo -> 200 `duplicate:true` sin segundo evento; con cuerpo distinto -> 409;
  la misma clave de idempotencia en OTRO proyecto es independiente; carrera simulada.
- validaciones: `payment.status != paid` 422, importe 0/negativo/NaN/enorme, moneda invalida, correo invalido, campos
  extra, cuerpo >50 KB 413, `details` anidado grande.
- auth: sin cabecera, formato malo, clave inexistente, revocada, proyecto inactivo: todos responden igual (mismo codigo y cuerpo);
  con `Origin` 403; IP no permitida 403; rate limit 429; una clave del proyecto A jamas lee ni crea en el proyecto B
  (probar `GET /integrations/orders/{order_id}` y `?payment_id=` cruzados -> 404 o lista vacia).
- la clave nunca aparece en `security_events`, logs capturados ni respuestas posteriores.
- migracion 012: idempotente (correrla dos veces), conserva las ordenes existentes (incluidas las de `seed_orders`),
  `client_id` nullable, los endpoints viejos de ordenes siguen verdes (suite completa).

## 9. Entregables adicionales

- `backend/README.md`: seccion "Integrar pagos" (en ingles y espanol como el resto) con el modelo de dos claves.
- `backend/app/guide.py` y `guide_ai.py` (guias de la API): agregar el endpoint, el contrato y los errores.
- `docs/integrations/order-intake.md` (carpeta nueva en la raiz del repo, para comercios): flujo, contrato, errores,
  idempotencia, buenas practicas (clave solo en variables de entorno del servidor, rotar, restringir IP) y ejemplos de
  llamada para: curl, Node (fetch), Python (requests), PHP (curl) y un ejemplo por negocio (tienda de ropa, servicio de
  programacion, boosts de juegos) mostrando como mapear a `type`, `items` y `details`.

## 10. Reglas

Python 3.9, sin dependencias nuevas, sin em dash, comentarios en espanol sin acentos, sin `throw` hacia el cliente (errores via
`error_response`), no tocar `backend/.env`, `backend/data/suportum.db`, `backend/uploads`. Probar solo sobre bases temporales.
Verificacion: tests nuevos, suite completa del backend una vez, `python -c "from app.main import socket_app; print('OK')"`.

## 11. Notas de implementacion (desviaciones y decisiones, 2026-12-02)

- **Un solo codigo 401**: ausente, formato malo, inexistente, revocada y proyecto inactivo responden todas
  `401 AUTH_TOKEN_INVALID` (codigo que ya existe en el catalogo). Se unifican `AUTH_MISSING_TOKEN` y `AUTH_INVALID_TOKEN`
  de las secciones 4.1 y 4.3 para que nada distinga los casos (la seccion 8 exige respuestas iguales). Siempre se calcula
  el hash y se consulta la base, tenga o no formato valido.
- **Tope por IP**: 20 intentos FALLIDOS por minuto por IP (frena la fuerza bruta de claves) y un techo de 240 peticiones
  por minuto por IP. No se cuentan las peticiones validas en el tope de 20: un comercio con una sola IP no debe quedar
  limitado a 20 ordenes por minuto. El limite por clave es 60 por minuto. `Retry-After` es 60. `error_response` y
  `http_exception_handler` ahora aceptan/propagan `Retry-After`.
- **Orden de defensas**: topes por IP, `Origin` (403), clave, IP permitida, limite por clave. `Origin` se evalua antes de la
  clave: no depende de ella, asi que no filtra nada.
- **Sin CORS**: `DynamicCORSMiddleware` no agrega cabeceras CORS a `/api/v1/integrations/orders*` (tampoco al preflight). Los
  endpoints `/integrations/keys` si llevan CORS normal porque los usa el widget.
- **Codigos nuevos**: `SERVER_KEY_IN_BROWSER` 403, `IP_NOT_ALLOWED` 403, `PAYMENT_NOT_CONFIRMED` 422,
  `IDEMPOTENCY_CONFLICT` 409, `LIMIT_REACHED` 409 (constantes en `app/core/errors.py`, documentados en README y guias).
  Cualquier cuerpo invalido es `400 VALIDATION_ERROR` (no 422), como el resto de la API; el 422 es solo
  `PAYMENT_NOT_CONFIRMED`. Validar el cuerpo ocurre DESPUES de autenticar (nunca se revela el esquema sin clave).
- **Idempotency-Key** (contrato final): opcional, 1 a 120 chars sin caracteres de control, indice unico parcial por proyecto.
  Mismo cuerpo: 200 `duplicate:true`. Otro cuerpo: 409 `IDEMPOTENCY_CONFLICT`. `payment.id` nunca es clave: un id repetido
  crea otra orden con `warnings: ["PAYMENT_ID_REPEATED"]`.
- **security_events**: `server_key_invalid` y `server_key_ip_denied` son agregados por IP y hora (una fila por hora, no
  una por intento: un atacante no puede inflar la tabla); `server_key_created` y `server_key_revoked` son una fila cada una.
- **Revocar** una clave ya revocada responde 204 (idempotente). Revocar una clave de otro proyecto: 404 `NOT_FOUND`.
- `GET /integrations/keys` incluye las claves revocadas (con `revoked_at`) para mostrar la auditoria. La respuesta de
  creacion lleva ademas `allowed_ips` y `Cache-Control: no-store`.
- `GET /integrations/orders/{order_id}` acepta el uuid o la referencia `ORD-XXXXXXXX` (con o sin prefijo, sin distinguir
  mayusculas); si no, 404 `NOT_FOUND`. `GET /integrations/orders?payment_id=` devuelve hasta 50.
- Un email invalido es `400 VALIDATION_ERROR` (no 422 como dice la lista de tests de la seccion 8).
- `details` libre: profundidad maxima 6 y 1000 valores (400 si se supera). NaN e Infinity se rechazan.
- **IP real**: ver M1 en la seccion 13 (helper unico `app/core/client_ip.py` con proxies de confianza). La version inicial
  copiaba el criterio de auth y setup sin comprobar de quien venian las cabeceras.
- Migracion `012_order_intake.sql` va en una transaccion (BEGIN/COMMIT) con `skip-if` sobre la columna `orders.source`.

## 12. Documentacion publica (/guide y /guide-ai)

- **/guide** (HTML autocontenido, sin CDN ni fuentes externas, CSS y JS inline) se arma en cuatro modulos:
  `app/guide.py` (ensamblado, hero, indice, plegado de endpoints a `details/summary`), `app/guide_assets.py` (CSS y JS),
  `app/guide_payments.py` ("Empezar en 5 minutos" y "Recibir pagos", EN y ES) y `app/guide_reference.py` (referencia).
- **Secciones nuevas**: quickstart, pay-overview, pay-flow, pay-keys, pay-contract, pay-ids, pay-response, pay-lookup,
  pay-examples (curl, Node, Python, PHP), pay-business (ropa, programacion, WoW), pay-errors, pay-troubleshooting
  (401, 403, 409, 422, 429), pay-limits, pay-best y glosario. Todo en ingles y espanol con el selector existente.
- **Diseno**: tema claro por defecto con interruptor oscuro (respeta `prefers-color-scheme` la primera vez, guarda en
  localStorage dentro de try/catch), hero con 3 botones, barra lateral fija con seccion activa (desplegable en movil),
  diagrama SVG que se adapta a ambos temas, pestanas de codigo con boton Copiar, callouts por tipo, tablas con insignias
  Requerido/Opcional, foco visible y teclado.
- **/guide-ai** (JSON): `app/guide_ai_payments.py` aporta `endpoints.integrations` (campos con tipo, obligatoriedad y
  limites, cabeceras, respuestas, ejemplos) y el bloque `payments_integration` (flujo, ids, idempotencia, errores con causa
  y solucion, limites, reglas de seguridad, glosario). Los 5 codigos nuevos estan tambien en `error_codes`.
- **CSP**: no existe ninguna (`security_headers.py` solo pone nosniff, X-Frame-Options, Referrer-Policy y
  Permissions-Policy), por lo que el JS y CSS inline no requieren cambios.
- **Tests**: `tests/test_guide_public.py` (secciones por idioma, JSON, campos, errores, sin em dash, autocontenido) y el
  existente `test_machine_contract.py::test_guide_is_generated_from_the_catalog_and_the_machine`.

## 13. Correcciones de revision (2026-12-02)

Una linea por cambio. Los repros de seguridad del reviewer son ahora tests de regresion en `backend/tests/`.

- **A1 [alto] sin vinculo por correo**: toda orden por endpoint queda con `client_id = NULL`. Se quitaron la consulta de usuarios
  y el vinculo en `integrations.py`; se actualizaron secciones 3.2, 7 y 8, README, guias HTML y JSON y `docs/integrations/order-intake.md`.
  Test: `test_order_intake.py::test_order_is_never_linked_to_a_chat_account_by_email`, `test_project_isolation.py`.
- **A2 [alto] PATCH de details**: el rol `client` recibe `403 FORBIDDEN` al enviar `details` sobre una orden `source='api'`
  (defensa en profundidad: hoy una orden api ya no tiene `client_id`). Para staff sobre ordenes api las claves `reference`,
  `amount`, `currency`, `payment` e `items` se conservan del original aunque el PATCH las envie u omita, y no se pueden inyectar si el
  original no las tenia; notas, prioridad y claves propias se editan. Decision: el cliente SIGUE pudiendo editar `details` de sus
  propias ordenes de chat (no hay dato de pago ahi, y la UI lo usa). Test: `test_order_review_fixes.py`.
- **M1 [medio] IP real**: helper unico `app/core/client_ip.py`. `CF-Connecting-IP` y `X-Forwarded-For` solo se creen si
  `request.client.host` esta en `TRUSTED_PROXY_CIDRS` (config, vacio = loopback y rangos privados). Si no, se usa la IP del socket.
  Se aplica a server_keys, `/auth` (registro y captcha), `/setup` y `/projects/verify`: detras de Nginx (loopback) el
  comportamiento no cambia; solo cambia si el backend se alcanza directo, donde antes se podia falsear la IP. README documenta el
  supuesto Cloudflare, Nginx y restringir el origen a Cloudflare con `real_ip`. Tests: cabeceras ignoradas sin proxy de confianza y
  respetadas con uno; `allowed_ips` y el tope de fallos ya no se esquivan.
- **M2 [medio] GET /orders**: parametros opcionales `limit` (defecto 500, maximo 1000) y `offset` (defecto 0), orden estable
  `created_at DESC, id DESC`. El widget pide sin parametros y recibe hasta 500: tope TEMPORAL, la paginacion real del widget es
  trabajo futuro. Valores invalidos: `400 VALIDATION_ERROR`.
- **M3 [medio] rollback compartido**: se quito `db.rollback()` tras el `IntegrityError` de la Idempotency-Key duplicada
  (la conexion es un singleton y el INSERT fallido no deja nada pendiente; solo se relee la orden ganadora). No hay otros
  rollback en `integrations.py`, `orders_scope.py` ni `server_keys.py`. Test: carrera de 4 duplicados con 10 altas en vuelo.
- **B1**: `payment.currency` se valida con `fullmatch` (`"USD\n"` ya no pasa).
- **B2**: el test de em dash usa `chr(0x2014)`.
- **B3**: PAYMENT_ID_REPEATED solo viaja en la respuesta del POST; el staff ve un aviso calculado por el frontend. Sin columna.
- **B4**: `due_at` acepta exactamente `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM` y `YYYY-MM-DDTHH:MM:SS`, con fraccion de 1 a 9 digitos y zona
  `Z`, `+HH:MM` o `-HH:MM`; la `Z` final se guarda como `+00:00`; el resto es `400 VALIDATION_ERROR`. Validador propio (regex ASCII
  mas `fromisoformat` sobre una copia canonica), igual en Python 3.9 y 3.11.
- **B5**: se resuelve con A1. **B6**: tras borrar una orden su Idempotency-Key queda libre (documentado).
- **Hash fuera del event loop**: `hash_password` corre en `asyncio.to_thread` en `/setup`, `/auth/register`, `POST /users` y el
  cambio de contrasena de `PATCH /users/{id}`. Mismo orden de validacion, mismos codigos y mismo trabajo por camino.
- **Riesgo aceptado**: el oraculo de slug en `/setup` por API directa (409 DATA_IN_USE) queda; se mitiga con 3 por dia por IP y se
  documenta en el README junto al supuesto de IP real.
- **Seed (S1 a S4)**: la marca es doble (`details._seed` y `idempotency_key = seed:orders-v1:NNN`, columna que un cliente no
  controla); una orden ajena que copie `_seed` no se borra ni bloquea la siembra; `--clean` solo borra usuarios `seed_*` con rol client
  o agent; una base distinta de la de desarrollo exige `--yes`; el seed sigue el contrato nuevo (sin `details.reference`, `items` como
  lista de objetos, 12 de 60 ordenes `source='api'` de invitado con pago).
- **Documentacion publica (D1 a D14)**: color `--cyan` del tema claro `#08687d` (>= 4.5:1 sobre todos los fondos, con test de
  contraste); quickstart reordenado (instalar el widget sin apiKey abre el asistente, luego se configura la api_key); `INVALID_TRANSITION`
  documentado como 400; `GET /orders` con sus parametros reales y `DELETE /orders/{id}`; ids de SVG por idioma; ejemplos Node, Python
  y PHP revisan el estado antes de parsear; respuesta 201 completa; espanol con tildes y tuteo; Content-Type documentado como
  recomendado (no se exige: no rompe a nadie y un cuerpo JSON mal etiquetado se sigue aceptando); limites y `LIMIT_REACHED` en el md;
  accesibilidad (tablist sin Copiar, sin aria-label que pise el texto visible, `pre` y tablas enfocables); quickstart con PowerShell y
  aviso del historial; la pagina HTML y el JSON se construyen una vez por proceso con ids deterministas.
