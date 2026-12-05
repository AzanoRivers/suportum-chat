# 22 - Ordenes que llegan por pago: panel de Integraciones y UI de ordenes nuevas - Frontend

> **Feature ID:** f22
> **Contraparte:** `backend/features/21-feature-order-intake.md` (b21). Leer su seccion 1 (modelo de dos claves) y 3 (contrato).
> **Dependencias:** f20 (tarjetas de ordenes), f21 (filtros compartidos), AdminSettings
> **Origen:** pedido del usuario (2026-12-02): las ordenes que envia el sitio del comercio tras un pago deben guardarse en
> la DB del proyecto y pintarse en vivo en la app Ordenes; el admin debe poder gestionar la clave que usa su backend.

## 1. Alcance

1. **Ordenes de origen externo en la UI** (tarjeta, detalle, filtros, tiempo real).
2. **Panel "Integraciones" en Ajustes (solo admin)**: muestra la `api_key` publica con su fragmento de instalacion, y gestiona
   las claves de servidor (crear, ver prefijo y ultimo uso, revocar) con el flujo de "se muestra una sola vez".
3. Ninguna llamada de ingreso de ordenes sale del navegador: la UI nunca usa ni guarda una clave `sk_`.

## 2. Cambios en el modelo de la orden (`store/orderStore.ts`)

`Order` gana: `source: 'chat' | 'api'`, `reference: string` (la de Suportum, `ORD-XXXXXXXX`, derivada del `id`; el `id` uuid es la identidad real), `payment_id?: string | null` (id de pago del comercio: texto libre, NO unico, nunca se usa como llave de React ni de lookup), `external_order_id?: string | null`, `customer_email?: string | null`; `client_id` pasa a
`string | null` y `client_name` siempre llega resuelto por el backend (usuario, o nombre/correo del comprador). Revisar todos los
usos de `client_id` y `client_name` (filtros de asignacion, busqueda en `lib/orderView.ts` que debe incluir `customer_email`,
`payment_id`, `external_order_id` y la referencia (con o sin `ORD-`), tarjeta, detalle) para que `null` no rompa nada. Lectura defensiva en `lib/orderDetails.ts` de los campos
nuevos de `details` que escribe el backend: `payment` (`id`, `provider`, `status`) e `items` (lista de
`sku`, `name`, `quantity`, `unit_amount`), con las mismas reglas de tipos inesperados (se ignoran, nunca lanza) y con tests.

## 3. Experiencia de las ordenes recien llegadas

- **Tarjeta**: marcador discreto de origen cuando `source === 'api'` (icono `Globe` o `CreditCard` de lucide + texto corto
  "Web"/"Web" o "Pago", clave i18n) junto a la referencia; mostrar `Pagado` con el importe cuando `payment.status === 'paid'`.
  El cliente muestra `client_name` y, si no tiene cuenta (`client_id === null`), un detalle sutil "Invitado".
- **Tiempo real**: cuando llega `order:updated` con `action: 'created'` de otra persona, la tarjeta entra con la pulsacion
  `order-card--fresh` (ya existe) aunque este en otra pagina: si no esta en la pagina visible, un aviso discreto
  "N ordenes nuevas" (boton) en la barra de la lista que al pulsarlo vuelve a la pagina 1 y limpia el aviso. Sin sonido.
  Respeta `prefers-reduced-motion`.
- **Insignia en el launcher**: la app Ordenes del home muestra un contador de ordenes nuevas sin ver (llegadas por socket mientras
  la app no estaba abierta o la lista no estaba en la pagina 1) usando el mecanismo de notificaciones existente
  (`notificationStore`, ver como lo usan Tickets o Buzon); se limpia al abrir la app. Solo agent y admin.
- **Filtros** (en `lib/orderView.ts` y `OrderFilters`): nuevo grupo "Origen" con pildoras `Todos | Chat | Web` (solo staff) y
  busqueda que tambien encuentra por `payment_id`, `external_order_id`, referencia y correo del comprador (asi el staff localiza la orden cuando el comprador abre un ticket citando su comprobante).
- **Detalle** (`OrderDetail`): seccion "Pago" (proveedor, id de pago, estado, importe) y "Articulos" (lista de items con
  cantidad e importe) cuando existan; fila "Comprador" con correo, "Referencia" (`ORD-XXXXXXXX`, la que el comprador cita en un ticket) e "ID de pago" con el `payment_id` del comercio, cada uno con boton de copiar y feedback visual, sin `alert`. Si el mismo `payment_id` aparece en otras ordenes de la lista cargada, aviso "ID de pago repetido en N ordenes" (informativo, no bloquea). Orden de invitado: se muestra "Invitado" y el correo, sin avatar de usuario.
