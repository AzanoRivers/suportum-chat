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
| 9 | Efecto glitch VHS reutilizable (errores, ver/ocultar contrasena) | `styles/atoms/glitch.css`, `atoms/GlitchText.tsx`, `hooks/useGlitch.ts`, `atoms/FeedbackBanner.tsx` |
| 10 | Chip flotante del dia y dias en hora local | `lib/dayLabel.ts`, `hooks/useTodayKey.ts`, `organisms/MessageList.tsx`, `molecules/DateDivider.tsx` |
| 11 | Flecha flotante para volver al mensaje mas reciente | `organisms/MessageList.tsx`, `styles/molecules/message-bubble.css` |
| 14 | Colores de los comandos `/` en el campo de texto | `lib/commandTokens.ts`, `lib/chatCommands.ts`, `molecules/MessageInput.tsx`, `styles/molecules/command-args.css`, `styles/molecules/message-input.css` |
| 13 | Boton de reintentar ante `NETWORK_ERROR` | `atoms/FeedbackBanner.tsx`, `organisms/LoginView.tsx`, `organisms/RegisterView.tsx`, `organisms/SetupWizard.tsx`, `molecules/ErrorPlaceholder.tsx`, `templates/WidgetShell.tsx` |
| 12 | Comandos `/ban` y `/unban`, aviso de usuario bloqueado, lista e historial de bloqueados | `lib/chatCommands.ts`, `store/banStore.ts`, `hooks/useBanState.ts`, `molecules/ComposerNotice.tsx`, `organisms/ChatPanel.tsx`, `organisms/SupportChat.tsx` |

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
- **Chat general** (`general`): su aviso marca el icono de **Chat general** (`generalIconDot`), no el de Soporte. Se quita al
  abrir ese chat (`markRead('general')` desde `useChat`). Suena y marca la barra minimizada igual que los demas avisos.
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

> **Nota (2026-11-25):** el limite de entrada descrito arriba ya tiene un plan: ver
> [`19-feature-style-isolation.md`](19-feature-style-isolation.md) (fases 0 y 1 implementadas: keyframes con prefijo,
> `rem` a `px`, reset propio y corte de herencia; Shadow DOM en las fases 2 y 3).

## 11. Efecto glitch reutilizable

Inspirado en el mensaje VHS de cartum-cms (`globals.css`, `.glitch-vhs-msg`). Una sola fuente de CSS
(`styles/atoms/glitch.css`), un atomo y un hook: no se repite CSS ni logica en cada lugar.

| Receta | Clase | Para que |
|---|---|---|
| Entrada | `suportum-glitch-in` | El elemento aparece con destello y saltos laterales (corre al montarse). |
| Capas de texto | `suportum-glitch-layers` | Copias del texto en rojo y cian que se descubren por franjas. Usar el atomo `GlitchText`, que pone el `data-text`. |
| Salto | `suportum-glitch-shake` | Aberracion sobre algo ya visible (campo, icono, texto). Se activa con el hook `useGlitch`. |

- **Ajustes por elemento** (variables CSS opcionales): `--glitch-duration` (650 ms entrada y capas, 420 ms salto)
  y `--glitch-shift` (multiplicador de los saltos laterales, 1 por defecto).
- **Colores:** `--glitch-red` y `--glitch-cyan` en `tokens.css`.
- **Seguridad de layout:** solo `transform`, `opacity`, `filter` y `clip-path`. Ninguna receta cambia el tamano ni
  empuja otros elementos. Con `prefers-reduced-motion` ninguna anima. Los keyframes llevan prefijo `suportum-` y
  las clases tambien, para que no choquen con un `.glitch` del sitio host.
- **Accesibilidad:** las capas usan `content: attr(data-text) / ""` (texto alterno vacio), asi un lector de pantalla
  no lee la copia.

Uso:

```tsx
// Aviso que aparece con destello
<div className="suportum-glitch-in"><GlitchText>{message}</GlitchText></div>

// Efecto a pedido sobre algo visible
const { trigger, shakeClass } = useGlitch()
<button onClick={trigger}><Eye className={shakeClass} /></button>
```

