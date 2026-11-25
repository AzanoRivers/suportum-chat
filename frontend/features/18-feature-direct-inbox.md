# 18 - Buzon de chats directos - Frontend

> **Feature ID:** f18
> **Contraparte:** `backend/features/18-feature-direct-inbox.md` (b18), que es el contrato.
> **Dependencias:** f05 (usuarios), f11 (Soporte), f15 (maquinas), b18 implementado
> **Estado:** fases 2A y 2B implementadas (2026-11-24). Pendiente la prueba visual humana (ver seccion 9).
> **Origen:** decisiones cerradas del usuario en `.claude/progress/current.md`.

## 1. Alcance de la fase 2A

Nuevo app **Buzon** (`inbox`, icono lucide `Inbox`) para los tres roles: lista de los chats directos con filtros, busqueda,
paginacion y tarjetas, y el chat dentro del mismo app. Maquina de acceso por rol (quien ve que apps), datos persistentes
de no leidos, y retiro del flujo viejo de chat directo dentro de Soporte.

## 2. Decisiones

- client, agent y admin ven el Buzon (despues de Usuarios en el orden del contrato). Solo admin ve Usuarios.
- El client nunca inicia chats, pero ve y responde. Admin y agent cierran y reabren. Todos borran (oculta para quien borra).
- Un directo por pareja. Solo los dos participantes lo ven (lo impone el backend).
- El back del header de un directo vuelve a la lista del Buzon (de la lista, al home). Ya no se manda a Tickets.
- Los no leidos los guarda el servidor (`unread_count`): el punto del icono se DERIVA de la lista, no es estado aparte.
  Los directos dejan de pasar por `notificationStore.unreadRooms` y de encender el punto de Usuarios.
- El sonido y `markNewMessages` con el widget minimizado se mantienen para los directos recibidos (`message:notify`):
  `notifyIncoming` cuenta el aviso pero ya no lo guarda.
- Orden fijo por actividad reciente (`last_message_at`, o `created_at` si no hay mensajes). Sin selector de orden.

## 3. Maquina de acceso por rol

`src/lib/machines/directMachine.ts` carga `directMachine.contract.json` (lo genera el backend con
`python -m app.core.machines.export_contract`, no se edita a mano) con el mismo motor que la maquina de tickets.
Todas las guardas del contrato se implementan en el cliente (no hay guardas "solo servidor"): las pruebas fallan si el
contrato gana o pierde una.

| Funcion | Que decide |
|---|---|
| `canOpen`, `canSend`, `canClose`, `canReopen`, `canDelete`, `canRead` | `Decision` con el codigo del backend (`FORBIDDEN`, `TARGET_INACTIVE`, `DIRECT_CLOSED`...) y el mismo orden de guardas |
| `appsForRole(role)`, `canSeeApp(role, appId)` | apps del launcher por rol, en el orden del contrato (`meta.apps`); rol desconocido o nulo: ninguna |
| `orderAppsForRole(role, apps)` | ordena y filtra una lista de `AppDef` contra la politica |
| `DIRECT_MARKERS`, `PREVIEW_MAX_LENGTH` | `meta.markers` y `meta.preview_max_length` |

Uso:

- `ClientView`, `AgentView` y `AdminView` declaran sus apps como `Record` tipado por los ids de `lib/launcherApps.ts` y pasan
  el resultado por `orderAppsForRole(role, ...)` antes de dar la lista al `OsShell`. Una prueba verifica que los ids
  declarados coinciden exactamente con el contrato.
- Defensa en profundidad: `UsersAdminApp` (AdminView) y `AdminUsers` no renderizan nada si `canSeeApp(role, 'users')` es falso.
- `getInboxActions` (`lib/inboxActions.ts`) pregunta a `canClose`, `canReopen` y `canDelete`; `UserDetail` y `InboxChat`
  usan `canOpen` y `canSend`.

