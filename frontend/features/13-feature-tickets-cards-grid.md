# 13 - App Tickets: tarjetas en grilla, filtros plegables y orden - Frontend

> **Feature ID:** f13
> **Contraparte:** ninguna (solo frontend, el endpoint `GET /api/v1/tickets` ya devuelve todo lo necesario)
> **Dependencias:** f03 (Tickets), f11 (Chats de Soporte), f12 (avisos y estados)
> **Estado:** implementado (2026-11-18). Reviewer aprobado. Pendiente de prueba visual manual.
> **Origen:** pedido del usuario (2026-11-18): la lista de Tickets (gestion del staff) pasa de filas a tarjetas
> en grilla, la barra de filtros se puede plegar con animacion y se puede ordenar por recientes o antiguos,
> por creacion o por ultima actividad.

## 1. Estado actual (lo que se cambia)

- `organisms/TicketList.tsx`: pildoras de estado siempre visibles y una lista vertical de `molecules/TicketRow.tsx`.
- Los filtros viven en `useState` local: **se pierden al abrir un ticket y volver**. Hay que moverlos a un store.
- El orden es el que entrega el servidor (actividad reciente), sin control del usuario.
- `TicketRow` tiene su propia `relativeTime`. Los colores por estado ya existen para las tarjetas de Soporte
  (`.support-card--<estado>` en `styles/organisms/support.css`).

## 2. Experiencia

1. **Grilla de tarjetas** que se reacomoda sola segun el ancho: `grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr))`, gap 8 px.
   Ancho util con el widget pequeno: panel 430 px, menos bordes 2 px, menos padding de `.tickets-scroll` 16 px, menos
   scrollbar fino (~15 px) = ~397 px. Con minimo 150 caben 2 columnas (2*150+8 = 308 <= 397) y no 3 (3*150+16 = 466 > 397),
   por lo que el widget pequeno muestra **2 tarjetas por fila**. Expandido (840 px, ~807 px utiles) son 5 columnas.
   Sin media queries por ancho de pantalla: el ancho que importa es el del widget.
2. **Tarjeta** (`molecules/TicketCard`): el color sale del estado (variable `--card-accent`): borde superior del color
   pleno, fondo con un tinte suave (`color-mix` con el fondo de superficie) y brillo en hover como las tarjetas de
   Soporte. Contenido:
   - badge de estado (`TicketStatusBadge`) y asunto (maximo 2 lineas con `-webkit-line-clamp` mas `line-clamp`),
   - cliente (icono `User`) y agente asignado (icono `Headset`, el de la app Soporte; `Sin asignar` cuando no hay), con elipsis si el texto es largo,
   - dos fechas con icono: solo icono y texto resumido, `Creado: <relativo>` y `Actividad: <relativo>` (clave `tickets.activity`; la fecha completa con el texto largo en `title`).
   - es un `<button>` entero clicable, minimo 44 px de alto tactil, foco visible.
   Actividad = `last_message_at` (no cambia con los cambios de estado, igual que en Soporte).
3. **Barra superior siempre visible** (no se pliega): boton **Filtros** con icono `SlidersHorizontal`, contador de filtros
   distintos del defecto, resumen del orden actual ("Ultima actividad", flecha) y conteo "n de total".
4. **Panel plegable** con el atomo `Collapse` (estirado y colapsado animado, ya existe). Contiene:
   - las **pildoras por estado** (se mantiene el comportamiento: multi-seleccion, vacio = todos). Cada pildora activa se
     pinta con el color de su estado (no todas con el acento). Acciones rapidas "Todos" y "Limpiar".
   - el **orden**: control segmentado de campo (**Ultima actividad** | **Creacion**) y de sentido
     (**Mas recientes** | **Mas antiguos**).
   El boton lleva `aria-expanded` y `aria-controls`. El chevron rota al abrir.
5. **Persistencia en sesion**: filtros, orden y panel abierto o cerrado viven en `store/ticketViewStore.ts` (zustand, en
   memoria, `reset()` al cerrar sesion junto a los demas stores), asi sobreviven a abrir un ticket y volver.
   Por defecto: panel **cerrado**, estados activos = los no finales (como hoy), orden = ultima actividad, mas recientes.
6. **Vacio**: sin tickets "No hay tickets". Con filtros que no dejan nada: "Ningun ticket coincide" y boton
   **Limpiar filtros**.
7. Entrada escalonada de las tarjetas (`--i`, como `support-card`), desactivada con `prefers-reduced-motion`. Al cambiar
   filtro u orden no se re-anima toda la grilla (solo en la primera carga) para evitar parpadeo.