`useGlitch(durationMs = 450)` devuelve `{ glitching, trigger, shakeClass }`. Se apaga solo con un temporizador (no
depende de `animationend`) y, si se dispara a mitad del efecto, reinicia la animacion.

Donde se usa hoy:

- **`FeedbackBanner`** (login, registro, comandos del chat): `suportum-glitch-in` en el banner y `GlitchText` en el
  mensaje. Props nuevas: `reserve` (reserva el alto de 2 lineas con las mismas variables del banner, mostrar u ocultar
  el error no mueve el formulario; login y registro lo usan) y `effect="none"` para la entrada suave sin glitch. Cada
  mensaje nuevo tiene su propio id y reinicia el efecto aunque el texto se repita.
- **`PasswordField`**: `useGlitch` en el boton del ojito, el campo y el icono saltan al mostrar u ocultar.

Candidatos para reutilizarlo: `field-error` bajo los campos, el aviso de error de `SupportChat`, `ConnectionBanner`
y los badges de estado.

## 12. Chip flotante del dia

Como el de WhatsApp: mientras se lee un dia anterior a hoy, una burbuja pequena flota arriba del chat con ese dia
(`Ayer`, `Hace 2 dias` y, desde el tercer dia, la fecha `dd/mm/yyyy`). Desaparece cuando lo que se lee es de hoy.

- **Dias en hora local, no UTC.** `created_at` llega en UTC (`...Z`). Antes la lista agrupaba con
  `created_at.slice(0, 10)`, es decir por dia UTC: en Colombia (UTC-5) un mensaje de las 21:30 del 20 caia bajo el
  separador del 21. `lib/dayLabel.ts` calcula el dia con los getters locales (`localDayKey`) y la diferencia entre
  dias sobre fechas de calendario (`dayDiff`), no sobre milisegundos: un cambio de horario (dias de 23 o 25 horas) no
  la altera. Una fecha futura (reloj del servidor adelantado) cuenta como hoy. Una fecha invalida cae al texto
  anterior para no perder el mensaje.
- **Una sola fuente de etiquetas.** `formatDayLabel(dayKey, todayKey, t)` lo usan el chip y los separadores de fecha
  (`DateDivider`), asi ambos dicen lo mismo. Los separadores en linea tambien muestran ahora `Hace 2 dias`.
- **Que dia muestra.** En cada scroll (con `requestAnimationFrame`), al cambiar la lista y al cambiar el tamano del
  panel, `MessageList` busca el ultimo separador (`[data-day-key]`) cuyo borde superior ya cruzo el tope de la lista.
  El chip solo se ve si ese separador ya salio por completo de la vista: si sigue visible, su propia linea ya dice el dia
  y el chip la duplicaria. Nunca muestra `Hoy` y se oculta mientras carga mensajes anteriores (comparte el espacio con
  el indicador de carga).
- **Medianoche.** `useTodayKey` entrega el dia local actual y cambia solo al pasar la medianoche local (temporizador al
  proximo 00:00:01). Los temporizadores se frenan en pestanas ocultas, por eso tambien recalcula al volver a la pestana o
  a la ventana. Con el widget abierto toda la noche, `Hoy` y `Ayer` se actualizan sin recargar.
- **Layout.** Ancla `sticky` de alto 0 como primer hijo de la lista, igual que el indicador de carga: el chip flota sin
  empujar ni mover mensajes. Aparece con fundido de 180 ms (sin transicion con `prefers-reduced-motion`), es decorativo
  (`aria-hidden`) y no captura clics.
- **i18n:** clave nueva `chat.daysAgo` (`Hace {n} dias` / `{n} days ago`).
- **Verificacion:** la logica de dias se probo con un script desechable en 5 zonas horarias (Bogota, UTC, Auckland, Madrid y
  Nueva York): dia local de un mensaje cerca de la medianoche UTC, Hoy/Ayer/Hace 2 dias/fecha, cruce de mes y de ano, ano
  bisiesto, cambios de horario y fechas invalidas. No hay pruebas automaticas de frontend en el repo.

