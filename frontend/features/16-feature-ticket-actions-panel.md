# 16 - Panel plegable de acciones del ticket y badge de admin arcoiris - Frontend

> **Feature ID:** f16
> **Contraparte:** `backend/features/16-feature-ticket-unassign.md` (b16, endpoint `DELETE /api/v1/tickets/{id}/agent`)
> **Dependencias:** f03, f13, f14, b16
> **Estado:** pendiente
> **Origen:** pedido del usuario (2026-11-18), en dos partes.

## 1. Badge de admin arcoiris

El badge de rol **admin** (`.badge--role-admin`, hoy amarillo `--color-status-pending`) pasa a verse con el mismo degradado
arcoiris animado de la marca ("SuportumChat" del pie del widget: clase `.rainbow-brand` en `styles/utilities.css`,
keyframes `suportum-rainbow`). Texto con degradado y borde con el mismo degradado, reutilizando el mismo juego de colores y la
misma animacion: **no duplicar la lista de colores**; extraer el degradado a una variable CSS compartida (por ejemplo
`--rainbow-gradient` en `tokens.css`) y que `.rainbow-brand` y el badge la usen. Debe verse bien en tema oscuro y claro
(`themes/light-clean.css`), respetar `prefers-reduced-motion` (sin animacion, degradado fijo) y mantener el tamano del
badge. Aplica a todos los lugares que usan `RoleBadge` o `badge--role-admin` (lista de Usuarios, detalle, el selector de
roles y el badge del tooltip de asignables de `/assign`, que hoy usa las clases `badge--role-*` directamente).
Nota: el pedido nombra "SOPORTE"; el unico arcoiris del proyecto es el de la marca, es el que se reutiliza.

## 2. Panel de acciones del ticket

Hoy `organisms/TicketActions.tsx` es una barra fija de pildoras bajo el campo de texto del chat (vista de detalle de la app
Tickets, en `templates/AdminView.tsx` y `templates/AgentView.tsx`). Cambia a:

1. **Pestana plegable** junto al campo de texto del chat con la etiqueta **Status Ticket** (i18n: `tickets.actions.panel`;
   es: "Status Ticket", en: "Ticket status"), icono, un punto o mini badge con el color del estado actual y un chevron. Por
   defecto **colapsada**. Al pulsarla el panel se estira y colapsa con el atomo `Collapse` (animacion existente), con
   `aria-expanded` y `aria-controls` (el `id` en un wrapper siempre montado, como `TicketFilters`). El estado abierto o
   cerrado se conserva mientras se navega en la sesion (store pequeno o el `ticketViewStore` existente) y se reinicia en
   `reset`.
2. **Pildoras de estado con el color de cada estado**: el mismo mapa unico `status-accent--<estado>`
   (`styles/atoms/status-accent.css`) y el atomo `StatusPill` de f13 (que ya colorea por estado), no una lista nueva. El estado
   actual se marca como activo y deshabilitado. Solo los estados que el staff puede fijar (`STAFF_TICKET_STATUSES`, sin
   `pending`). Estados finales siguen disponibles (reabrir con otro estado). Toque minimo 44 px.
3. **Asignacion con estado** (`tickets.agent_id`, `ticket.agent_name`, el usuario de `authStore`: `userId` y `role`):
   - Sin agente asignado: boton **Asignarme** (como hoy; `PATCH agent_id = userId`). Lo ve cualquier staff.
   - Con agente asignado: se muestra "Asignado a {nombre}" y **solo** el boton **Desasignar** cuando el usuario es **admin** o
     es **el propio agente asignado** (`ticket.agent_id === userId`). Un agente que no es el asignado no ve ningun boton
     (solo el texto). No hay "Asignarme" cuando ya hay alguien asignado (para reasignar a otra persona existe `/assign`).
   - En un ticket en estado final no se muestran ni Asignarme ni Desasignar (el servidor tambien lo rechaza).
   - Desasignar llama `DELETE /api/v1/tickets/{id}/agent`. Mientras corre, el boton muestra `Spinner` y se deshabilita; un
     error se muestra en un aviso inline (`role="alert"`) con texto por codigo (`NOT_ASSIGNED`, `FORBIDDEN`, `TICKET_FINAL`,
     `NOT_FOUND`, `USER_BANNED`, generico). El exito llega por `ticket:updated` y tambien se aplica la respuesta al store.
4. Cambiar estado o asignar actualiza la tarjeta y el detalle al instante (`updateTicket` ya lo hace).
5. La logica de visibilidad de los botones va en una funcion **pura** (por ejemplo `lib/ticketActions.ts`:
   `assignmentAction(ticket, userId, role)` devuelve `'assign' | 'unassign' | 'none'`) para probarla con node y para
   reutilizarla luego en la maquina de estados (f15).

## 3. Arquitectura y reglas

| Capa | Archivo | Rol |
|---|---|---|
| lib | `lib/ticketActions.ts` | `assignmentAction`, `canSetStatus` (si se necesita), puras. |
| hook | `hooks/useTickets.ts` | agrega `unassignTicket(ticketId)` (DELETE, sin `throw`: devuelve `{ok}` o `{ok:false, code}`) y que `assignTicket` tambien devuelva resultado. |
| organism | `organisms/TicketActions.tsx` | Pestana + `Collapse` + pildoras + bloque de asignacion. |
| css | `styles/organisms/tickets.css` (o un archivo nuevo del panel) | Pestana, panel, bloque de asignacion. Cero repeticion del mapa de colores. |
| css | `styles/molecules/badges.css`, `tokens.css`, `utilities.css` | Badge admin arcoiris con variable compartida. |
| i18n | es/en | Claves nuevas bajo `tickets.actions.` (panel, asignado a, asignarme, desasignar, errores). Paridad. |

Atomico estricto, cero `style={{}}` salvo `--x`, selectores bajo el prefijo, iOS segun `context-iphone-bugs.md` (la pestana
junto al input no debe romper el teclado virtual ni `100dvh`), toque >= 44 px, sin em dash, sin `any`, sin `throw`.
Accesibilidad: boton con `aria-expanded`, grupo de pildoras con `aria-label`, estado actual con `aria-pressed`, anuncio del
resultado con `aria-live="polite"`.

## 4. Pruebas

- `tests/ticketActions.test.mts`: matriz `assignmentAction` (sin asignar: staff ve `assign`; asignado: admin `unassign`,
  agente asignado `unassign`, otro agente `none`, ticket final `none`, cliente o rol nulo `none`).
- Prueba de que `.badge--role-admin` y `.rainbow-brand` comparten la variable de degradado (lectura del CSS) si es viable.
- `pnpm typecheck`, `pnpm build`, `pnpm test`, paridad i18n es/en, 0 selectores fuera del prefijo en el CSS del bundle.
- Prueba manual pendiente (usuario): pestana plegable junto al input en widget pequeno y expandido, ambos temas, iPhone,
  badge admin arcoiris en Usuarios.

---

**Estado real (2026-11-18, Implementer):** implementado el frontend de f16. Badge admin arcoiris con `--rainbow-gradient` compartida, panel plegable `TicketActions` con `Collapse`, `StatusPill` y `lib/ticketActions.ts`, `unassignTicket` en `useTickets`, i18n es/en. typecheck, build y 174 pruebas verdes. Pendiente: prueba manual visual del usuario (widget pequeno y expandido, ambos temas, iPhone) y contraste real del badge en tema claro; el DELETE depende de b16.
