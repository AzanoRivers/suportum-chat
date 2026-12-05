# 23 - Reclamo de compras y listado de ordenes paginado en el servidor - Frontend

> **Feature ID:** f23
> **Contraparte:** `backend/features/22-feature-orders-claim-and-listing.md` (b22). Contrato en sus secciones 1.2 y 2.1 a 2.2.
> **Dependencias:** f20 (tarjetas), f21 (filtros compartidos), f22 (ordenes externas)
> **Origen:** pedido del usuario (2026-12-02): el comprador debe poder asociar su compra al correo del chat, y la lista de
> ordenes debe paginar, filtrar, buscar y ordenar en el servidor.

## 1. Reclamar una compra (solo rol client)

- En la app Ordenes del cliente, boton secundario "Vincular una compra" junto a "Nueva orden" (en el mismo grupo de la barra,
  sin ocupar otra fila). Abre un dialogo (reutilizar el patron de `ConfirmDialog`/dialogos existentes, foco atrapado, Escape
  cierra) con: texto breve de para que sirve ("Si compraste en el sitio, vincula tu compra con tu cuenta usando los datos de tu
  comprobante"), campo "Referencia" (placeholder `ORD-1A2B3C4D`, se normaliza a mayusculas y sin espacios), campo "ID de pago"
  (texto libre, trim), el correo de la cuenta mostrado de solo lectura con la nota "Debe coincidir con el correo de la compra",
  y boton "Vincular".
- Inputs de 16 px minimo, `autocomplete="off"`, `autocapitalize="characters"` solo en referencia. Validacion cliente basica
  (referencia con formato `ORD-` + 8 hex o 8 hex; id de pago no vacio, max 200); el backend manda.
- Exito: cierra el dialogo, muestra un aviso breve de confirmacion, la orden aparece en la lista (el evento `order:updated` o
  un refetch) y la tarjeta hace el pulso. Fallo: UN SOLO mensaje generico ("No encontramos una compra con esos datos para tu
  correo. Revisa tu comprobante.") sin distinguir causas; `429` muestra "Demasiados intentos, vuelve a intentar mas tarde"
  con el `Retry-After` si llega. Mientras envia, boton deshabilitado y spinner. Sin `throw` hacia la UI.
- Cliente HTTP: `apiClient.post('/api/v1/orders/claim', ...)` dentro de un hook `useClaimOrder` con retornos controlados. Nunca
  guardar referencia ni id de pago en stores persistentes ni `safeStorage`; solo estado local del dialogo, limpiado al cerrar.
- No se muestra para agent ni admin.
- Ayuda en la pantalla vacia del cliente: "Si compraste en el sitio, vincula tu compra".

## 2. Lista de ordenes paginada en el servidor

Hoy `orderStore` carga todo y `OrdersList` filtra, ordena, busca y pagina en memoria. Pasa a ser dirigida por el servidor.

- `orderStore.fetchPage(params)` llama `GET /api/v1/orders` con los parametros de b22 y guarda `orders` (solo la pagina visible),
  `total`, `counts`, `types`. Una sola peticion en vuelo por vista, con `createFetchGate` (descarta respuestas viejas) y
  conservando la pagina anterior mientras llega la nueva (sin parpadeo ni vaciar la grilla).
- `lib/orderQuery.ts` (pura, con tests): convierte el estado de `orderViewStore` (estados, tipos, prioridad, asignacion, origen,
  busqueda, orden, direccion, pagina, tamano) en `URLSearchParams` y viceversa para comparar; `orderViewStore` sigue siendo la
  fuente de verdad de la vista. La busqueda se aplica con debounce de 300 ms y minimo 0 caracteres (vacio = sin filtro); los
  demas cambios disparan la peticion de inmediato. Cambiar filtro, busqueda, orden o tamano vuelve a pagina 1.
- Contadores de las pildoras de estado y lista de tipos salen de `counts` y `types` de la respuesta (no de la pagina).
- Paginacion con `total` del servidor (`Pagination`, `lib/pagination` ya existentes); la pagina se re-acota si `total` baja.
- Tiempo real (`order:updated`): `updated` => si el id esta en la pagina visible se reemplaza en el lugar (y se refrescan
  `counts` con un refetch debounced de 600 ms); si no esta, solo refetch debounced porque podria entrar o salir de los filtros.
  `created` => no se inserta a mano: aumenta el aviso "N ordenes nuevas" (ya existe, f22) y, si la vista esta en pagina 1 con
  orden por actividad o creacion descendente y sin busqueda, refetch debounced de 600 ms para mostrarla. Reconexion de socket =>
  refetch. Los eventos de ordenes que el usuario no deberia ver (cliente) ya no llegan (room de staff).
- `lib/orderView.ts` conserva solo lo que siga usando la UI (por ejemplo etiquetas, defectos, conteo de filtros aplicados); lo
  que se movio al servidor (filtrar, buscar, ordenar en memoria) se elimina junto con sus tests, y se reemplaza por tests de
  `orderQuery`. No dejar codigo muerto.
- Estados de la lista: primera carga (spinner), refresco (la grilla queda, con un indicador discreto de carga en la barra),
  error con reintento (ConnectionGate ya existe), vacio y "ninguna coincide" como hoy.
- La insignia del launcher y el aviso de nuevas (f22) siguen funcionando; `useOrderIntakeAlert` no depende de la lista completa.
- `OrderDetail` y `selectedOrder` siguen igual; el aviso de "ID de pago repetido" (f22) ya no puede basarse en la lista completa:
  pedirlo al servidor con `GET /orders?q=<payment_id>&limit=5` (o equivalente) al abrir el detalle de una orden `api`, y contar
  las otras con el mismo `payment_id`; si falla, se omite el aviso en silencio.
- Rendimiento: `OrderCard` memo con props estables; sin recalculos de filtros en el cliente.

## 3. Reglas obligatorias
Las del CLAUDE.md (aislamiento f19, sin estilos inline salvo custom properties, sin `throw`, sin em dash, hover solo con
`(hover: hover)`, sin `rem`, fuentes genericas, keyframes `suportum-`). Verificacion: `pnpm typecheck`, `pnpm test`,
`pnpm build`, `node scripts/audit-css.mjs`. Sin navegador, sin servidores, sin reviewers, sin commit.

## 4. Decisiones (2026-12-02)

**Contrato alineado con el backend** (`backend/app/api/v1/orders.py`). Parametros: `limit`, `offset`, `status` (csv), `type` (csv, hasta 20), `priority`, `assignment` y `source` (solo staff), `q` (hasta 100), `sort` y `dir`. El valor `all` de prioridad, asignacion y origen no se envia (el servidor solo acepta `chat|api` y `low|normal|high|urgent`); estados vacios o los cinco = sin filtro. Respuesta: `orders`, `total`, `limit`, `offset`, `counts`, `types`. Reclamo: `POST /api/v1/orders/claim` con `{ reference, payment_id }`; todo fallo de datos es `404 NOT_FOUND` y el limite es `429 RATE_LIMITED` con `Retry-After`.

**Consulta.** `lib/orderQuery.ts` (pura) convierte la vista de `orderViewStore` en una cadena canonica (orden fijo de parametros, estados en su orden natural): esa cadena es a la vez lo que se pide y la llave de comparacion, asi que no hay `parse` inverso. `fetchPage` recibe esa cadena (no un objeto `URLSearchParams`).

**Carga.** `lib/pageLoader.ts` envuelve `createFetchGate`: una sola peticion en vuelo, la ultima consulta gana (una distinta descarta la respuesta anterior al llegar), la misma consulta reutiliza la peticion y `force` descarta la vigente (eventos en vivo). `orderStore` solo guarda `orders` (pagina), `total`, `counts`, `types`, `shownQuery` y `query`; un fallo o una consulta nueva en curso no vacian la pagina anterior (`refreshing` marca el refresco, `isLoading` solo la primera carga). `listLoad` se reutiliza tal cual.

**Debounce.** La busqueda espera 300 ms (`ORDER_SEARCH_DEBOUNCE_MS`, ahora parametro `debounceMs` de `SearchMenu`, que antes tenia 200 fijo) y el resto de cambios pide de inmediato. Los eventos en vivo usan `createDebouncer` (`lib/debounce.ts`, temporizadores inyectables) con 600 ms.

**Tiempo real** (`useOrderListSync`, solo con la lista montada). `updated`: reemplazo en el lugar si la orden esta en la pagina y refetch debounced (contadores y filtros). `created`: nunca se inserta; refetch debounced y, solo para el staff y solo si la vista NO es "lo mas nuevo arriba" (pagina 1, actividad o creacion descendente, sin busqueda), suma al aviso "N ordenes nuevas". En esa vista el refresco la muestra y un aviso sobraria (interpretacion de "aumenta el aviso y, si..., refetch": el aviso es para lo que no se ve). Reconexion: refetch. `useOrderIntakeAlert` no cambio (ya dependia solo del evento y de `page`).

**Estados vacios.** Sin la lista completa, "Aun no hay ordenes" se decide con `total` y la suma de `counts` (sin filtros distintos del de estado). Con filtros de tipo, prioridad, asignacion, origen o busqueda la accion es "Limpiar filtros"; si solo restringe el estado, "Ver todas".

**Conteo de la barra.** "N de M": N = `total` (pasa todos los filtros), M = suma de `counts` (pasa todos menos el de estado). Antes M era todo lo cargado.

**Pulso de tarjetas.** `useFreshIds` compara solo contra la ultima pagina de la MISMA consulta (cambiar de pagina o filtro no pulsa). Limite: una tarjeta que entra a la pagina porque otra salio (corrimiento) tambien pulsa en un refresco en vivo.

**Eliminado.** `filterOrders`, `sortOrders`, busqueda en memoria, `countByStatus`, `typesOf`, `resetShowsOrders`, `newOrderIds`, `countOffPage` y `useNewOrderNotice`, junto con sus pruebas; `useOrders` se divide en `useOrderListSync` (lista) y `useOrderActions` (crear y cambiar estado). `OrderDetail` y `OrderCreateForm` ya no reciben `apiUrl` ni `apiKey` (no los usaban).

**Id de pago repetido.** `useSamePaymentCount` pide `GET /orders?q=<payment_id>&limit=10` al abrir el detalle de una orden `api` y cuenta las otras con el mismo texto (`countSamePaymentId`, se conserva). Si falla, sin aviso. Limite: `q` busca en varios campos, asi que con muchas coincidencias ajenas podria quedar fuera una repetida real (tope de 9 otras).

**Reclamo.** `OrderClaimDialog` (organismo, patron de `ConfirmDialog`/`ServerKeyDialog`) con foco atrapado y Escape. Referencia en mayusculas y sin espacios, se envia siempre con prefijo `ORD-`; id de pago recortado (max 200). El correo se lee de `GET /users/{id}` solo para mostrarlo; si no llega, un guion. Un solo texto para todo fallo de datos (404, 400, 422); `429` con minutos si llega `Retry-After`; red y error general usan los textos generales. Ni referencia ni id de pago salen del estado local del dialogo. `ApiError` gana `retryAfter` (segundos). Exito: aviso `FeedbackBanner` de 5 s y refetch inmediato (tambien llega `order:updated`).

**Boton de la barra.** "Vincular una compra" es un boton secundario solo con icono (`aria-label` y `title` con el texto) para que quepa junto a "Nueva orden" sin otra fila; el texto completo esta en el dialogo y la pantalla vacia del cliente lo menciona.

**Transicion de la grilla.** La coreografia de salida y entrada sigue atada a `viewChange`; como la pagina nueva llega despues de la peticion, puede verse la pagina anterior reentrar un instante antes del reemplazo (la grilla nunca se vacia).

**Verificacion.** `pnpm typecheck`, `pnpm test` (820 pruebas), `pnpm build` y `node scripts/audit-css.mjs` sin errores. Pruebas nuevas: `orderQuery`, `pageLoader` (incluye debounce) y `orderClaim`.
