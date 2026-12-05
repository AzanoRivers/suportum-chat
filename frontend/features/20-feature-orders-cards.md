# 20 - App Ordenes: tarjetas en grilla, filtros, detalle y datos de prueba - Frontend

> **Feature ID:** f20
> **Contraparte:** `backend/features/20-feature-orders-seed.md` (solo datos de prueba, sin cambios de API ni de esquema)
> **Dependencias:** f04 (Orders), f13 (tarjetas de Tickets), f05 (Usuarios), f07 (pulido)
> **Origen:** pedido del usuario (2026-12-01): la app Ordenes es un tablero Kanban de 5 columnas que se ve mal en este diseno.
> Hay que replantear como mostrar las ordenes con la misma linea visual de Usuarios y Tickets, con filtros y un buen detalle.

## 1. Analisis de la linea visual (lo que se reutiliza)

Usuarios y Tickets ya fijaron el lenguaje. Ordenes lo adopta sin inventar uno nuevo:

- **Grilla de tarjetas** `auto-fill` (`minmax(min(100%, 150px), 1fr)`, gap 8 px). Sin media queries por ancho de pantalla.
- **Tarjeta con acento por estado** (`--card-accent`): borde superior pleno, fondo con tinte suave (`color-mix`), brillo en hover
  solo en `@media (hover: hover)`, entrada escalonada con `--i` (solo primera carga), `prefers-reduced-motion` respetado.
- **Barra superior** siempre visible: boton Filtros con contador, busqueda (`SearchMenu`), conteo y tamano de pagina (`PageSizeMenu`).
- **Panel plegable** (`Collapse`) con pildoras (`StatusPill`) y controles segmentados (`SegmentedControl`).
- **Estado de vista en un store** de zustand en memoria con `reset()` al cerrar sesion (sobrevive a abrir un detalle y volver).
- **Paginacion** (`Pagination`, `lib/pagination`), transicion de grilla (`useListTransition`), vacio con "Limpiar filtros".
- Cero estilos inline salvo custom properties; CSS en archivo del modulo; sin `rem`; fuentes genericas; keyframes `suportum-`.

Lo que NO funciona hoy y se elimina: tablero de 5 columnas con scroll horizontal (`OrdersBoard` kanban, `OrdersColumn`, boton
expandir y `boardStore` si queda sin uso), `ClientOrders` como lista de filas, `OrderDetail` plano con clases utilitarias.

## 2. Convencion de `details` (sin cambio de esquema)

`details` sigue siendo JSON libre. Para que la UI muestre lo importante, se reconocen claves opcionales (todas opcionales,
la UI nunca falla si faltan o tienen otro tipo):

| Clave | Tipo | Uso en la UI |
|---|---|---|
| `priority` | `"low" \| "normal" \| "high" \| "urgent"` | marcador de prioridad en la tarjeta, filtro y orden |
| `amount` | numero | importe, mostrado en la tarjeta y detalle, orden por importe |
| `currency` | texto (`"USD"`, `"EUR"`, ...) | acompana a `amount` (`Intl.NumberFormat`, con respaldo si el codigo es invalido) |
| `reference` | texto | codigo corto visible (por ejemplo `ORD-1042`); si falta se deriva de los 6 primeros caracteres del id |
| `notes` | texto | parrafo en el detalle |
| `due_at` | fecha ISO | fecha limite; se marca "vencida" si ya paso y la orden no esta completed/cancelled |
| claves que empiezan por `_` | cualquiera | internas (por ejemplo marca de datos de prueba): nunca se muestran |

Cualquier otra clave se muestra en el detalle como lista etiqueta/valor (clave humanizada: `_` y `-` a espacio, primera letra
en mayuscula). Valores: texto, numero, booleano (Si/No), fecha ISO reconocible formateada; objetos y listas se muestran como
JSON compacto truncado. Todo se renderiza como texto de React (nunca HTML).

Logica pura en `lib/orderDetails.ts`: `readPriority`, `readAmount` (numero + moneda), `readReference(order)`, `readDueAt`,
`isOverdue(order, now)`, `extraDetails(details)` (pares visibles, sin claves `_`, ya formateados). Defensiva: tipos inesperados
se ignoran, nunca lanza.

## 3. Experiencia

