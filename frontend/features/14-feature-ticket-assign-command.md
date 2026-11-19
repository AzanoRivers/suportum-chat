# 14 - Comando /assign para asignar un ticket - Frontend

> **Feature ID:** f14
> **Contraparte:** `backend/features/14-feature-ticket-assign-command.md` (b14). El contrato (codigos y endpoint) esta alli.
> **Dependencias:** f11, f12 (comandos y tooltip de comandos), b14
> **Estado:** pendiente
> **Origen:** pedido del usuario (2026-11-18). El usuario escribio "/assing": se implementa `/assign`.

## 1. Experiencia

1. `/assign <usuario>` aparece en el tooltip de comandos **solo** para admin y **solo** dentro del chat de un ticket
   (`ticket:`), nunca en General ni en directos. Mismo mecanismo que `/changestatus` (`getAvailableCommands(role, roomId)`).
2. Al escribir `/assign ` (con espacio, o con parte del nombre) el tooltip pasa a mostrar la **lista de admins y agentes
   disponibles** para asignar: nombre, rol (`RoleBadge` o etiqueta corta) y una marca "Asignado" en quien ya lo tiene. Se
   filtra mientras se escribe (prefijo y contiene, sin distinguir mayusculas, por nombre de usuario). Tocar o Enter sobre
   un elemento completa el argumento (`/assign ana`) igual que el autocompletado de comandos. Flechas arriba/abajo para
   moverse. Sin coincidencias: "Nadie coincide".
3. La lista sale de `GET /api/v1/tickets/assignees` (solo admin). Se pide la primera vez que el campo muestra `/assign` y se
   guarda en un store (`staffStore` o dentro de un hook `useAssignees`) con vigencia corta (60 s) y se vuelve a pedir al
   abrir de nuevo pasada la vigencia. Estado de carga con `Spinner`, error con aviso discreto y reintento. Nunca bloquea
   escribir el comando a mano.
4. Colores (convencion existente, `lib/commandTokens.ts`): `/assign` azul claro, el usuario como `target` (blanco). Sin
   argumento nuevo de color.
5. Resultado (`command:result`): exito = aviso `Ticket asignado a {user}` con el estilo de aviso de comandos del
   `ChatPanel` (`moderationFeedback`). Fallos, un texto claro por codigo: `NOT_A_SUPPORT_CHAT`, `TICKET_NOT_FOUND`,
   `INVALID_ARGS` (uso: `/assign <usuario>`), `USER_NOT_FOUND`, `AMBIGUOUS_USER` (usar el correo), `NOT_STAFF`,
   `USER_INACTIVE`, `TARGET_BANNED`, `IS_TICKET_OWNER`, `TICKET_FINAL` (cambiar el estado primero con `/changestatus`),
   `ALREADY_ASSIGNED`, `FORBIDDEN`. Cualquier otro codigo: mensaje generico.
6. El cambio se ve al instante: `ticket:updated` ya actualiza `useTicketStore` (la tarjeta de Tickets y el detalle muestran
   el agente nuevo, `agent_name`).

## 2. Arquitectura

| Capa | Archivo | Rol |
|---|---|---|
| lib | `lib/chatCommands.ts` | Declarar `assign` (solo admin, solo sala `ticket:`, args `[ARG_USER]`). Funcion pura `filterAssignees(list, query)` y `parseAssignQuery(value)` (devuelve el texto tras `/assign ` o null) en `lib/assignees.ts`, testeables con node. |
| lib | `lib/api.ts` o el hook | `GET /api/v1/tickets/assignees`. |
| hook | `hooks/useAssignees.ts` | Carga con vigencia, estados `loading`/`error`/`ready`, reintento. |
| molecule | `molecules/AssigneeSuggestions.tsx` | Lista del tooltip (navegable con teclado), reutiliza estilos de `CommandSuggestions` (no duplicar CSS: extraer lo comun a una clase compartida). |
| organism | `organisms/ChatPanel.tsx` / `molecules/MessageInput.tsx` | Mostrar `AssigneeSuggestions` en lugar de `CommandSuggestions` cuando `parseAssignQuery` no es null y el comando esta disponible; completar el argumento al elegir; `moderationFeedback` con los textos nuevos. |
| i18n | `i18n/es.ts` y `en.ts` | Claves bajo `chat.` (descripcion del comando, `argUser` ya existe, `assign.*` para lista, vacio, error, "Asignado", resultados). Paridad es/en. |

## 3. Reglas

- Atomico estricto, cero `style={{}}` salvo custom properties `--x`, selectores bajo el prefijo, webkit/iOS segun
  `context-iphone-bugs.md`, objetivos tactiles >= 44 px en los elementos de la lista, sin em dash, sin `any`, sin `throw`.
- Accesibilidad: lista con `role="listbox"` y opciones `role="option"` con `aria-selected`; el input referencia la opcion
  activa con `aria-activedescendant`; anuncio de resultados con `aria-live="polite"`.
- Contraste correcto en tema oscuro y claro.
- Si las tecnicas de la mirror-textarea (colores de argumentos) cambian, mantener los tests de `commandTokens`.

## 4. Pruebas

- `tests/assignees.test.mts` (node:test): `parseAssignQuery` (con espacio, parcial, mayusculas, sin argumento, otros
  comandos), `filterAssignees` (prefijo antes que contiene, orden estable, vacio) y que `assign` no aparece fuera de tickets
  ni para otros roles (si `getAvailableCommands` es importable bajo node sin arrastrar `lib/api`; si no, extraer la logica
  pura a un modulo importable).
- `pnpm typecheck`, `pnpm build`, `pnpm test`, paridad i18n.
- Prueba manual pendiente (usuario): tooltip con lista en el widget pequeno y expandido, ambos temas, iPhone.

> **Estado real (2026-11-18):** implementado en codigo, sin commit. typecheck, build y 52 pruebas (43 previas y 9 nuevas) pasan. Pendiente: prueba visual manual (widget pequeno y expandido, ambos temas, iPhone) y probar contra el backend b14 real.