## 13. Flecha para volver al mensaje mas reciente

Boton circular abajo a la derecha de la lista que aparece al alejarse del final del historial.

- **Cuando aparece:** a mas de `JUMP_THRESHOLD` (240 px) del final. Es mayor que `BOTTOM_THRESHOLD` (80 px, el que decide
  si un mensaje nuevo hace seguir el scroll) para que no parpadee cuando el usuario solo se separa un poco.
- **Salto instantaneo:** `scrollTo({ top: scrollHeight, behavior: 'instant' })`. Sin animacion de recorrido: con historial
  largo animar el viaje seria lento y marea. `'instant'` tambien gana a un `scroll-behavior: smooth` que defina el sitio
  host. El mensaje mas reciente siempre esta en la lista (el historial pagina hacia atras), asi que no hace falta cargar nada.
- **Estado:** se recalcula con el mismo `requestAnimationFrame` que el chip del dia (scroll, cambio de lista y de tamano del
  panel). Tras saltar se marca `atBottomRef` y se oculta de inmediato, sin esperar al evento de scroll.
- **Layout:** ancla `sticky bottom: 0` de alto 0 como ultimo hijo de la lista; el boton flota sin empujar ni mover mensajes.
  Oculto no recibe clics ni foco (`tabIndex -1`, `aria-hidden`). Fundido de 160 ms, sin transicion con
  `prefers-reduced-motion`.
- **Contador de mensajes nuevos.** Si llegan mensajes de otras personas mientras se lee mas arriba (no se sigue el scroll),
  la flecha muestra un contador naranja (`--color-notify`, tope `99+`) con un pequeno "pop" por cada mensaje. Reglas:
  - Solo cuenta mensajes de otros: no los propios ni las marcas de estado (`content_type: system`).
  - Cuenta los mensajes posteriores al ultimo id conocido (`countNewFromOthers`). Si ese id ya no esta en la lista (por ejemplo
    el id temporal de un envio que se reemplaza) no cuenta nada, asi no se infla.
  - Una pagina vieja antepuesta al cargar historial no cuenta (el ultimo id no cambia).
  - Vuelve a cero al llegar al final (por scroll o con la flecha), en la carga inicial y al reiniciarse la sala.
  - Con mensajes sin leer la flecha aparece aunque se este a menos de 240 px del final (entre 80 y 240 px no se sigue el
    scroll, y sin esto el aviso quedaria oculto). Estado solo en memoria.
  - `aria-label` y `title` incluyen la cantidad ("Ir al mensaje mas reciente (3 nuevos)").
- **i18n:** claves nuevas `chat.scrollToLatest` y `chat.newCount`.

## 14. Moderacion: `/ban` y `/unban`

Contraparte de b12 seccion 9. Solo el catalogo y los avisos viven aqui: la autorizacion y el bloqueo real son del servidor.

- **Catalogo:** `ban` (`<usuario> [dias] <motivo>`) y `unban` (`<usuario>`) en `lib/chatCommands.ts`, solo admin, disponibles en cualquier
  chat (general, directo y Soporte). Aparecen en el cuadro de comandos con su ayuda y entran en el buscador. El motivo es obligatorio y
  sin dias el bloqueo es permanente (`/ban ana spam` o `/ban ana 7 spam`).
- **Respuesta al admin:** `ChatPanel` traduce el `command:result` (`moderationFeedback`) a un aviso con el efecto glitch sobre el
  campo de texto: bloqueado de forma permanente o hasta una fecha, desbloqueado, usuario inexistente, no se puede bloquear a un
  administrador, el usuario no estaba bloqueado, falta el motivo, motivo demasiado largo y el uso correcto del comando.
