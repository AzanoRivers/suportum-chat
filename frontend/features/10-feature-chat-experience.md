# 10 - Experiencia de Chat: visor de imagen, historial paginado, comandos y carga - Frontend

> **Feature ID:** f10
> **Contraparte:** `backend/features/10-feature-chat-experience.md` (b10)
> **Dependencias:** f00 (Foundation), f01 (Auth Widget), f02 (Chat Core), b10
> **Estado:** implementado (2026-10-20). Pendiente de Reviewer y de prueba manual completa.
> **Origen:** sesion de mejoras del 2026-10-20 sobre el widget y el demo.

## 1. Resumen

| # | Cambio | Archivos principales |
|---|---|---|
| 1 | Subida de imagen con refresh de token | `hooks/useChat.ts` |
| 2 | Imagen del chat resuelve contra el API (no contra el sitio host) | `molecules/ImageAttachment.tsx` |
| 3 | Visor de imagen con animacion, barras, copiar y descargar | `molecules/ImageLightbox.tsx`, `styles/molecules/image-lightbox.css` |
| 4 | Imagen con texto en el mismo mensaje | `molecules/MessageInput.tsx`, `hooks/useChat.ts`, `molecules/MessageBubble.tsx` |
| 5 | Scroll inicial al final y paginacion del historial | `organisms/MessageList.tsx`, `hooks/useChat.ts`, `store/chatStore.ts` |
| 6 | Comandos `/` con sugerencias (admin) | `lib/chatCommands.ts`, `molecules/CommandSuggestions.tsx` |
| 7 | Pantalla "Verificando sesion" y reintentos | `organisms/LoadingScreen.tsx`, `hooks/useSessionVerifier.ts` |
| 8 | Demo: neon de laboratorio y etiqueta TEST | `apps/demo/src/demo.css`, `App.tsx` |
| 9 | Dependencias a `@latest` | `package.json`, `pnpm-lock.yaml` |
| 10 | Errores de conexion: reintentando y, a los 15 s, error | `organisms/ConnectionGate.tsx`, `hooks/useSocketStatus.ts`, `lib/api.ts` |

## 2. Subida de imagen y URL del adjunto

- `sendImage` usaba un `fetch` crudo con el token del store: al expirar (15 min) respondia 401 y la
  imagen no se enviaba. Ahora usa `apiClient.postForm`, que renueva el token ante
  `AUTH_TOKEN_EXPIRED` y reintenta.
- El backend guarda `/uploads/...` relativo al API. `ImageAttachment` antepone `getBaseUrl()`
  (el `apiUrl` del widget), como ya hacia el logo.

## 3. Visor de imagen (`ImageLightbox`)

- **Animacion FLIP**: crece desde la posicion de la miniatura y vuelve a ella al cerrar. Los
  valores `--lb-x/--lb-y/--lb-s` los calcula JS (unica excepcion permitida de custom properties
  inline). Escape, clic fuera o la X cierran. Con `prefers-reduced-motion` no anima.
- **Barra superior** (copiar enlace, descargar, cerrar) y **barra inferior** con el texto del
  mensaje (2 lineas maximo, termina en `...`, solo si hay texto). Las barras aparecen al terminar
  la expansion y salen primero al cerrar.
- **Sin sangrado de color**: el frame lleva fondo oscuro con 3px de padding y esquinas
  concentricas (12px / 9px), y las barras no usan `backdrop-filter` (el blur deja un halo claro
  en el borde con imagenes blancas).
- Copiar usa Clipboard API con fallback `execCommand`; descargar usa `fetch` + blob con
  fallback a abrir en otra pestana (CORS).
- Queda confinado al panel del widget (los ancestros tienen `transform` y `overflow: hidden`):
  se mantiene dentro del arbol para conservar el scope `.suportum-root`.

## 4. Imagen con texto

`MessageInput` envia el texto escrito junto con la imagen pendiente (`onSendImage(file, caption)`),
`useChat.sendImage` lo manda como campo `content`, y `MessageBubble` pasa `message.content` al
visor. La burbuja muestra imagen arriba y texto con hora debajo.

`MessageInput.onSend` ahora puede devolver `false` (o una promesa) para conservar el texto si
fallo el envio, y acepta `allowImages={false}` para ocultar el adjuntar.

## 5. Scroll y paginacion

- **Carga inicial**: salta al final sin animacion (antes hacia `scrollIntoView` suave de todo).
- **Mensaje nuevo**: baja con animacion solo si ya se estaba abajo o el mensaje es propio.
- **Subir**: a 120px del borde superior (o si el contenido no llena el panel) se pide la pagina
  anterior (`message:load_more`). Al insertarla se conserva la posicion de lectura
  (`overflow-anchor: none` y ajuste manual). Un indicador flotante muestra la carga.