### 3.1 Lista (agent, admin y client comparten organismo; el client la ve de solo lectura)
1. **Tarjeta** (`molecules/OrderCard`, reemplaza a la actual): acento por estado; cabecera con punto/estado y, si hay, marcador
   de prioridad (`high` y `urgent` con icono y color; `low` y `normal` discretos o ausentes); referencia en monoespaciada;
   titulo (2 lineas); chip de tipo; importe si existe; cliente (icono `User`) y agente (icono `Headset`, "Sin asignar" si no hay);
   fechas con icono (`Creada` y `Actualizada`, relativas, fecha completa en `title`); si esta vencida, marca "Vencida".
   Elemento entero clicable, minimo 44 px, foco visible. Sin menu de acciones en la tarjeta (las acciones viven en el detalle).
2. **Barra**: boton Filtros con contador, busqueda, conteo `n de total` con tamano de pagina.
3. **Panel plegable** (por defecto cerrado):
   - **Estado**: pildoras multi-seleccion con el contador por estado (calculado sobre la lista antes de filtrar por estado).
     Defecto: estados no finales (`pending`, `active`, `taken`); vacio = todos. Cada pildora activa con el color de su estado.
   - **Tipo**: pildoras generadas de los tipos presentes en los datos (orden alfabetico), multi-seleccion.
   - **Prioridad**: pildoras (todas, `urgent`, `high`, `normal`, `low`).
   - **Asignacion** (solo agent y admin): segmentado `Todas | Mias | Sin asignar`.
   - **Orden**: campo (`Actividad` | `Creacion` | `Importe` | `Prioridad`) y sentido (`Mas recientes/mayor` | `Mas antiguos/menor`,
     textos que se adaptan al campo).
   - Acciones rapidas "Todos" y "Limpiar", boton "Limpiar todo".
4. **Busqueda** (`lib/searchText`): titulo, referencia, tipo, cliente, agente. Sin distinguir acentos ni mayusculas.
5. **Paginacion**: tamano de pagina del `PageSizeMenu`, como Usuarios. La pagina se re-acota si la lista se achica.
6. **Tiempo real**: `order:updated` actualiza la lista; una tarjeta que cambia por socket hace una pulsacion breve del acento
   (clase `order-card--fresh`, quitada por temporizador, sin animar al reordenar por filtros). Respeta reduced-motion.
7. **Vacio**: "No hay ordenes" (client: invita a crear la primera); con filtros que no dejan nada: "Ninguna orden coincide" y
   boton "Limpiar filtros".
8. **Client**: mismas tarjetas y filtros salvo Asignacion; boton "Nueva orden" en la barra (abre `OrderCreateForm` como hoy).
   Tocar una tarjeta abre el detalle de solo lectura (puede cancelar su orden si esta `pending`).

### 3.2 Detalle (`OrderDetail` rehecho, aplica a los tres roles)
1. **Cabecera** con acento del estado: referencia, titulo, badge de estado, prioridad y, si existe, importe destacado.
2. **Linea de progreso** `pending > active > taken > completed` (componente `OrderProgress`): pasos hechos, actual y futuros;
   si esta `cancelled` se muestra el tramo recorrido y un paso final "Cancelada" en su color. Solo CSS + roles accesibles
   (`aria-label` con el estado actual).
3. **Datos clave** en rejilla de dos columnas (una en ancho minimo): cliente, agente (o "Sin asignar"), tipo, creada, actualizada,
   fecha limite (con marca de vencida).
4. **Notas** (parrafo) y **Detalles** (lista etiqueta/valor de `extraDetails`).
5. **Acciones** al pie (como hoy, segun rol y estado) con estas diferencias: tomar una orden como `agent` envia `status: 'taken'`
   y `agent_id` propio en un solo PATCH (hoy solo cambia el estado y la orden queda sin agente); cancelar pide confirmacion con
   `ConfirmDialog`; mientras una accion esta en curso el boton queda deshabilitado; un fallo muestra `FeedbackBanner` con el
   mensaje generico `errors.<CODE>` (nunca `throw` hacia la UI, usar `runConfirmAction` o `try/catch` inmediato).
   El `useOrders(...).updateOrderStatus` se amplia (parametro opcional `agentId`) sin romper a sus llamadores.

