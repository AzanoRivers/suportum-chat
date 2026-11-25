# 11 - Chats de Soporte (rediseno del chat directo) - Frontend

> **Feature ID:** f11
> **Contraparte:** `backend/features/11-feature-support-chats.md` (b11)
> **Dependencias:** f02 (Chat Core), f03 (Tickets), f10 (Experiencia de chat), b11
> **Estado:** implementado (2026-10-20). Pendiente de Reviewer y de prueba manual completa.
> **Origen:** rediseno pedido por el usuario. El icono del escritorio pasa a ser **Soporte**,
> igual para client, agent y admin.

## 1. Experiencia

1. **Sin chats**: icono, "Sin chats de Soporte" y debajo "¿Necesitas ayuda? Escribe un nuevo mensaje
   y pronto recibiras respuesta." con el boton **Solicitar Soporte**.
2. El boton se convierte en un campo **Asunto** (maximo 100 caracteres, contador `n/100`, Enter
   envia, Escape cancela). **Iniciar chat** se activa con texto.
3. Se abre la vista de chat con la transicion de desplazamiento y el asunto fijado. Es un
   **borrador** con el **input normal del chat** (adjuntar imagen, emojis, texto junto a la imagen):
   el chat se crea en el servidor al enviar el **primer mensaje**, que puede ser texto, imagen o
   imagen con texto. Si falla (limite, imagen invalida, red) el texto y la imagen se conservan en el
   input y se muestra el error. Si el usuario vuelve sin enviar, no se guarda nada.
4. El boton atras del encabezado del escritorio vuelve a la **lista de Soporte** (no al
   launcher). El chat creado aparece como tarjeta.
5. **Tarjeta**: asunto (1 linea), fecha de creacion, badge de estado y borde izquierdo del color
   del estado. Lista ordenada por actividad reciente.
6. **Limite**: encabezado con tres segmentos y "n de 3 chats activos", boton "Nuevo" y, al llegar
   a 3, el boton se bloquea y aparece el aviso del limite. El servidor tambien lo impide.
7. **Chat resuelto, cerrado o reembolsado** (estados finales): se puede abrir y leer, pero el input se reemplaza por un aviso y
   el usuario no puede escribir ni reabrirlo. Solo el staff cambia estados.

Colores de estado: pendiente ambar, abierto cian (acento), procesando morado, prioritario rosa
neon, error rojo, reembolso azul claro, resuelto verde, cerrado gris.

## 2. Estructura

| Capa | Archivo |
|---|---|
| Template (app) | `templates/SupportApp.tsx`: dos paneles (lista y chat) que se deslizan, registra el manejador de atras |
| Organismos | `organisms/SupportHome.tsx` (vacio, formulario, lista, limite), `organisms/SupportChat.tsx` (borrador, ticket, directo) |
| Moleculas | `molecules/SupportChatCard.tsx`, `molecules/SupportRequestForm.tsx` |
| Estado | `store/supportStore.ts` (chats propios y limites, se reinicia al cambiar de usuario) |
| Hook | `hooks/useSupport.ts` (lista, `ticket:updated` en vivo, reconsulta al reconectar, `createChat` sin lanzar excepciones) |
| Utilidades | `lib/dateFormat.ts` |
| Estilos | `styles/organisms/support.css` |

Cambios en piezas existentes:

- `OsShell` + `AppRenderProps.setBackHandler`: una app puede registrar un manejador para que
  "atras" (boton del encabezado y gesto/boton fisico del navegador) navegue dentro de ella.
- `ChatPanel` acepta `composerNotice` (reemplaza al input en chats finalizados).
- `MessageInput`: `onSend` y `onSendImage` pueden devolver `false` para conservar el texto y la
  imagen pendiente si el envio falla.
- `Badge`/`TicketStatusBadge`: los 8 estados. Tokens nuevos `--color-status-priority` y
  `--color-status-refund`.

## 2.1 Transiciones