- Los datos externos (titulos, notas, nombres, `details`) son texto no confiable: solo como texto de React, nunca HTML,
  y con recorte/`overflow-wrap` para valores largos.

## 4. Panel "Integraciones" (solo admin)

Ubicacion: una seccion mas de `organisms/AdminSettings.tsx` (o un organismo nuevo `IntegrationsPanel` dentro de Ajustes si
AdminSettings ya es muy grande), visible solo para `role === 'admin'` (defensa en profundidad como en Usuarios: no monta si
el rol no es admin).

1. **Clave publica del proyecto**: muestra la `api_key` actual con boton Copiar y el fragmento de instalacion del widget
   (`<SupportumChat apiKey="..." apiUrl="..." />`) para pegar en el sitio. Texto breve: "Esta clave es publica. Identifica el
   proyecto en el navegador y no sirve para confirmar pagos." Muestra el dominio vinculado si el backend lo expone; si no,
   omitirlo (no inventar endpoints: usar solo lo que ya devuelve la API; si falta, dejar nota en la spec).
2. **Claves de servidor**: lista (etiqueta, prefijo `sk_live_ab12...`, creada, ultimo uso relativo, IPs permitidas, estado
   activa o revocada) y boton "Crear clave" (etiqueta obligatoria, IPs opcionales, validacion cliente basica de IP; el
   backend manda). Al crear se abre un dialogo que muestra la clave completa **una sola vez** con boton Copiar y aviso claro
   ("Guardala ahora en las variables de entorno de tu servidor. No podras verla de nuevo. Nunca la pongas en el navegador");
   cerrar el dialogo la elimina de la memoria (no guardarla en stores persistentes, ni en `localStorage`, ni en logs). El
   estado de la clave vive solo en el estado local del dialogo.
3. **Revocar** con `ConfirmDialog` ("las integraciones que la usan dejaran de funcionar") y error generico `errors.<CODE>`.
4. **Ayuda** colapsable "Como enviar una orden": ejemplo `curl` del contrato de la seccion 3.1 del backend (con
   `$SUPORTUM_SECRET_KEY` como variable, nunca una clave real) y enlace/mencion a `docs/integrations/order-intake.md`.
5. Estados de carga, vacio ("Aun no hay claves de servidor"), error con reintento y limite de 5 claves (boton deshabilitado con
   explicacion).
6. Cliente HTTP: reutilizar `apiClient`; hook `useServerKeys` con retornos controlados (sin `throw` hacia la UI), store solo en
   memoria con `reset()` en `sessionReset` al cerrar sesion. La clave en claro nunca pasa por el store.

## 5. Arquitectura y archivos

| Capa | Archivo | Rol |
|---|---|---|
| lib | `lib/orderDetails.ts` | lectura defensiva de `payment` e `items` (+ tests) |
| lib | `lib/orderView.ts` | filtro por origen, busqueda ampliada (+ tests) |
| lib | `lib/serverKeys.ts` | tipos, validacion de IP y de etiqueta, formateo del prefijo (+ tests) |
| store | `store/orderViewStore.ts` | filtro `source` y aviso de nuevas (+ tests) |
| store | `store/serverKeyStore.ts` | lista de claves (sin la clave en claro) y `reset()` |
| hook | `hooks/useServerKeys.ts` | crear, listar, revocar |
| molecule | `molecules/OrderSourceMark.tsx`, `molecules/CopyField.tsx` | marcador de origen; campo de solo lectura con Copiar |
| organism | `organisms/IntegrationsPanel.tsx`, `organisms/ServerKeyDialog.tsx` | panel y dialogo de una sola vista |
| styles | `styles/organisms/integrations.css` y ajustes en `orders.css` | todo el CSS nuevo |
| i18n | `i18n/es.ts`, `i18n/en.ts` | claves nuevas `integrations.*` y `orders.source.*`, `orders.payment.*`, `orders.guest`, `errors.*` nuevos |

## 6. Reglas obligatorias

Las del CLAUDE.md del proyecto: aislamiento f19 (sin CSS global, sin `rem`, hover solo en `@media (hover: hover)`, fuentes
genericas, keyframes `suportum-*`), cero estilos inline salvo custom properties, sin `throw`, sin em dash, inputs de 16 px,
Lucide como unica libreria de iconos. El portapapeles se usa solo desde un gesto del usuario (boton Copiar) con
`navigator.clipboard.writeText` envuelto en `try/catch` y respaldo silencioso; nunca leer el portapapeles. No guardar claves
ni datos de comprador en `safeStorage`.