- **Lo que ve el usuario bloqueado:**
  - `store/banStore.ts` guarda `{ banned, until }` en memoria. La fuente de verdad es el servidor.
  - `hooks/useBanState.ts` (montado en `FloatingWidget`, como `useMessageAlert`, con el widget abierto o minimizado) pide
    `ban:state` al conectar, escucha `user:ban` (un admin lo bloquea o desbloquea en vivo) y lo vuelve a pedir si un envio responde
    `USER_BANNED`. Se limpia al cerrar sesion.
  - Si el bloqueo tiene vencimiento, el hook libera la interfaz al llegar esa fecha, sin recargar (el servidor ya lo habia liberado).
  - `useBanNotice()` devuelve el texto del aviso ("Tu cuenta esta bloqueada: no puedes enviar mensajes", con "hasta dd-mm-yyyy hh:mm"
    si es temporal). Reemplaza al campo de texto con la molecula `ComposerNotice` (la misma del chat de Soporte finalizado) en
    `ChatPanel` (general, directo y Soporte) y en el primer mensaje de un chat nuevo (`DraftChat`).
  - El bloqueado sigue leyendo todo. No se le muestra el motivo.
- **Un agente bloqueado no puede hacer nada:** a diferencia de un cliente bloqueado (que solo pierde la escritura), `AgentView` reemplaza todo
  el panel por `BannedAccountView` mientras `banStore.banned`: un aviso con el plazo ("Tu cuenta esta bloqueada hasta ...") y la salida para
  cerrar sesion. No se le avisa de mensajes nuevos (`useMessageAlert` se silencia). El servidor tambien se lo impide (b12 seccion 9), asi que
  la pantalla es solo el aspecto de algo que ya no puede hacer.
- **Lista de bloqueados y bloqueo desde Usuarios (admin):**
  - Chip `Bloqueados (N)` que filtra solo a quienes tienen un bloqueo vigente.
  - Cada fila bloqueada lleva la etiqueta `Bloqueado`, el plazo y quien lo aplico ("Bloqueado hasta 24-11-2026 14:30 por boss" o
    "Bloqueado de forma permanente por boss") y el motivo ("Motivo: spam repetido").
  - `Bloquear` abre `UserBanForm`: dias (atajos de 1, 7 y 30 dias y `Permanente`; vacio es permanente; maximo 3650) y **motivo
    obligatorio** (hasta 200 caracteres, con contador). `Desbloquear` quita el bloqueo. Un admin no muestra el boton de bloquear.
  - El efecto es inmediato en el usuario afectado (`user:ban`).
  - Los datos salen de `GET /users` (`banned`, `banned_until`, `banned_by_username`, `banned_reason`, `ban_count`) y de `POST` y
    `DELETE /users/{id}/ban` (`useUsers.banUser(id, days, reason)` y `unbanUser`).
- **Avisos del comando que se agregaron tras la revision:** `AMBIGUOUS_USER` ("Hay varios usuarios que coinciden... escribe el nombre
  exacto o el correo") y `FORBIDDEN` ("Ya no tienes permiso de administrador para moderar"). Si desbloquear desde la lista falla (por ejemplo
  otro admin ya lo habia desbloqueado) se muestra el error con un `FeedbackBanner` sobre la lista, no se pierde en silencio.
- **Historial:** si una persona fue bloqueada alguna vez (`ban_count > 0`, aunque hoy este libre) su fila muestra el enlace
  `Historial (N)`, que abre `UserBanHistory`: una linea por evento, del mas reciente al mas antiguo ("Bloqueado hasta ... (vencio)",
  "Bloqueado de forma permanente", "Desbloqueado"), con el motivo, la fecha y quien lo hizo. Carga `GET /users/{id}/bans`, con loader y
  boton de reintentar si falla. Muestra el codigo real del error (no siempre un error de red) y su alto maximo usa `dvh`.
  El detalle del bloqueo (`banned_reason`, `banned_by_username`, `banned_at`, `ban_count`) solo lo recibe el admin; para el resto llega en
  `null`, por eso esos campos del tipo `User` son opcionales y pueden ser `null`.