Todo cambio de estado en Soporte anima, en ambos sentidos:

- `atoms/Collapse.tsx` (+ `styles/atoms/collapse.css`): expande y colapsa alto y opacidad con
  `grid-template-rows` (0fr a 1fr), monta el contenido al abrir y lo desmonta al terminar de cerrar
  (un formulario cancelado vuelve a su estado inicial, con los campos vacios).
- Boton **Solicitar Soporte** y formulario del asunto se intercambian a la vez (uno colapsa mientras
  el otro se expande); **Cancelar** hace el camino inverso. Lo mismo para el formulario inline de
  "Nuevo", el aviso de limite y el aviso de error del borrador.
- Cambios entre cargando, vacio y lista: fundido con ligero desplazamiento (`.support-fade`, cada
  estado con su `key` para remontar).
- Tarjetas: entrada escalonada (`--i`, maximo 8 escalones). El `+` de "Nuevo" gira 45 grados al
  abrir el formulario.
- Estados de conexion (`connection-banner`, `connection-state`) tambien entran con fundido.
- Con `prefers-reduced-motion` ninguna anima.

## 3. Aplicacion por rol

- **client**: el app Tickets se reemplaza por Soporte.
- **agent / admin**: el app Directo se reemplaza por Soporte (solo ven los chats que ellos
  crearon). El app **Tickets** se conserva como gestion: ve todos los chats, permite responder y
  marcar estados.
- El boton "Iniciar chat directo" de la pantalla Usuarios (admin) sigue funcionando: abre ese chat
  directo `direct:a:b` dentro de Soporte (`initialState.directRoom`), con atras a la lista.

## 4. Codigo eliminado

- `organisms/DirectChatList.tsx` y `hooks/useChatRooms.ts` (listaban y gestionaban salas directas).
- `DirectApp` en `AgentView` y `AdminView`, `TicketClientApp` en `ClientView`, y los estilos
  `.direct-subheader`.
- `molecules/TicketCreateForm.tsx` y `molecules/PriorityBadge.tsx` (los chats se crean solo desde
  Soporte y la prioridad ahora es un estado).
- Textos `tickets.newTicket`, `tickets.form.*`, `tickets.priority.*`, `chat.noDirectRooms`.

## 5. Correcciones en la app Tickets (gestion)

El front llamaba a `/tickets/{id}/status` y `/tickets/{id}/assign`, que no existen en el
backend (siempre fue `PATCH /tickets/{id}`), y esperaba `client_username`/`agent_username`
cuando el backend enviaba `client_name`/`agent_name`. Ambos arreglados: `useTickets` usa el
`PATCH` real, `TicketActions` ofrece los estados del staff y "Asignarme", y los tipos coinciden.

## 6. Textos (i18n es/en)

Bloque nuevo `support.*` y `tickets.status` con los 8 estados. Titulo del app: **Soporte** /
**Support**.

## 7. Pendiente

- Panel de gestion especializado para el staff (el usuario lo definira despues).
- Sin pruebas automaticas de frontend.

## Ampliaciones posteriores

Puntos de no leidos, `Ultimo mensaje` en las tarjetas y la marca `Chat <estado>`: ver f12
(`frontend/features/12-feature-chat-alerts-and-status.md`).

## Nota f18 (2026-11-24): retirado el chat directo dentro de Soporte

El chat directo ya no vive en Soporte. Se retiro:

- La rama `kind: 'direct'` de `SupportChatTarget` y su vista en `organisms/SupportChat.tsx`.
- `initialState.directRoom` en `templates/SupportApp.tsx` (Soporte ya no usa `initialState`).
- La ruta `onStartDirectChat` de `UserDetail` y de `UsersAdminApp` en `AdminView` (reemplazada por `onOpenChat`, que navega al Buzon).

Los chats directos se ven y se abren en el app Buzon (id `inbox`), ver `frontend/features/18-feature-direct-inbox.md`.