## 7. Verificacion (proporcional)

`pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`. Tests de las funciones puras y de los stores. Sin
navegador, sin servidores, sin reviewers. Dependiendo de b21: construir contra el contrato de su seccion 5 (claves) y la
seccion 3.4 (shape de orden); si algo del contrato cambia al implementar el backend, el agente de backend lo anota en su spec
y el de frontend lo ajusta.

## 8. Fuera de alcance

Vincular ordenes de invitado a cuentas, webhooks hacia el comercio, reembolsos, edicion de claves, rangos de IP, firma HMAC.

## 9. Decisiones de implementacion (2026-12-02)

**Modelo y lectura defensiva.** `Order.client_id` pasa a `string | null`; `source`, `reference`, `payment_id`, `external_order_id` y `customer_email` son opcionales
(datos viejos sin esos campos cuentan como `chat`). Ningun uso de `client_id` en la UI de ordenes lo exigia: la tarjeta y el
detalle solo leen `client_name`. `lib/orderDetails.ts` suma `readPayment`, `isPaid`, `readItems` (tope 50, cada campo con tipo
inesperado queda en `null`, un elemento sin `sku` ni `name` se descarta), `readSource`, `isGuestOrder` y `readExternalText`.
`payment` e `items` salen de la lista generica de detalles solo cuando su contenido es usable; si no, caen ahi como cualquier clave
(un `items: 3` heredado no desaparece).

**Filtro Origen y busqueda.** `SourceFilter` (`all | chat | api`) vive en `lib/orderView.ts` y en `orderViewStore`; en la UI se
muestra como pildoras `Todos | Chat | Web` (solo staff). Cuenta en el badge de filtros aplicados solo para staff. `orderSearchText`
suma `reference` (con o sin `ORD-`, por subcadena), `payment_id`, `external_order_id` y `customer_email`.

**Aviso "N ordenes nuevas".** `OrdersList` compara la lista contra la anterior (`newOrderIds`) y suma al aviso solo las nuevas que
pasan los filtros actuales y no estan en la pagina visible (`countOffPage`). La primera lista no cuenta. Pulsar el boton llama a
`showNewOrders`: pagina 1 y orden por actividad descendente (lo mas nuevo arriba), y limpia el aviso. Llegar a la pagina 1 con el
paginador tambien lo limpia. La pulsacion `order-card--fresh` ya existente cubre la tarjeta aunque cambie de pagina.

**Insignia del launcher.** `notificationStore` guarda `newOrders` (ids sin repetir) y `ordersOpen`. El hook global
`useOrderIntakeAlert`, montado en `FloatingWidget` junto a `useMessageAlert`, se une a `orders:board` (y vuelve a unirse en cada
`connect`) y suma un `order:updated` con `action: "created"` si la app no esta abierta o su lista no esta en la pagina 1; una
orden propia nunca cuenta. `OrdersList` (staff) marca `ordersOpen` al montar y abrirla limpia el contador. El icono muestra un
numero (`99+` como tope) en `.app-icon-count`, no el punto titilante. Solo agent y admin; un agente bloqueado queda mudo.

**Detalle.** Cabecera con `OrderSourceMark`; datos clave "Comprador" (correo), "Referencia" (`ORD-...`) e "ID de pago" (cada uno con `CopyButton`) y "Pedido del comercio"; aviso "ID de pago repetido en N ordenes mas" si `countSamePaymentId` encuentra otras ordenes con el mismo texto en la lista cargada (el `id` uuid es la identidad, `payment_id` nunca es llave ni lookup), "Invitado"
como pista junto al nombre cuando `client_id` es `null`; secciones "Pago" (proveedor, estado, importe; el id de pago va en los datos clave) y
"Articulos" (nombre o sku, cantidad e importe unitario con la moneda de la orden). Todo es texto de React con `overflow-wrap`.

**Panel Integraciones.** `IntegrationsPanel` se monta al final de `AdminSettings` y no renderiza nada si `role !== 'admin'`
(`useServerKeys` ni siquiera se ejecuta). Capas: `lib/serverKeys.ts` (puro: lectura defensiva, validacion, IPv4 e IPv6 propios,
orden y tope de 5 activas), `lib/serverKeysApi.ts` (REST sin `throw`, resultados explicitos), `store/serverKeyStore.ts` (solo
metadatos, `serverKeyGate`, `reset()` en `resetStaffStores` de `sessionReset`) y `hooks/useServerKeys.ts`. El store no tiene
ningun campo para la clave: `parseServerKey` descarta `key` antes de tocarlo.