## 4. Estructura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| lib | `lib/inboxState.ts` | tipos `DirectChat`/`DirectOther`, `sortByActivity`, `upsertChat`, `removeChat`, `hasUnread`, `unreadLabel` (99+) |
| lib | `lib/inboxView.ts` | filtros estado y no leidos, busqueda (usuario del otro y vista previa), `previewKind`, `isOwnLastMessage`, `otherNotice` |
| lib | `lib/inboxActions.ts` | `getInboxActions({ viewerRole, status })`: `close`, `reopen`, `delete` |
| lib | `lib/inboxApi.ts` | cliente REST sin `throw` (`{ ok, ... } \| { ok: false, code }`): `fetchInbox`, `openDirectChat`, `closeDirectChat`, `reopenDirectChat`, `markDirectRead`, `removeDirectChat`, `searchDirectUsers` (listo para 2B) |
| lib | `lib/directErrors.ts` | codigos del Buzon y `directErrorKey(code)` a `errors.<CODIGO>` |
| lib | `lib/launcherApps.ts` | ids de apps que implementa cada vista |
| store | `store/inboxStore.ts` | `chats`, `isLoading/hasLoaded/failed`, `upsertChat`, `removeChat`, `reset`, `inboxGate` (una sola peticion en vuelo), selector `selectInboxDot` |
| store | `store/inboxViewStore.ts` | filtros, panel, busqueda, pagina, tamano (localStorage) y `viewChange`, igual que `userViewStore` |
| hook | `hooks/useDirectSync.ts` | montado en `FloatingWidget` junto a `useMessageAlert` |
| molecules | `InboxCard.tsx`, `DirectStatusBadge.tsx` | tarjeta (memo, callbacks estables) y pildora Abierto/Cerrado |
| organisms | `InboxList.tsx`, `InboxFilters.tsx`, `InboxChat.tsx` | lista, barra plegable y chat |
| template | `templates/InboxApp.tsx` | `SlideStack` lista/detalle, `INBOX_APP` (id, icono, color `#A3E635`, `inbox.title`) |
| css | `styles/organisms/inbox.css` | solo lo propio; reutiliza `users-*`, `user-*`, `tickets-*` y `popover` |

## 5. Flujo de datos

1. `useDirectSync(apiUrl, apiKey)` (vivo aunque el widget este cerrado o minimizado): con la sesion verificada llama a
   `claimListOwner`, hace `fetchInbox()` en silencio, escucha `direct:updated` (upsert), `direct:removed` (quitar) y
   vuelve a pedir la lista en cada `connect`. `sessionReset` (`clearListOwner` y `resetStaffStores`) limpia `inboxStore` e `inboxViewStore`.
2. El punto del icono Buzon (`AppLauncher`) es `useInboxStore(selectInboxDot)`: se enciende si algun chat tiene
   `unread_count > 0` y se apaga cuando todos son 0. Se hidrata con el GET, no con memoria.
3. `InboxList` revalida en silencio al montar, filtra (estado, no leidos), busca, ordena por actividad, pagina en cliente
   y anima igual que Usuarios y Tickets (`useListTransition`, `viewChange`, entrada escalonada solo la primera vez, `ConnectionGate`).
4. Abrir una tarjeta (o `initialState: { chatId }`) monta `InboxChat`: subcabecera con el otro, su rol, la pildora de estado
   y (staff, chat abierto) boton de cerrar; debajo `ChatPanel` con `hideHeader`.
5. Chat cerrado: el compositor se reemplaza por "Chat cerrado" y, para staff, el boton Reabrir (`composerNoticeAction`).
   Otro participante desactivado: aviso `TARGET_INACTIVE`. Ambos salen de `canSend`.
6. Leido: mientras el chat esta abierto y `unread_count > 0`, `POST /read` con debounce de 500 ms. Al responder, el chat
   vuelve con `unread_count: 0` y se aplica al store.
7. `message:new` con `content_type: system` y `content` `direct_closed` o `direct_reopened` se pinta con `StatusMarker`
   ("Chat cerrado por X" / "Chat reabierto"). El backend manda la identidad de sistema (`System`), asi que hoy siempre sale la
   forma generica; si algun dia manda el username real, `StatusMarker` lo usa.
8. Errores de envio por `error { code }` (`DIRECT_CLOSED`, `DIRECT_HIDDEN`, `TARGET_INACTIVE`, `USER_INACTIVE`, `USER_BANNED`,
   `FORBIDDEN_ROOM`): `useChat` los guarda en `sendError` y `ChatPanel` los muestra con i18n. Los resultados de `/close` y
   `/reopen` (`command:result`) tambien tienen texto. Los codigos de REST se resuelven con `directErrorKey`.

## 6. Retirado (flujo viejo)

- `SupportChatTarget` sin la rama `direct`, y `SupportApp` sin `initialState.directRoom` (ver nota en f11).
- `UserDetail.onStartDirectChat` y su cableado en `AdminView` (ahora `onOpenChat` a `inbox`, ver nota en f05).
- `notificationStore`: `usersIconDot`, `usersOpen`, `setUsersOpen`; los directos ya no se guardan en `unreadRooms`.
- `UserCard.hasUnread` y la lectura de `unreadRooms` en `AdminUsers`.

