# 21 - Filtros compartidos (barra y panel compacto) - Frontend

> **Feature ID:** f21
> **Origen:** pedido del usuario (2026-12-01): aplicar la compactacion del panel de filtros de Ordenes (f20) a todos los menus con
> filtros y evitar que cada vista repita (y diverja) el patron.

## 1. Inventario

| Organismo | Barra | Panel (grupos) | Propio del dominio |
|---|---|---|---|
| `TicketFilters` | Filtros, orden actual, busqueda, tamano | estado (8 pildoras con color), orden (campo + sentido) | estados de ticket, `appliedFilterCount`, atajo "Todos" |
| `UserFilters` | Filtros, busqueda, tamano, Invitar | rol (segmentado), estado (segmentado), bloqueados (pildora con contador) | roles, `countBanned`, accion Invitar |
| `OrderFilters` | Filtros, busqueda, tamano (solo "20"), Nueva orden (cliente) | estado con contadores, tipo, prioridad, asignacion (staff), orden | estados, tipos de los datos, prioridad, `appliedOrderFilterCount` |
| `InboxFilters` | Filtros, busqueda, tamano, hueco de accion (Iniciar chat) | estado (segmentado), no leidos (pildora con contador) | `appliedInboxFilterCount`, popover de la accion |

Comun a los cuatro: boton Filtros con chevron e insignia de filtros aplicados, `SearchMenu`, `PageSizeMenu` (un solo popover abierto a
la vez), panel plegable (`Collapse`, cerrado por defecto, `aria-controls`/`aria-expanded`), grupos de pildoras (`StatusPill`) y
segmentados (`SegmentedControl`), una accion de limpiar. Propio: las opciones, los contadores, el estado en cada store y la accion
extra de la barra.

## 2. Recomendacion y decision

Si se puede compartir, sin logica de dominio. Tres moleculas presentacionales y un unico CSS:

- `molecules/FilterBar`: boton Filtros (icono, titulo, insignia, chevron) y un hueco `children` para busqueda, tamano y accion.
- `molecules/FilterPanel`: `Collapse` con `id` para `aria-controls`, cabecera con un solo "Limpiar filtros" y las filas.
- `molecules/FilterRow`: micro-etiqueta (10 px, muted) como primer item del mismo flujo flex con wrap que los controles, sin
  columna fija; la fila es el `role="group"` con `aria-label` salvo que el hijo sea un `radiogroup` (`group={false}`). `action`
  opcional para una accion de fila.
- `styles/molecules/filter-panel.css` (importado en `globals.css`): clases `filter-box`, `filter-bar*`, `filter-panel*`,
  `filter-row*`, `filter-link*`, mas `status-pill` y `segmented` (base) con la compactacion acotada a `.filter-panel`: pildoras y
  opciones de 28 px y 12 px, gap 4, 36 px y 40 px con `pointer: coarse`, filas separadas por borde fino.
- Cada organismo es fino: arma sus filas con sus opciones y su store. Se mantienen sus helpers de conteo (cada dominio cuenta distinto).

**Politica de acciones:** un solo "Limpiar filtros" en la cabecera del panel (restablece filtros, orden y busqueda del store).
Una accion de fila solo cuando hace falta de verdad: unicamente los 8 estados de Tickets conservan "Todos". Se eliminan los
"Limpiar" por seccion (lista vacia equivale a todos). Las pildoras y segmentados fuera del panel (acciones del ticket) conservan
su tamano original.

## 3. CSS eliminado y huerfanos

- `tickets.css`: barra, panel, enlaces, `status-pill` base y `segmented` (ahora en `filter-panel.css`); `users.css`: boton Invitar
  (ahora `filter-bar__action`, tambien para "Nueva orden"); `orders.css`: panel compacto propio. Renombres en componentes:
  `tickets-bar*` a `filter-bar*`, `tickets-link*` a `filter-link*`. `inbox.css` conserva `inbox-filters` (container query).
- Ordenes: se quita `orders.filters.clear` (y la clave `clear` de filtros de Tickets, Usuarios y Buzon, sin uso) y las acciones de
  store `setStatuses`, `clearStatuses` y `clearTypes`, con su test. El store de Tickets conserva `setStatuses` y `clearStatuses`
  (usados por "Todos" y por otros tests).

## 4. Alto aproximado del panel abierto (widget pequeno, estimado a partir del CSS)

| Vista | Antes | Despues |
|---|---|---|
| Tickets | ~360 px | ~200 px |
| Usuarios | ~290 px | ~150 px |
| Ordenes (staff) | ~590 px | ~330 px |
| Buzon | ~200 px | ~110 px |

## 5. Decision final: etiqueta arriba

Primero se uso una columna fija de 76 px (desperdiciaba ancho) y luego la etiqueta inline en el flujo de las pildoras (el usuario la
vio rara: la etiqueta quedaba mezclada con los controles y el wrap se leia desordenado). Decision final: cada fila lleva su
micro-etiqueta (10 px, mayusculas, muted, line-height 1) en su propia linea encima de los controles, con 3 px de separacion. Los
controles usan todo el ancho de la fila: pildoras con wrap desde el borde izquierdo y segmentados con `flex: 1 1 auto` que se
reparten el espacio (campo de orden y sentido pasan a lineas propias si no caben juntos). Se ve ordenado y la etiqueta nunca
compite con las pildoras. El costo es una linea baja (~13 px) por fila, compensado en parte con padding vertical de 4 px arriba y
5 px abajo y el borde fino entre filas. `FilterRow` mantiene `role="group"` con `aria-label` (etiqueta visible `aria-hidden`),
`radiogroup` en los segmentados, alturas de 28 px (36 px tactil) y "Limpiar filtros".

Alto aproximado del panel abierto (widget pequeno, estimado): Tickets ~210 px, Usuarios ~165 px, Ordenes ~330 px, Buzon ~120 px.