## 4. Arquitectura (diseno atomico)

| Capa | Archivo | Rol |
|---|---|---|
| lib | `lib/orderDetails.ts` | claves reconocidas de `details` (seccion 2), formateo, `extraDetails`. Pura, con tests. |
| lib | `lib/orderView.ts` | `filterOrders`, `sortOrders`, `searchOrders` (+ indice), `countByStatus`, `typesOf`, `appliedOrderFilterCount`, constantes y defectos. Pura, estable, desempate por id, no muta, con tests. |
| store | `store/orderViewStore.ts` | filtros, orden, pagina, tamano, panel abierto, busqueda, `reset()` junto a los demas en `sessionReset`. Con tests. |
| molecule | `molecules/OrderCard.tsx` | tarjeta (memo). |
| molecule | `molecules/OrderProgress.tsx` | linea de progreso. |
| molecule | `molecules/OrderPriorityMark.tsx` | marcador de prioridad (reutilizado en tarjeta y detalle). |
| organism | `organisms/OrderFilters.tsx` | barra + `Collapse` + pildoras + orden. |
| organism | `organisms/OrdersList.tsx` | lista compartida (grilla, vacios, paginacion, tiempo real); `mode: 'staff' \| 'client'`. Reemplaza a `OrdersBoard`, `OrdersColumn` y el cuerpo de `ClientOrders`. |
| organism | `organisms/OrderDetail.tsx` | rehecho. |
| styles | `styles/organisms/orders.css` | todo el CSS nuevo, importado en `globals.css`; reutiliza clases `tickets-*` de barra y panel, `users-grid` solo si encaja, y define `order-card*`, `order-progress*`, `order-detail*`. |
| i18n | `i18n/es.ts` y `en.ts` | claves nuevas bajo `orders.*`; eliminar las que queden sin uso. |

Integracion: `AdminView` y `AgentView` pasan a `OrdersList mode="staff"`; `ClientView` a `OrdersList mode="client"` con detalle
(usa `SlideStack` y `useBackHandler` como `OrderAdminApp`). Eliminar archivos huerfanos (`OrdersBoard`, `OrdersColumn`,
`boardStore` si nadie mas lo usa) y sus exports en `organisms/index.ts` y `molecules/index.ts`.

## 5. Reglas obligatorias

Las del CLAUDE.md del proyecto (aislamiento f19, cero estilos inline salvo custom properties, sin `throw`, sin em dash,
`:hover` solo bajo `@media (hover: hover)`, sin `rem`, fuentes genericas, keyframes `suportum-*`, tokens de color existentes,
inputs de 16 px minimo, reglas de `context-iphone-bugs.md`).

## 6. Verificacion (proporcional)

`pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, SSR smoke. Tests nuevos para `orderDetails`,
`orderView` y `orderViewStore`. Sin navegador, sin servidores de prueba, sin reviewers. La prueba visual la hace el usuario con
los datos de prueba de la contraparte backend.

## 7. Fuera de alcance

Cambios de API o de esquema, historial de estados de la orden (no existe tabla), chat dentro de la orden, edicion de la orden,
asignacion de agente por parte del admin desde la UI, paginacion en servidor.

## 8. Decisiones de implementacion

- **Prioridad en el filtro:** seleccion unica (`all | urgent | high | normal | low`). Una orden sin `priority` cuenta como `normal`.
- **Contador del boton Filtros:** cuenta grupos que restringen (estado, tipo, prioridad y, solo en staff, asignacion). Con los
  estados por defecto (no finales) el contador ya muestra 1, igual que Tickets.
- **Contadores de las pildoras de estado:** sobre la lista tras busqueda, tipo, prioridad y asignacion, y antes de filtrar por estado.
- **Orden por importe y prioridad:** las ordenes sin importe van siempre al final; el desempate es por id ascendente.
- **Progreso de una orden cancelada:** no existe historial de estados. El tramo recorrido se deduce: con agente asignado llega
  hasta `taken`, sin agente solo `pending`. Es una aproximacion (una orden `active` sin agente cancelada muestra solo `pending`).
- **Tomar una orden:** solo un `agent` envia `agent_id` propio (el backend solo acepta asignar a usuarios con rol `agent`). Un
  `admin` que la toma solo cambia el estado.
- **Acentos:** `orders.css` agrega `status-accent--active|taken|completed|cancelled` y `status-accent--prio-urgent|prio-high`
  (los de ticket y `pending` ya existian). Tarjeta, paso de progreso y pildora comparten la misma clase.
- **Pulsacion en vivo:** `OrdersList` compara `updated_at` por id contra la lista anterior (la primera lista no cuenta); la marca
  `order-card--fresh` se retira a los 1600 ms.
- **Boton "Nueva orden":** reutiliza la clase `users-bar__invite`. `OrderCreateForm` no se modifico.
- Eliminados: `OrdersBoard`, `OrdersColumn`, `ClientOrders`, `boardStore`, claves i18n `orders.board|myOrders|expand|collapse` y
  `accessibility.expandBoard|collapseBoard`. `useOrders` ya no expone `byStatus`.

## 9. Ajustes posteriores

- **Contador de la barra:** en Ordenes el boton de `PageSizeMenu` muestra solo el tamano de pagina elegido (`label` opcional,
  compatible con Usuarios y Tickets, que siguen mostrando "n de total"). El conteo filtrado sigue en el `aria-label` y el `title`.
- **Rendimiento del scroll:** `.order-card` usa `content-visibility: auto` con `contain-intrinsic-size: auto 200px`. Como eso
  recorta lo pintado fuera de la tarjeta, el foco usa `outline-offset: -2px`, el pulso en vivo usa sombra interior y el hover ya
  no lleva brillo difuso (solo fondo y borde). Con una app abierta, el piso animado del launcher (`.app-launcher-grid::before`)
  queda pausado (`.os-launcher.is-hidden`), porque el launcher sigue montado fuera de pantalla.

### Panel de filtros compacto
- Solo Ordenes (`orders-panel*` en `orders.css`; Usuarios y Tickets conservan `tickets-panel*`). Una fila por grupo: etiqueta de
  76 px a la izquierda y controles a la derecha (wrap), con borde fino entre filas. Un unico "Limpiar filtros" arriba a la derecha
  reemplaza los "Todos/Limpiar" por seccion (quitar o poner estados es tocar las pildoras; la lista vacia equivale a todos).
- Pildoras y opciones segmentadas de 28 px de alto (36 px con `pointer: coarse`), fuente 12 px, gap 4 px. El campo de orden y el
  sentido comparten fila con wrap. Aria intacta: `aria-pressed` en pildoras, `radiogroup` en los segmentados, `role="group"` por fila.
- Alto aproximado del panel abierto en el widget pequeno (staff): antes ~590 px, ahora ~330 px (cerca del 56 %).

## Ajustes de revision

- **Tiempos al dia:** `OrdersList` usa `useMinuteClock` (un tick por minuto, en pausa con la pestana oculta y al volver se renueva) y pasa `now` a `OrderCard` (memo): `vencida` y los tiempos relativos se recalculan sin re-renderizar entre ticks. `relativeTime(date, t, now)` acepta el instante.
- **Fecha limite solo con dia:** `due_at` en formato `YYYY-MM-DD` vence al final de ESE dia en hora local (`dueEndMs`), no a las 00:00 UTC. Con hora se usa tal cual.
- **Estado vacio por filtros:** "Limpiar filtros" solo se ofrece si volver a los estados por defecto muestra alguna orden (`resetShowsOrders`). Si solo hay ordenes en estado final, el boton es "Ver todas" (`showAll` del store: estados vacios, que equivale a todos).
- **Tipo seleccionado que desaparecio:** la lista de tipos incluye los seleccionados aunque ya no esten en los datos (`typesOf(orders, selected)`), para poder quitarlos del filtro.
- **Accesibilidad:** con `label` el boton de tamano de pagina muestra solo el tamano y el conteo filtrado se anuncia en un `span` `sr-only` con `aria-live="polite"`.
- **Estilos:** `order-card--overdue` tiene regla (borde lateral e inferior en el color de prioridad alta). Se quito la clase sin CSS `filter-bar__action-text` y `clearStatuses` (sin uso en la app).
- **Limite conocido:** el orden por importe compara el numero tal cual, sin conversion de moneda: con monedas distintas el orden es solo numerico y no equivale a valor real.