- **Reinicio**: `useChat` hace `clearRoom` al salir de la sala; al volver siempre parte de la
  ultima pagina y desde el final.
- No hay virtualizacion: solo se renderizan las paginas cargadas (50 al entrar).

## 6. Comandos `/`

`lib/chatCommands.ts` es el catalogo para la UI; la ejecucion y autorizacion real son del
servidor (b10). `getAvailableCommands(role)` filtra por rol y `ChatPanel` lo pasa a
`MessageInput` como `commands`. El popup `CommandSuggestions` aparece al escribir `/nombre`:
filtra mientras se teclea, navega con flechas, Enter o Tab eligen, Escape cierra, alto maximo
176px con scroll. Un comando conocido sin texto no se envia.

## 7. Pantalla de carga

- `WidgetShell` renderizaba `LoadingScreen` sin `apiUrl`, asi que mostraba el logo por defecto
  "AzanoLabs" con su punto celeste. Ahora recibe `apiUrl` y muestra logo del proyecto, o su
  nombre, o `SuportumChat` como generico. Reserva el espacio hasta que llega el branding
  (maximo 1,2 s).
- Loader de barra con brillo en vez del spinner (el texto estaba duplicado). A los 8 s agrega
  "Esta tardando mas de lo normal. Reintentando...".
- `useProjectBrandingPublic` ya no consulta si `apiUrl` esta vacio (hacia un fetch relativo al
  sitio anfitrion).
- `useSessionVerifier` reintenta con espera creciente (1 s a 10 s) ante error de red o respuesta
  no 401/403. Antes quedaba cargando para siempre si el backend se reiniciaba.

## 8. Demo

- Neon del logo: ciclo de 16 s con parpadeos rapidos y dos apagones atenuados (`opacity: 0.18`,
  nunca invisible). Etiqueta `TEST` con degradado arcoiris animado (misma tecnica que `PayBadge`
  de support-pay), girada, junto al logo.
- `vite.config.ts` pasa a ESM real (`"type": "module"` en el demo, `import.meta.url` en lugar de
  `__dirname`).

## 9. Dependencias

Todo en `@latest` (react 19.3, vite 8.3, tailwind 4.3.3, tsup 9, lucide 1.59, entre otras).
**Sigue vigente el workaround de tipos**: tsup 9 con TypeScript 7 aun no genera `.d.ts` (ni con
`@typescript/typescript6`), se mantiene `dts: false` y `tsc --emitDeclarationOnly`. Detalle en
`update-context.md`.

## 10. Errores de conexion (reintentando y error a los 15 s)

Problema: al abrir una app con el backend caido o lento, los stores tragaban el error y quedaban
"cargados y vacios" (la pantalla parecia no tener nada), una peticion sin respuesta dejaba el
spinner para siempre, el socket se rendia tras 10 intentos y `isConnected` no se actualizaba al
reconectar (el texto `chat.connectionLost` existia pero nunca se mostraba).

- `lib/api.ts`: limite de tiempo (10 s, 60 s en subidas). Sin red, servidor caido o timeout se
  convierten en `ApiError('NETWORK_ERROR', 0)`.
- `lib/socket.ts`: `reconnectionAttempts: Infinity` con espera maxima de 5 s.
- Stores de ordenes, usuarios, tickets y Soporte: `hasLoaded` (se cargo con exito alguna vez) y
  `failed` (el ultimo intento fallo); las funciones de carga devuelven `boolean`.
- `ConnectionGate` envuelve cada app que carga datos (Soporte, Tickets, Ordenes de cliente, Tablero
  de ordenes, Usuarios). Sin datos y con fallo muestra "Reintentando conexion..." y reintenta cada
  2,5 s. A los 15 s sin cargar (falle o no responda) muestra "Error de conexion" con boton
  "Intentar de nuevo", que reinicia el plazo. Con datos ya cargados y un refresco fallido deja ver
  el contenido con una franja de aviso.
- Chat: `useSocketStatus` expone el estado real del socket. Pasados 2 s sin conexion el chat
  muestra la franja "Conexion perdida. Reconectando..."; a los 15 s pasa a error con boton de
  reintento (`socket.connect()`). El input vuelve a habilitarse solo al reconectar.
- No cubre `AdminSettings` ni `ProfilePanel` (cargan con su propio estado local).

## 11. Pendiente

- La vista previa del logo en `AdminSettings` pasa una URL relativa a `LogoUploader`: puede
  verse rota por la misma razon que el adjunto (sin verificar).
- Sin pruebas automaticas de frontend (el paquete no tiene runner de tests).

## 12. Ampliaciones posteriores

Aviso con el widget minimizado, puntos de no leidos, cursor automatico, comandos con ayuda y buscador, colores
de estado y marcas `Chat <estado>`: `frontend/features/12-feature-chat-alerts-and-status.md` (f12).