- **Historial y ascensos:** si el bloqueo se levanto porque la persona paso a admin, el evento dice "Desbloqueado al ascenderlo a admin"
  (`users.banned.history.unbanPromoted`): el servidor lo registra con el codigo `promoted_to_admin` y la interfaz lo traduce. Solo los
  bloqueos muestran "Motivo: ..."; un desbloqueo nunca.
- **i18n:** claves `chat.commandBanDesc`, `commandUnbanDesc`, `commandArgBan`, `commandArgUser`, `banDonePermanent`, `banDoneUntil`,
  `unbanDone`, `banUserNotFound`, `banCannotBanAdmin`, `unbanNotBanned`, `banUsage`, `unbanUsage`, `banReasonRequired`,
  `banReasonTooLong`, `bannedNotice`, `bannedUntilNotice`, el bloque `users.banned.*` (incluido `history.*`) y `errors.USER_BANNED`,
  `CANNOT_BAN_ADMIN`, `NOT_BANNED`, `REASON_REQUIRED` y `REASON_TOO_LONG`.

## 15. Reintentar ante un error de red

Un `NETWORK_ERROR` solo decia que algo fallo y no ofrecia salida. Ahora los lugares donde el usuario no tenia como reintentar tienen un
boton, y ese boton **no prueba una sola vez**: hace hasta **3 intentos repartidos en 3 segundos** con un loader.

- **Como reintenta (`lib/retry.ts`, `retryOnNetworkError`):** los intentos arrancan en 0 s, 1 s y 2 s. Corta en cuanto alguno obtiene una
  respuesta del servidor, sea exito o un error (repetir no lo arregla). Si los tres fallan por red espera hasta cumplir los 3 s, para
  que el loader se vea completo. Nunca lanza. Verificado con un script desechable: todos fallan (3 intentos, 0, 1 y 2 s, total 3 s),
  exito en el segundo (corta al segundo), respuesta del servidor (un solo intento, sin esperar) e intentos lentos (3 intentos maximo).
- **Inicio de sesion y registro:** el aviso trae un boton de recargar (icono `RotateCw`, solo icono para no quitarle ancho al texto y que
  un mensaje de 2 lineas siga cabiendo en el espacio reservado). Mientras reintenta el **aviso sigue visible** y el boton muestra un
  loader (`Spinner`) y queda deshabilitado; el formulario tambien se bloquea. Si todos los intentos fallan aparece un aviso nuevo
  (el efecto glitch se repite) con el boton listo. Si el servidor responde algo, se muestra eso (sesion iniciada o su error).
  `Feedback.action` es `{ label, onClick }` y `onClick` puede devolver una promesa: `FeedbackBanner` pone el loader mientras dure.
  El intento unico esta en `attemptLogin` y `attemptRegister`, que devuelven `'done'` (el servidor respondio) o `'network'`.
- **Asistente de configuracion (paso 2):** el aviso de error de conexion lleva el mismo boton con loader y reintenta 3 veces en 3 s.
- **Pantalla de error del widget** (fallo al verificar el proyecto): `ErrorPlaceholder` acepta `onRetry` (puede devolver una promesa) y
  muestra "Intentar de nuevo" con loader mientras corre. `WidgetShell` reintenta la verificacion 3 veces en 3 s sin salir de esa pantalla.
- **Un 429 no se reintenta:** si la verificacion del proyecto responde que se excedio el limite, `verifyProject` lo marca (`rateLimited`)
  y el reintento no insiste (3 intentos seguidos solo empeorarian el limite).
- Los formularios modales (editar o crear usuario, etc.) ya se reintentan con su propio boton de guardar. Las pantallas con
  `ConnectionGate` o el banner de conexion ya tenian reintento.

## 16. Colores de los comandos `/`

Al escribir un comando que tiene parametros, cada trozo se pinta segun el **tipo de argumento**. El color depende del tipo y no del
comando: un color significa lo mismo en todos.

