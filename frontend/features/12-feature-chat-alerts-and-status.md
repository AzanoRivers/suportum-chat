# 12 - Avisos de mensaje, comandos de accion y marcas de estado - Frontend

> **Feature ID:** f12
> **Contraparte:** `backend/features/12-feature-chat-alerts-and-status.md` (b12)
> **Dependencias:** f10 (Experiencia de chat), f11 (Chats de Soporte), b12
> **Estado:** implementado (2026-10-21). Pendiente de Reviewer completo y de prueba manual.

## 1. Resumen de cambios

| # | Cambio | Archivos principales |
|---|---|---|
| 1 | El socket reconecta con el token vigente | `lib/socket.ts` |
| 2 | Aviso con el widget minimizado: sonido y `(Nuevo)` con punto | `hooks/useMessageAlert.ts`, `lib/chatAlert.ts`, `templates/FloatingWidget.tsx`, `store/widgetStore.ts` |
| 3 | Puntos de mensajes sin leer (icono de Soporte y tarjetas) | `store/notificationStore.ts`, `atoms/NotifyDot.tsx`, `organisms/AppLauncher.tsx`, `molecules/SupportChatCard.tsx` |
| 4 | Cursor automatico en el campo de texto | `molecules/MessageInput.tsx` |
| 5 | Comandos `/testnotify`, `/testnotifyadmin` y `/changestatus` con ayuda y buscador | `lib/chatCommands.ts`, `molecules/CommandSuggestions.tsx`, `molecules/MessageInput.tsx`, `hooks/useChat.ts`, `organisms/ChatPanel.tsx` |
| 6 | Tarjetas: "Ultimo mensaje" y orden | `molecules/SupportChatCard.tsx`, `lib/dateFormat.ts`, `store/supportStore.ts` |
| 7 | Colores de estado (Prioritario, Cerrado) y `refund` final | `styles/tokens.css`, `atoms/Badge.tsx`, `store/ticketStore.ts` |
| 8 | Marca `Chat <estado>` dentro del chat | `molecules/StatusMarker.tsx`, `organisms/MessageList.tsx` |

## 2. Socket con el token vigente

`auth: { token }` era un objeto fijo: cada reconexion reenviaba el token con el que se creo el socket. Tras un
rato de inactividad el token vencia, el servidor rechazaba el handshake y el socket se abria y cerraba en
bucle aunque el refresh REST ya hubiera dejado un token nuevo en `authStore`. Ahora `auth` es un callback que lee
`useAuthStore.getState().token` en cada intento.

## 3. Aviso con el widget minimizado

- `useMessageAlert` (montado en `FloatingWidget`) escucha `message:notify` con la sesion verificada y el
  widget abierto o minimizado. Cerrado del todo no escucha, para no mantener un socket abierto en un widget
  que el visitante cerro.
- Con el widget minimizado cada aviso reproduce el sonido (`lib/chatAlert.ts`, `playChatAlert`) y marca
  `widgetStore.hasNewMessages`. La barra minimizada muestra `(Nuevo)` en naranja (`--color-notify`) seguido del
  punto titilante. Se limpia al abrir, restaurar o cerrar. En movil (boton flotante) solo suena.
- `src/assets/chatalert.wav` es el sonido original reducido a 24 kHz mono (82 KB) e incrustado en el paquete
  con `loader: { '.wav': 'dataurl' }` en `tsup.config.ts`.
- Si el navegador bloquea el audio (autoplay sin interaccion previa), `playChatAlert` devuelve `false` y el
  texto igual aparece. Nunca lanza.

## 4. Mensajes sin leer

Estado en `store/notificationStore.ts` (solo memoria: el servidor no guarda quien leyo que, asi que se pierde al
recargar la pagina).

- **Registro:** cada `message:notify { room_id }` marca la sala como sin leer, salvo que ese chat sea el que se esta
  viendo (`activeRoomId`, fijado por `useChat` mientras el chat esta montado).
- **Tarjeta** (`SupportChatCard`, sala `ticket:{id}`): punto hasta abrir ese chat.
- **Icono de Soporte** (`AppLauncher`): punto si llega un aviso con la app Soporte cerrada. Se quita al abrir
  Soporte (`SupportApp` fija `supportOpen`). Las tarjetas conservan su punto hasta abrir cada chat. Con Soporte
  abierto solo se marcan las tarjetas, nunca el icono.
- Se reinicia al perder la sesion (`FloatingWidget`).
- `NotifyDot` es el atomo del punto (`styles/atoms/notify-dot.css`, tamano por `--notify-dot-size`), el mismo en
  la barra, el icono y las tarjetas. Con `prefers-reduced-motion` no parpadea.

## 5. Cursor automatico

`MessageInput` enfoca el campo al abrir el chat (general, Soporte y borrador de Soporte), una sola vez por
montaje y solo con el input habilitado. Espera 350 ms a que termine la animacion de entrada (con
`preventScroll`), no roba el foco si el usuario ya escribe en otro campo y se omite en tactiles
(`pointer: coarse`) para no abrir el teclado solo.

## 6. Comandos, ayuda y buscador

- Catalogo en `lib/chatCommands.ts`. `ChatCommandDef` gana `argChoices` (valores validos del argumento) y
  `supportOnly` (solo en salas `ticket:`, `getAvailableCommands(role, roomId)`).