## 7. i18n

Bloque `inbox.*` (es y en), `search.inbox` y los errores nuevos: `USER_INACTIVE`, `TARGET_INACTIVE`, `DIRECT_CLOSED`,
`DIRECT_NOT_CLOSED`, `DIRECT_HIDDEN`, `CANNOT_CHAT_SELF`, `NOT_A_DIRECT_CHAT`, `TARGET_NOT_PARTICIPANT`. El texto de
`TARGET_BANNED` se hizo generico (antes decia "no se puede asignar").

## 8. Pruebas (`pnpm test`)

`tests/directMachine.test.mts` (contrato, toDict, guardas, matrices de las funciones, apps por rol, orden), `tests/inboxView.test.mts`
(filtros, busqueda, orden, vista previa, acciones por rol x estado, store de la vista), `tests/inboxStore.test.mts` (upsert,
removed, reset, invalidar peticion en vuelo, no leidos y punto derivado, codigos de error a i18n) y `tests/notificationStore.test.mts`
actualizado (los directos ya no entran al store).

## 9. Fase 2B (hecho)

Todo lo previsto para la 2B esta implementado. Falta solo la prueba visual humana (movil, iOS Safari, tema claro, lector de pantalla).

### 9.1 Iniciar chat directo

- `molecules/StartChatMenu.tsx` entra por `actionSlot` de `InboxFilters`. `actionSlot` ahora acepta una funcion que recibe el
  control del popover (`{ open, onOpenChange }`): asi la barra mantiene UN solo popover abierto (busqueda, tamano o accion).
- Visibilidad: `canStartChat(role)` (`lib/inboxActions.ts`) = `canSeeApp(role, 'inbox') && canOpen({ role }).ok`. Solo admin y
  agent. Defensa en profundidad: el propio `StartChatMenu` no renderiza nada (ni boton ni popover) si no pasa, aunque se lo monten.
- Boton compacto (`MessageSquarePlus` + texto). El texto se oculta con una container query sobre `.inbox-filters` (menos de
  30rem de barra); `aria-label` y `title` siempre.
- Popover flotante bajo la barra (`.start-pop`, mismo posicionamiento que `.search-pop`, z-index 40). Combobox: `input
  type="search"` autofoco, `role="combobox"`, `aria-activedescendant`, lista `role="listbox"`/`option`. Teclado: flechas
  (con vuelta), Home y End (saltan los no elegibles), Enter elige, Escape cierra y devuelve el foco al boton, clic fuera cierra.
- Logica pura en `lib/directSearch.ts`: `normalizeDirectQuery` (espacios colapsados, 1 a 40), `prepareResults` (maximo 10, sin
  repetidos), `isUserSelectable`, `nextActiveIndex`, y `createDirectSearch` (debounce 250 ms, contador de secuencia que descarta
  respuestas viejas incluso en vuelo, conserva los resultados previos con `pending`, un fallo es estado `error` con reintento).
  El controlador vive solo mientras el popover esta abierto.
- Bloqueados: se ven con la marca "No disponible", no son elegibles ni navegables. Al elegir: `openDirectChat`, y si va bien
  `onOpen(chat.id)` (el mismo camino que usa el detalle de usuario); si falla, `FeedbackBanner` con `directErrorKey`.
  Mientras abre, el boton muestra carga y no admite otro clic.

### 9.2 Dialogo de advertencia al borrar

- `molecules/DirectDeleteDialog.tsx` reemplaza la llamada directa de `requestDelete` en `InboxList`; el borrado real sigue siendo
  `performDelete` (ahora devuelve `{ ok } | { ok: false, code }` al dialogo). Un solo dialogo a la vez (`pendingDelete`).
- `role="alertdialog"`, `aria-modal`, `aria-labelledby`/`describedby`, foco inicial en "Cancelar" (el boton seguro), foco atrapado
  con Tab, Escape cancela, foco devuelto al elemento de origen (o, si ya no existe, a la tarjeta o al area de la lista).
- Inerte: `store/modalLockStore.ts` cuenta los dialogos abiertos y `WidgetShell` deja inertes los paneles cuando hay aviso de sesion
  O dialogo (`inert={noticeBlocking || modalOpen}`, misma tecnica). El dialogo se pinta por portal en `.widget-shell__body`
  (z-index 35, por debajo del aviso de sesion, 40). Si la sesion vence con el dialogo abierto, este se retira.