| Tipo | Color | Token | Que es | Ejemplo |
|---|---|---|---|---|
| `command` | azul claro | `--arg-command` (acento) | el comando mismo | `/ban` |
| `target` | blanco | `--arg-target` | a quien se aplica (usuario) | `ana` |
| `time` | amarillo | `--arg-time` | un plazo: dias o segundos | `7` |
| `choice` | verde menta | `--arg-choice` | un valor de una lista cerrada (estado) | `priority` |
| `reason` | rojo | `--arg-reason` | el motivo de una accion de moderacion | `spam repetido` |
| `message` | texto normal | `--arg-message` | el mensaje que el comando envia | `hola` |

Ejemplos: `/ban` azul, `ana` blanco, `7` amarillo, `spam repetido` rojo. `/testnotify 15 hola` tiene el comando azul, `15` amarillo y `hola` normal.
`/changestatus priority` tiene el comando azul y `priority` verde.

- **Reglas de la convencion:**
  - Se asigna por **tipo**, nunca por comando. Un comando nuevo no inventa colores: declara sus `args` con tipos existentes.
  - Rojo se reserva para lo que justifica una accion seria (el motivo de un bloqueo). El mensaje de `/test` no es rojo: es texto normal.
  - Amarillo es siempre una duracion o un numero de espera. Verde es siempre un valor elegido de una lista.
  - **Solo cambia el color**, nunca el grosor, el tamano ni el espaciado. La capa de colores se dibuja sobre el campo de texto y cualquier
    diferencia la desalinearia del cursor.
- **Cuando se pinta:** solo si lo escrito es un comando conocido **que esa persona puede ejecutar** (`commands` ya llega filtrado por rol y
  sala, asi un cliente no ve colores) y el servidor lo trataria como comando. Si no, el campo es el de siempre. Casos:
  - `/ban ana siete`: `ana` blanco y `siete` rojo (el servidor lo toma como motivo de un bloqueo permanente).
  - `/ban ana 7 spam`: los dias solo son amarillos si son un entero; si no, ese trozo es parte del motivo (`ArgKind` `numeric: 'optional'`).
  - `/testnotify hola`: sin numero el servidor lo envia como texto normal, asi que no se pinta nada (`numeric: 'required'`).
  - Un comando desconocido, un comando de otro rol, una barra con espacio (`/ ban`) o con una imagen adjunta: sin colores.
  - Espacios iniciales: el servidor hace `strip()`, asi que `  /ban ana x` tambien se pinta.
- **Una sola fuente de verdad:** `ChatCommandDef.args` (en `lib/chatCommands.ts`) declara los argumentos en orden: tipo (`kind`), etiqueta de la
  ayuda (`labelKey`), si es un entero obligatorio u opcional (`numeric`) y si consume el resto del texto (`rest`). De ahi salen la ayuda del popup
  (`<usuario> [dias] <motivo>`, tambien coloreada con los mismos colores) y el coloreado del campo. Para sumar un comando: agregarlo al
  catalogo con sus `args` y al backend (`app/core/chat_commands.py`); las etiquetas son claves `chat.arg*` en i18n.
- **Tokenizador** (`lib/commandTokens.ts`, `tokenizeCommandInput`): logica pura, sin React ni stores, que copia las reglas con las que el servidor
  interpreta el comando. Los trozos unidos reconstruyen el texto **exacto** (espacios y saltos de linea incluidos).
- **Tecnica del campo:** un `textarea` no admite colores por trozo, asi que se usa una capa espejo:
  - Con un comando valido el `textarea` pasa a texto transparente (`.msg-textarea--highlight`, con `caret-color` visible: el cursor y la
    seleccion siguen siendo suyos) y encima, sin captar clics, `.msg-input-mirror` repite el mismo texto pintando cada trozo.
  - Mismas medidas que el `textarea`: tipografia, relleno, borde, interlineado y partido de lineas (`pre-wrap` y `overflow-wrap`). Un salto de
    linea al final lleva un caracter de ancho cero detras para que ocupe alto.
  - El campo crece solo hasta 90 px: la capa copia su desplazamiento (`scrollTop`) en cada `scroll` y cada cambio de texto.
  - **Con un comando valido el campo oculta su propia barra de desplazamiento**: ocuparia ancho y el texto de la capa se partiria distinto.
    Se sigue desplazando con la rueda y el teclado. Sin comando, la barra es la de siempre.