- `/changestatus <estado>`: al escribir el argumento el popup lista los estados validos, filtrados por lo escrito
  y con su etiqueta traducida. Con el valor completo deja de sugerir y Enter envia.
- `/testnotify` y `/testnotifyadmin` aparecen con la pista `<segundos> <mensaje>`.
- `CommandSuggestions` recibe `items` genericos (`SuggestionItem`) y tiene un **buscador por coincidencias** junto
  al titulo (lupa, boton para limpiar y contador). Filtra sin acentos ni mayusculas por nombre, pista del argumento
  y texto de ayuda. Las teclas (flechas, Enter, Tab, Escape) funcionan igual desde el mensaje y desde el buscador;
  Escape borra el texto y luego cierra el popup devolviendo el cursor al mensaje. Sin resultados muestra
  "Sin coincidencias". En tactiles el campo usa 16 px para que iOS no haga zoom.
- El resultado de un comando de accion llega por `command:result` (`useChat` lo expone) y `ChatPanel` lo muestra
  6 segundos sobre el input con `FeedbackBanner`. Si el estado es invalido lista los disponibles.

## 7. Tarjetas de Soporte

`SupportChatCard` muestra `Ultimo mensaje: dd-mm-yyyy hh:mm` (hora local, `formatNumericDateTime`) a partir de
`last_message_at`. La fecha de creacion queda comentada en el componente (con su import y `locale`) para
reactivarla si hace falta. `formatChatDate` ahora incluye el anio (tambien lo usa el detalle del ticket del
staff). La lista se ordena por `last_message_at` del mas reciente al mas antiguo.

## 8. Colores de estado

| Estado | Token | Oscuro | Claro |
|---|---|---|---|
| Pendiente | `--color-status-pending` | `#FFC857` | igual |
| Abierto | `--color-accent` | `#4FC3FF` | `#0066cc` |
| Procesando | `--color-status-taken` | `#A78BFA` | igual |
| Prioritario | `--color-status-priority` | `#D946EF` (magenta) | `#a21caf` |
| Error | `--color-status-cancelled` | `#FF5A7A` | igual |
| Reembolso | `--color-status-refund` | `#38BDF8` | igual |
| Resuelto | `--color-status-completed` | `#00F5B0` | igual |
| Cerrado | `--color-status-closed` | `#F9A8D4` (rosa) | `#d6458f` |

Tambien `--color-notify` (naranja de los avisos): `#FF9F1C` oscuro, `#d96c00` claro. Abierto y Reembolso son muy
parecidos entre si (preexistente). `refund` es estado final: `FINAL_TICKET_STATUSES` incluye `refund`, el dueno
no escribe y el chat libera su cupo; la lista de Tickets del staff lo oculta en la vista por defecto.

## 9. Marca `Chat <estado>`

`MessageList` pinta los mensajes `content_type === 'system'` con `StatusMarker`: lineas que se desvanecen hacia
los bordes y una etiqueta pequena en mayusculas con el color del estado y un punto (`--- Chat Cerrado ---`).
No es un mensaje de nadie: corta los grupos de mensajes y no tiene burbuja ni avatar. Estilos en
`styles/molecules/status-marker.css`, color por clase de modificador (sin estilos inline).

## 10. Aislamiento de estilos (revision del 2026-10-21)

Se proceso el CSS completo con la misma cadena del build (Tailwind y `postcss-prefix-selector`) y se reviso:

- **0 selectores fuera de `.suportum-root`** (761 reglas): nada del paquete estiliza la pagina host. `:root`,
  `html` y `body` se redirigen a `.suportum-root`.
- **28 `@keyframes`, todos con prefijo `suportum-`**: ninguna animacion pisa a la del host (las nuevas son
  `suportum-notify-blink` y `suportum-status-marker-in`).
- Las custom properties (`--color-*`, `--marker-color`, `--notify-dot-size`) viven dentro del subarbol del
  widget. Sin selectores de elemento sueltos, sin `style={{}}` que no sea una custom property y sin colores fijos
  en el CSS nuevo (todo sale de tokens).
- Sin `createPortal`: el visor de imagen y los popups viven dentro de `.suportum-root` y conservan su alcance.
- Efectos globales de JS: solo los de siempre (`popstate` y `pushState` de OsShell, listeners de documento de
  EmojiPicker, ImageLightbox y MessageBubble, que se retiran al desmontar). Esta feature no agrega ninguno.
- **Limites conocidos:**
  - Las 38 reglas `@property --tw-*` de Tailwind son globales por naturaleza del navegador. Colisionan solo con
    otro Tailwind v4 que defina la misma propiedad, y con los mismos valores.
  - El aislamiento es de salida. De entrada, el CSS de la pagina host (por ejemplo `button { ... }` o
    `* { box-sizing }`) puede alterar el widget, porque no hay reset propio ni Shadow DOM. Los nombres de clase
    nuevos son especificos (`notify-dot`, `status-marker`, `command-suggest`) pero no llevan prefijo
    `suportum-`; solo `suportum-collapse` lo lleva por una colision real con Tailwind.

## 11. Pendiente

- Persistir los no leidos (hoy se pierden al recargar).
- Avisar al staff de mensajes de clientes (hoy solo el dueno del chat recibe `message:notify`).
- Valorar un reset propio o Shadow DOM si algun sitio host rompe el widget.
- Sin pruebas automaticas de frontend.