**Clave en claro, una sola vista.** `createServerKey` devuelve `{ ok: true, secret, key }`; el panel guarda `secret` solo en un
`useState` local y lo pasa por prop a `ServerKeyDialog`, que se desmonta (y el padre la suelta con `setCreated(null)`) al terminar
su salida. El dialogo reutiliza el lenguaje de `ConfirmDialog` (overlay, bloqueo modal, foco atrapado, cede ante el aviso de sesion).
A proposito Escape no lo cierra: la clave no es recuperable, solo el boton "Ya la guarde". Nunca va a stores, `safeStorage`, logs ni
URL, y la UI jamas llama a `/integrations/orders`.

**Revocar.** `ConfirmDialog` con tono `danger`; el error del dialogo es el texto generico `integrations.revokeDialog.error`. Los
errores de crear pasan por `errors.<CODE>` (con respaldo a `errors.INTERNAL_ERROR`); se agrego `errors.LIMIT_REACHED`.

**Clave publica y dominio.** Se muestra la `api_key` de `GET /projects/me` (la nueva tras rotar) y el fragmento
`<SupportumChat apiKey apiUrl />`. El dominio vinculado NO se muestra: `GET /projects/me` no lo expone y no se inventaron endpoints.
Si el backend lo agrega, basta una fila en `IntegrationsPanel`.

**Copiar.** `CopyField` reutiliza el atomo `CopyButton` (solo `navigator.clipboard.writeText` desde el clic, dentro de `try/catch`,
sin leer nunca el portapapeles).

**Pruebas.** `tests/orderPayment.test.mts`, `tests/orderIntake.test.mts` y `tests/serverKeys.test.mts` (funciones puras, stores de
vista, notificaciones y claves, fragmentos). `serverKeysApi`, el hook y los componentes no tienen prueba propia (sin DOM, y
`lib/api` no carga en `node --test`), por eso la logica se mantuvo en `lib/` y en stores sin red.

**Supuestos de contrato que b21 debe confirmar.**
- `GET /integrations/keys` devuelve `{ keys: [{ id, label, key_prefix, allowed_ips, created_at, last_used_at, revoked_at }] }` con
  `allowed_ips` como arreglo o `null` (tambien se acepta el JSON en texto). Verificado contra `integrations.py` al escribir esto.
- `POST /integrations/keys` devuelve 201 con `{ key, id, label, key_prefix, created_at, allowed_ips }`; `DELETE` devuelve 204.
- El evento `order:updated` de una orden de ingreso trae `action: "created"` y el shape de orden con `source`, `reference`, `payment_id`, `external_order_id`,
  `customer_email` y `client_id` posiblemente nulo. El room `orders:board` solo admite agent y admin.
- Un codigo de error sin entrada en `errors.*` cae al mensaje generico, nunca se muestra el codigo crudo.

**Limites conocidos.** El contador del launcher y el aviso de la lista son solo en memoria (no sobreviven a recargar). Una orden
nueva oculta por los filtros actuales no genera aviso en la lista (pero si cuenta para el launcher si la app esta cerrada).

**Ayuda del panel.** El texto colapsable aclara que el comercio debe enviar `payment.id` y `customer.email` en cada orden; el `curl` de ejemplo incluye `payment.id` y `external_order_id`.

## Ajustes de revision

- **Insignia del launcher:** `showNewOrders` y `changePage(1)` vacian tambien `newOrders` de `notificationStore` (`clearNewOrders`), ademas de limpiarse al abrir la app. Cambiar filtros o busqueda limpia el aviso "N ordenes nuevas" de la lista.
- **Primera orden en vivo:** `newOrderIds(previous, orders, hadLoaded)` usa un indicador de lista ya cargada en lugar de `size === 0`: con la lista cargada y vacia, la primera orden en vivo avisa.
- **Clave sk_ ilegible si falla el portapapeles:** `CopyButton` informa cada intento (`onResult`); `CopyField` muestra un mensaje visible con `aria-live` (`integrations.dialog.copyFailed`). En el dialogo de clave el valor se ve completo (`white-space: normal`, `overflow-wrap: anywhere`) y se selecciona de un toque (`user-select: all`).
- **Cierre de sesion en vuelo:** `createServerKey` captura usuario y proyecto antes del post; si la sesion cambio al responder, descarta el resultado (`AUTH_SESSION_REVOKED`) y no deja metadatos en el store.
- **Limite actualizado:** una orden nueva oculta por los filtros actuales sigue sin generar aviso en la lista.