- Efecto: entrada `suportum-glitch-in` suavizada (`--glitch-shift: 0.6`), borde de advertencia, brillo y icono con pulso de 3
  repeticiones (solo transform/opacity; `will-change` solo mientras pulsa, la clase se quita en `animationend`), salida
  `suportum-glitch-out`. Reduced-motion: fundido de entrada, sin pulso, salida ya es fundido. CSS en `styles/molecules/dialog.css`.
- Textos por rol (`deleteBodyKey`): client "ya no podras enviar mensajes a {name} hasta que te escriba de nuevo"; admin y agent
  "se quitara de tu buzon, volvera a aparecer si {name} te escribe". Estados en `lib/directDelete.ts` (`idle`, `loading`, `error`,
  `done`): sin doble envio, error generico dentro del dialogo sin cerrarlo, exito cierra con la salida. Si el chat abierto es el
  borrado, `InboxApp` ya vuelve a la lista cuando el chat sale del store.

### 9.3 Comandos en directos

No hay JSON de contrato de comandos en `src/lib/machines/` (solo los de tickets y directos), asi que se actualizo la lista local
(`CHAT_COMMANDS`, en el mismo orden que el catalogo del backend salvo `close` y `reopen`, que van al final). `ChatCommandDef` gana
`staffOnly`, `directOnly` y `participantArg`; `isCommandAvailable` (`lib/assignees.ts`) las aplica.

| Rol | General | Ticket | Directo |
|---|---|---|---|
| client y sin rol | ninguno | ninguno | ninguno |
| agent | ninguno | ninguno | `/close`, `/reopen` |
| admin | `/test*`, `/ban`, `/unban` | `/test*`, `/changestatus`, `/assign`, `/ban`, `/unban` | `/test*`, `/ban`, `/unban`, `/close`, `/reopen` |

- `/close` y `/reopen` no llevan argumentos: escritos completos ("/close") ya estan listos (modo `ready`, sin lista) y Enter los
  envia; `isBareCommand` ya no los bloquea.
- `/ban` y `/unban` en un directo sugieren el username del OTRO participante como primer argumento (`participantArg`,
  tooltip `participant` del compositor; `ChatPanel` recibe `directPeer` desde `InboxChat` y el estado del compositor lleva `peer`).
  `/ban` deja el espacio para seguir con dias y motivo; `/unban` queda completo.
- Resultados de `command:result`: `NOT_A_DIRECT_CHAT`, `DIRECT_CLOSED`, `DIRECT_NOT_CLOSED`, `TARGET_NOT_PARTICIPANT`,
  `CANNOT_BAN_ADMIN` e `INVALID_ARGS` tienen texto es y en (`errors.*`; `INVALID_ARGS` de `/close` y `/reopen` usa `inbox.commandNoArgs`).

### 9.4 Pulido de 2A

- Marcador `direct_closed` y `direct_reopened`: sigue diciendo "Chat cerrado" y "Chat reabierto" porque el backend manda la identidad
  `System`; `StatusMarker` ya usa "cerrado por {user}" si algun dia llega un username real.
- Volver del chat abierto a la lista conserva pagina, filtros, busqueda y panel: viven en `inboxViewStore` (modulo, no se reinicia
  al desmontar la lista; solo `reset` al cerrar sesion). Cubierto con una prueba.
- Accesibilidad: el boton Reabrir lleva `aria-label` ("Reabrir este chat") y `aria-busy`; la pildora de estado antepone un texto solo
  para lectores ("Estado:"), y ya se distingue sin color por icono (punto o chat con barra) y texto.

### 9.5 Pruebas

`tests/directSearch.test.mts` (normalizacion, limite de 10, bloqueados, navegacion, debounce, descarte de respuestas viejas, error y
reintento, `canStartChat` por rol), `tests/directDelete.test.mts` (texto por rol, estados, sin doble envio, i18n), y actualizadas
`composerMachine.test.mts` (matriz rol x sala, `/close` listo, sugerencia del participante), `assignees.test.mts` e `inboxView.test.mts`.

### 9.6 Sin verificar

Prueba visual humana: glitch y pulso del dialogo, posicion del popover en movil e iOS Safari (teclado virtual, safe-area), container
query del boton en anchos reales del widget, tema claro, foco devuelto en Safari (los botones no reciben foco al clic).