## 3. Arquitectura (diseno atomico)

| Capa | Archivo | Rol |
|---|---|---|
| lib | `lib/ticketView.ts` | **Logica pura**: `filterTickets(tickets, statuses)`, `sortTickets(tickets, field, direction)`, tipos `TicketSortField` (`activity` o `created`), `SortDirection` (`desc` o `asc`) y los defectos. Orden estable, desempate por id, fechas invalidas al final, no muta el arreglo. |
| lib | `lib/relativeTime.ts` | `relativeTime(dateStr, t)` movida desde `TicketRow`. |
| store | `store/ticketViewStore.ts` | `activeStatuses`, `sortField`, `sortDirection`, `filtersOpen`, acciones y `reset()`. Se resetea donde hoy se resetean los demas stores al cerrar sesion. |
| atom | `atoms/StatusPill.tsx` | Pildora toggle (`aria-pressed`) con color de estado opcional. |
| molecule | `molecules/TicketCard.tsx` | Tarjeta. Reemplaza a `TicketRow`: se elimina `TicketRow` y su export en `molecules/index.ts`. |
| molecule | `molecules/SegmentedControl.tsx` | Control segmentado generico (`role="radiogroup"`) para campo y sentido del orden. |
| organism | `organisms/TicketFilters.tsx` | Barra + `Collapse` + pildoras + orden. |
| organism | `organisms/TicketList.tsx` | Compone filtros, grilla y vacios; usa `useTicketViewStore`. |
| css | `styles/atoms/status-accent.css` | **Un solo mapa estado a `--card-accent`** (`.status-accent--pending`, etc.). Reemplaza el bloque duplicado de `support.css` (`.support-card--<estado>`): `SupportChatCard` pasa a usar `status-accent--<estado>`. No se repite el mapa. |
| css | `styles/organisms/tickets.css` | Grilla, tarjeta, barra y panel. Se importa en `globals.css`. |

Un atomo no importa de molecules, organisms ni templates. Todo estilo va en CSS; unico inline permitido: `--i` (custom property).

## 4. Reglas y compatibilidad

- Cero `style={{}}` salvo `--i`. Hover con `:hover`, estados con clases modificador (`--active`, `--open`).
- iOS Safari (leer `context-iphone-bugs.md` antes de escribir CSS): `-webkit-line-clamp` con `display: -webkit-box` y
  `-webkit-box-orient: vertical`, `-webkit-tap-highlight-color`, scroll con la clase `smooth-scroll` ya existente.
- Tokens: todos los colores desde `tokens.css` y `themes/light-clean.css`. Verificar contraste de las pildoras y del tinte de
  la tarjeta en **ambos temas**; en el claro, las variables con `color-mix` se resuelven donde se declaran.
- Todo selector bajo `.suportum-root` (revision de aislamiento: 0 selectores fuera).
- i18n es/en con paridad. Claves nuevas bajo `tickets.`: `filters.title`, `filters.show`, `filters.hide`, `filters.all`,
  `filters.clear`, `filters.active`, `sort.label`, `sort.activity`, `sort.created`, `sort.newest`, `sort.oldest`, `count`,
  `unassigned`, `created`, `lastActivity`, `noMatch`. Reutilizar `tickets.status.*`, `tickets.empty` y `common.timeAgo.*`.
- Sin em dash en ningun archivo. Sin `any`. Sin `throw`.
- Accesibilidad: pildoras `aria-pressed`, segmentado `radiogroup` con `radio` y flechas, boton del panel `aria-expanded`,
  contador de resultados con `aria-live="polite"`.
- Nota tsconfig: `allowImportingTsExtensions` existe para que los tests de node importen `.ts`; `ticketViewStore` no debe exponerse en los tipos publicos del paquete.

## 5. Pruebas

- `tests/ticketView.test.mts` (node:test, `pnpm test`): filtro vacio = todos; filtro por varios estados; orden por
  actividad y por creacion en ambos sentidos; estabilidad y desempate; fechas invalidas al final; no muta el arreglo.
- `tests/ticketViewStore.test.mts`: defectos, alternar estado, limpiar, `reset`.
- `pnpm typecheck`, `pnpm build`, claves i18n es/en iguales.
- Prueba manual pendiente (usuario): grilla a distintos anchos, ambos temas, iPhone Safari, animacion del panel.

## 6. Fuera de alcance

- Busqueda por texto, filtro por agente o cliente y paginacion (siguientes pasos posibles).
- Cambios de backend: ninguno. Filtrado y orden son en cliente sobre la lista ya cargada.
