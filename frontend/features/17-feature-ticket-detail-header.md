# 17 - Encabezado plegable del detalle de ticket - Frontend

> **Feature ID:** f17
> **Contraparte:** ninguna (solo frontend, los datos ya estan en `Ticket`)
> **Dependencias:** f03, f13, f16
> **Estado:** implementado (2026-11-18), pendiente prueba manual del usuario
> **Origen:** pedido del usuario (2026-11-18): la informacion del ticket (bajo el boton de volver) no debe salir abierta por
> defecto; en la barra con el estado deben verse tambien el titulo, el cliente y el agente, con un boton para ver mas
> informacion.

## 1. Estado actual

`organisms/TicketDetail.tsx` (vista de detalle de la app Tickets, montada en `templates/AdminView.tsx` y `AgentView.tsx`):
fila con "Volver" y el badge de estado, y debajo siempre abierto un bloque con titulo, cliente, agente y fecha de creacion.
Ocupa espacio fijo en el widget pequeno, quitandole alto al chat.

## 2. Experiencia

1. **Barra compacta siempre visible** bajo el boton Volver, en una o dos lineas, con: badge de estado (con su color), **titulo**
   (1 linea, elipsis), **cliente** (icono `User` + nombre) y **agente** (icono `Headset` + nombre o "Sin asignar"), con los
   mismos iconos y estilo que `TicketCard` (f13) para que se lea igual. Los nombres truncan con elipsis sin desbordar; en el
   widget pequeno el titulo ocupa la linea de arriba y cliente y agente comparten la de abajo.
2. **Boton "Mas informacion"** (icono `ChevronDown` que rota, texto corto o solo icono con `aria-label`, i18n
   `tickets.detail.more` / `tickets.detail.less`) al final de la barra. Toque minimo 44 px, `aria-expanded` y `aria-controls`
   (el `id` en un wrapper siempre montado, como `TicketFilters` y `TicketActions`).
3. **Panel de detalle plegable** con el atomo `Collapse` (estirado y colapsado animado). **Cerrado por defecto**. Contiene lo
   que no cabe en la barra, bien presentado en una lista de datos (etiqueta y valor): titulo completo (sin truncar, con
   saltos), cliente, agente, **Creado** y **Ultima actividad** (fecha completa con `formatChatDate`/`formatNumericDateTime` y
   relativa con `relativeTime`), id corto del ticket (copiable con un boton de copiar, igual criterio que
   `PasswordField`: `navigator.clipboard` dentro de `try/catch`, aviso breve) y el estado como texto. No repetir en el panel
   lo que ya se ve sin truncar en la barra salvo el titulo completo.
4. **Persistencia en sesion** del abierto o cerrado en `ticketViewStore` (`detailOpen`, `toggleDetail`, `reset` lo cierra),
   igual que `actionsOpen`. Al cambiar de ticket el panel no se reabre solo.
5. Mientras `TicketActions` (f16) este abierto y el widget sea pequeno, el espacio del chat debe seguir siendo usable: ambos
   paneles cerrados por defecto.

## 3. Arquitectura y reglas

| Capa | Archivo | Rol |
|---|---|---|
| molecule | `molecules/TicketMeta.tsx` | Fila de datos con icono (cliente, agente), reutilizada por la barra y por `TicketCard` si encaja (extraer lo comun, no duplicar). |
| molecule | `molecules/DataList.tsx` (o similar) | Lista etiqueta y valor del panel. |
| organism | `organisms/TicketDetail.tsx` | Barra + boton + `Collapse` + panel. |
| store | `store/ticketViewStore.ts` | `detailOpen`, `toggleDetail`. |
| css | `styles/organisms/tickets.css` | Barra, boton, panel. Reutilizar tokens y el mapa `status-accent--*` para el acento del estado (borde izquierdo o punto). |
| i18n | es/en | Claves `tickets.detail.*` con paridad. |

Atomico estricto, cero `style={{}}` salvo `--x`, selectores bajo el prefijo, iOS segun `context-iphone-bugs.md` (el
encabezado es `flex: none` y no debe romper el alto del chat), toque >= 44 px, sin em dash, sin `any`, sin `throw`. Contraste en
ambos temas. Accesibilidad: boton con `aria-expanded`, valores con etiqueta asociada, aviso de copiado con `aria-live`.

## 4. Pruebas

- Prueba del store (`tests/ticketViewStore.test.mts`): `detailOpen` en falso por defecto, `toggleDetail`, `reset` lo cierra,
  `resetFilters` no lo toca.
- Si se extrae logica pura (por ejemplo formateo del id corto), prueba en node.
- `pnpm typecheck`, `pnpm build`, `pnpm test`, paridad i18n es/en, 0 selectores fuera del prefijo.
- Prueba manual pendiente (usuario): barra en widget pequeno y expandido, ambos temas, animacion del panel.

## 5. Estado real (2026-11-18)

Implementado: `TicketDetail` rediseñado (barra con estado, titulo, cliente, agente y boton; panel `Collapse` cerrado por defecto con `DataList`), moleculas `TicketPeople` (compartida con `TicketCard`) y `DataList`, atomo `CopyButton`, `lib/ticketId.ts`, `detailOpen` y `toggleDetail` en el store, i18n `tickets.detail.*` es/en, CSS en `tickets.css` y `atoms/copy-button.css`. typecheck y build OK, 177 pruebas pasan. Sin verificar visualmente: widget de 430 px y 360 px, ambos temas, animacion, copiado en iOS.