- **Aislada de la pagina host:** el campo y la capa fijan a mano `font-weight`, `font-style`, `letter-spacing`, `word-spacing`,
  `text-transform`, `text-indent` y `text-align`. Sin eso, un sitio con `body { letter-spacing: .02em }` o `text-align: center` los afectaria
  distinto (el `textarea` trae sus valores del navegador y el `div` hereda los de la pagina) y el texto coloreado se desplazaria.
- **Mismo alto desplazable:** el relleno vertical va en el contenido de la capa (`.msg-input-mirror__text`), no en su contenedor, para que su
  `scrollHeight` mida lo mismo que el del `textarea`. Si no, en Safari e iOS el ultimo renglon queda hasta 10 px mas arriba al llegar al final.
- **Deshabilitado:** con el campo apagado (sin conexion o subiendo una imagen) la capa baja su opacidad igual que el `textarea`.
- **Accesibilidad:** la capa es `aria-hidden` (los lectores de pantalla leen el `textarea`). En modo de colores forzados (alto contraste) se
  desactiva la capa y se usa el texto normal del campo.
- **Temas:** los seis `--arg-*` se declaran en `tokens.css` (oscuro) y se **redeclaran** en `themes/light-clean.css`, porque un `var()` se resuelve
  donde se declara y el tema claro no heredaria los valores. En el claro amarillo, verde y rojo van mas oscuros (`#9a6b00`, `#00805a`, `#c8264a`).
  Las clases `.cmd-kind--*` viven en `styles/molecules/command-args.css`, una sola hoja para el campo y la ayuda del popup.
- **Lo que el servidor no toma como comando no se pinta:** `/testnotify` solo es un comando con 0 a 300 segundos (`CommandArg.max`) y con
  texto (`CommandArg.needsText`). `/testnotify 999 hola`, `/testnotify 301 hola` y `/testnotify 5` (sin texto) los envia el servidor como
  mensaje normal, asi que no se pintan. El comando a secas (`/testnotify`, `/test`) si se pinta, la interfaz no deja enviarlo. El motivo de
  `/ban` no exige texto: sin motivo el servidor SI lo trata como comando y avisa.
- **Verificacion:** el tokenizador se probo con pruebas automaticas (`tests/commandTokens.test.mts`): 20 casos (los de arriba y mas: mayusculas, espacios dobles, texto sobrante,
  comando de otro rol) y 8 reconstrucciones exactas del texto, incluidos saltos de linea, tabulaciones y emojis. Typecheck y build pasan y se
  comprobaron los valores de los tokens en ambos temas del CSS compilado. **No se vio renderizado**: la alineacion de la capa con el cursor, sobre
  todo con varias lineas y en movil (iOS), conviene revisarla a mano.

## 17. Textos de accesibilidad

Los `aria-label` y `title` fijos en un solo idioma pasaron a `t()` bajo `accessibility.*`: minimizar, restaurar tamano, expandir, restaurar,
emojis, opciones del mensaje, y mostrar, ocultar, copiar y generar contrasena (el de generar mezclaba ingles y espanol). El cerrar del asistente de
configuracion usa `widget.close`. Solo queda fijo el nombre de la marca (`AzanoLabs`). es y en tienen las mismas 347 claves.

## 18. Pendiente

- Persistir los no leidos (hoy se pierden al recargar).
- Hecho (paridad General/Soporte): el staff conectado recibe `message:notify` de los mensajes del cliente en su ticket,
  los avisos de chats directos marcan el icono de Usuarios y la fila de la persona (no hay tarjeta de directos), y el
  borrador de chat nuevo reintenta ante NETWORK_ERROR (3 intentos en 3 s con loader).
- Valorar un reset propio o Shadow DOM si algun sitio host rompe el widget.
- Pruebas automaticas de frontend solo para logica pura (`pnpm test`); sin pruebas de componentes.
- Mostrar el motivo al usuario bloqueado (hoy solo lo ve el admin).
