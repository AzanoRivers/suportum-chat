# Historial de Sesiones: Suportum

> Archivo append-only. El Orchestrer agrega una entrada al cerrar cada sesión.
> No borrar ni editar entradas anteriores.

---

## 2026-06-08: f01 backend Foundation: APPROVED

**Scope:** backend solamente
**Archivos creados:** `app/core/auth.py`, `app/core/guards.py`, `app/core/project.py`, `app/core/project.py`, `app/api/v1/setup.py`, `app/api/v1/auth.py`, `app/models/setup.py`, `app/models/auth.py`
**Archivos modificados:** `app/api/v1/router.py`, `app/config.py`, `app/database.py`, `.env`, `.env.example`

**Correcciones post-review:**
- `app/config.py`: model_validator `mode="before"` para tratar `DATABASE_URL=""` como no definido y usar default de `tempfile.gettempdir()`
- `app/core/guards.py`: `HTTPAuthorizationCredentials | None` → `Optional[HTTPAuthorizationCredentials]` (Python 3.9)
- `app/core/project.py`: `dict | None` → `Optional[dict]` (Python 3.9)
- `app/database.py`: `Connection | None` → `Optional[aiosqlite.Connection]` (Python 3.9)

**Restricciones documentadas:**
- Python 3.9 en VPS: usar `Optional[X]` de `typing`, no `X | Y`
- Datos en `tempfile.gettempdir()/suportum/` (Windows: `%TEMP%`, Linux: `/tmp`)

---

## 2026-06-08: f02 backend Chat Core: APPROVED

**Archivos creados:** `app/sockets/rooms.py`, `app/sockets/events.py`, `app/api/v1/messages.py`
**Archivos modificados:** `app/api/v1/router.py`, `app/main.py`

**Correcciones post-review:**
- `events.py`: `on_direct_open` ahora une al target al room usando dict `_connected` (namespace -> {user_id: sid}), actualizado en connect/disconnect
- `main.py`: em dash en comentario reemplazado por guion simple

---

## 2026-06-08: f03 backend Tickets: APPROVED

**Archivos creados:** `app/api/v1/tickets.py`
**Archivos modificados:** `app/api/v1/router.py`, `.env` (fix BOM UTF-8)

**Correcciones post-review:**
- Docstring: em dash reemplazado por `:` en las 5 lineas del modulo
- Transicion invalida: `error_response("FORBIDDEN", 403)` corregido a `error_response("INVALID_TRANSITION", 400)`
- `agent_id`: agent puede asignarse a si mismo; admin puede asignar a cualquier agent
- Validacion al cambiar `agent_id`: verifica que el usuario existe en el proyecto con `role = agent` e `is_active = 1`

**Fix adicional:** `.env` tenia BOM UTF-8 que causaba que pydantic-settings leyera la primera clave como `﻿project_name`, bloqueando todos los imports.

---

## 2026-06-08: f04 backend Orders: APPROVED

**Archivos creados:** `app/api/v1/orders.py`
**Archivos modificados:** `app/api/v1/router.py`

**Aprobado en primera ronda.** Sin correcciones necesarias.

**Implementado:**
- Maquina de estados: `pending/active/taken/completed/cancelled`, `completed` es terminal
- `details` como JSON serializado (TEXT en SQLite), max 50KB, fallback `{}`
- Filtros GET: `?status=a,b,c`, `?agent_id=me`, `?client_id=` (solo agent/admin)
- Socket.IO: `order:updated` con `action=created|updated` a `orders:board`
- IDOR: client solo ve sus ordenes, get individual con doble filtro `id + project_id`

---

## 2026-06-08: f05 backend Users: APPROVED

**Archivos creados:** `app/api/v1/users.py`, `app/core/utils.py`
**Archivos modificados:** `app/api/v1/router.py`

**Aprobado en primera ronda.** Sin correcciones necesarias.

**Implementado:**
- CRUD completo con permisos por rol (admin todo, agent/client perfil propio)
- `password` nunca en respuestas; `SELECT` siempre lista campos explicitamente
- Soft delete: `is_active = 0`, no DELETE fisico
- IntegrityError capturado para `409 EMAIL_TAKEN` / `409 USERNAME_TAKEN`
- Proteccion anti-lockout: admin no puede desactivarse ni cambiar su propio rol
- `app/core/utils.py` con `now_iso()`

---

## 2026-06-08: f05 backend Upload Images: APPROVED

**Archivos creados:** `app/api/v1/upload.py`, `app/core/upload.py`
**Archivos modificados:** `app/api/v1/router.py`, `requirements.txt` (Pillow agregado)

**Correcciones post-review:**
- Codigos de error: `IMAGE_TOO_LARGE` → `UPLOAD_TOO_LARGE`, `IMAGE_MIME_NOT_ALLOWED` → `UPLOAD_TYPE_NOT_SUPPORTED`, `IMAGE_PROCESS_ERROR` → `UPLOAD_CORRUPT`
- RGBA aplanado a RGB sobre fondo blanco (`Image.new("RGB")` + `paste` con mask)
- Segmento `chat/` agregado al path en disco y a la URL publica
- Response shape corregida a `{ "message_id", "attachment": { url, width, height, size_bytes } }`

---

## 2026-06-08: f07 backend Polish: APPROVED

**Scope:** backend solamente
**Archivos creados:** `app/core/logging_config.py`, `app/core/request_logger.py`
**Archivos modificados:** `app/config.py`, `app/main.py`, `app/sockets/events.py`, `.env`, `.env.example`

**Implementado:**
- `SOCKET_MSG_RATE_MAX` y `SOCKET_MSG_RATE_WINDOW` en `config.py` + `.env` / `.env.example`
- `events.py` usa `settings.SOCKET_MSG_RATE_MAX/WINDOW` en lugar de valores hardcodeados
- `logging_config.py`: `setup_logging(level)` configura root logger con formato estructurado `timestamp | level | name | message`
- `request_logger.py`: middleware `RequestLoggerMiddleware` que loguea cada HTTP request con `method`, `path`, `status`, `duration_ms`, `user` (extraido del JWT si presente)
- `main.py`: llama `setup_logging(settings.LOG_LEVEL)` al arrancar + agrega `RequestLoggerMiddleware`
- `events.py`: logging estructurado agregado a `room:join`, `room:leave`, `message:send`, `direct:open`
- `python -c "from app.main import socket_app; print('OK')"` pasa sin errores

**Notas:**
- `LOG_LEVEL` configurable via `.env` (default: INFO)
- uvicorn.access, socketio y engineio silenciados para reducir ruido en logs


**Archivos creados:** `app/api/v1/projects.py`
**Archivos modificados:** `app/api/v1/router.py`

**Aprobado en primera ronda.** Sin correcciones necesarias.

**Implementado:**
- `GET /projects/me`: admin-only, retorna todos los campos del proyecto incluyendo api_key
- `PATCH /projects/me`: merge de settings (no reemplaza), actualiza name y/o settings
- `POST /projects/me/rotate-key`: genera nuevo `sproj_{uuid4().hex}`, invalida namespace viejo en Socket.IO
- `_row_to_project`: deserializa `settings` JSON a dict, convierte `is_active` a bool
- Proteccion SQL: SET clause construida con claves literales del codigo, valores siempre con `?`

---

## 2026-06-09 - F00 frontend Foundation - APPROVED

**Scope:** frontend solamente
**Archivos creados:**
- `frontend/package.json` - root monorepo
- `frontend/packages/suportum-chat/package.json` (version 0.1.0, publishConfig, files con README.md), `tsconfig.json`, `tsup.config.ts`
- `frontend/apps/demo/package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/demo.css`
- `frontend/apps/demo/public/azanolabs-logo.png` (copiado desde azanolabs-web, ignorado en git)
- `frontend/packages/suportum-chat/src/atoms/Button.tsx`, `Input.tsx`, `Badge.tsx`, `Avatar.tsx`, `Spinner.tsx`
- `frontend/packages/suportum-chat/src/providers/ThemeProvider.tsx`
- `frontend/packages/suportum-chat/src/templates/FloatingWidget.tsx` (placeholder, implementacion completa en F01)

**Correcciones aplicadas:**
- `tsup.config.ts`: `injectStyle: true`, `minify: true`, `treeshake: true`, `sourcemap: false` (bundle JS lleva CSS embebido, cero imports extra para el usuario)
- `package.json`: version `0.1.0`, description, script `dev: tsup --watch`, `publishConfig`, `files: [dist, README.md]`
- `App.tsx`: demo page completa - fondo navy `#041528` + grid CSS, logo AzanoLabs centrado, efecto neon glow 4 capas, animacion `neonFlicker`
- `demo.css`: CSS puro, sin Tailwind, responsive (160px / 200px / 280px), `100dvh` + fallback `100vh`
- Avatar.tsx: fallback Lucide `<User />` cuando username vacio, no caracter `?`
- Guiones largos (U+2014) reemplazados por guion simple en todos los archivos .ts/.tsx

**Resultado verificacion:**
- `pnpm --filter suportum-chat typecheck`: exit 0
- `pnpm --filter suportum-chat build`: exit 0 (ESM 10.80KB, CJS 10.87KB, DTS 1.11KB) con injectStyle
- `pnpm --filter demo dev`: Vite listo en 336ms en localhost:5173

**Notas:**
- ThemeProvider aplica clase en wrapper div (NO en document.documentElement) - correcto para widget embebible
- TypeScript 6.0.3 con ignoreDeprecations en tsconfig para DTS build
- Logo en apps/demo/public/ esta en .gitignore - cada dev lo copia desde su proyecto


---

## 2026-06-09 - F01 frontend Foundation - APPROVED

**Scope:** frontend solamente
**Archivos creados:**
- `frontend/package.json` - root monorepo
- `frontend/packages/suportum-chat/package.json`, `tsconfig.json`, `tsup.config.ts`
- `frontend/apps/demo/package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`
- `frontend/packages/suportum-chat/src/atoms/Button.tsx`, `Input.tsx`, `Badge.tsx`, `Avatar.tsx`, `Spinner.tsx`
- `frontend/packages/suportum-chat/src/providers/ThemeProvider.tsx`
- `frontend/packages/suportum-chat/src/templates/FloatingWidget.tsx` (placeholder, implementacion completa en F02)
- `frontend/packages/suportum-chat/src/vite-env.d.ts`

**Archivos modificados:**
- `src/atoms/index.ts`, `templates/index.ts`, `src/index.ts` - exports activados
- `src/i18n/en.ts` + `es.ts` - `users.profile` (string) renombrado a `users.profileMenu` para eliminar clave duplicada (TS1117)
- `src/i18n/index.ts` renombrado a `index.tsx` (JSX requiere .tsx)
- `src/lib/socket.ts` - guion largo reemplazado por guion simple en comentario
- `.claude/CHECKPOINTS.md` - ThemeProvider: especificacion corregida de `<html>` a `<div>` wrapper

**Correcciones post-review (primera ronda REJECTED):**
- `Avatar.tsx`: fallback de `'?'` reemplazado por `<User />` de lucide-react
- Todos los guiones largos (U+2014) en archivos .ts/.tsx reemplazados por guion simple

**Resultado verificacion:**
- `pnpm --filter suportum-chat typecheck`: exit 0
- `pnpm --filter suportum-chat build`: exit 0 (ESM 14.52KB, CJS 15.75KB, DTS 1.11KB)

**Notas:**
- ThemeProvider aplica clase `theme-<nombre>` en wrapper `<div>` (NO en `<html>`) - correcto para widget embebible en paginas de terceros
- TypeScript 6.0.3 instalado (latest). Requiere `ignoreDeprecations: "6.0"` en tsconfig para build DTS de tsup
- `users.profileMenu` es la clave correcta para el label del menu de perfil (no `users.profile`)

---

## 2026-06-09 - F01 frontend Auth Widget - APPROVED

**Scope:** frontend solamente
**Archivos creados:**
- `src/store/widgetStore.ts` - Zustand store: isOpen, isExpanded, open/close/expand/collapse
- `src/hooks/useAutoRefreshOnMount.ts` - restaura sesion via cookie HttpOnly al montar
- `src/hooks/useSessionVerifier.ts` - verifica token via /auth/me reactivamente
- `src/molecules/FormField.tsx` - label + Input + mensaje de error
- `src/molecules/StepIndicator.tsx` - puntos de progreso + "1 / 3"
- `src/molecules/ForbiddenPlaceholder.tsx` - ShieldOff + i18n
- `src/molecules/ErrorPlaceholder.tsx` - AlertCircle + codigo de error localizado
- `src/organisms/LoginView.tsx` - formulario login con banner de error
- `src/organisms/SetupWizard.tsx` - wizard 3 pasos (proyecto, admin, api_key copiable)
- `src/organisms/LoadingScreen.tsx` - spinner centrado con label
- `src/templates/ChatButton.tsx` - boton flotante fixed, MessageCircle, posicion configurable
- `src/templates/WidgetShell.tsx` - routing por rol: setup/login/loading/client/agent/admin
- `src/templates/FloatingWidget.tsx` - implementacion real (reemplaza placeholder de F00)

**Archivos modificados:**
- `src/atoms/Spinner.tsx` - prop label agregada para aria-label accesible
- `src/i18n/en.ts` + `es.ts` - 13 claves nuevas (auth.*, setup.*, widget.*, errors.*)
- `src/molecules/index.ts`, `organisms/index.ts`, `templates/index.ts` - exports actualizados
- `src/styles/globals.css` - clase .widget-full-height con 100dvh + fallback 100vh

**Correcciones post-review (primera ronda REJECTED):**
- `molecules/ErrorPlaceholder.tsx:12` - guion largo reemplazado por guion simple en comentario

**Resultado verificacion:**
- `pnpm --filter suportum-chat typecheck`: exit 0
- `pnpm --filter suportum-chat build`: exit 0 (CJS 24.53KB, ESM 23.52KB, DTS 1.18KB)

**Notas de seguridad verificadas:**
- Access token solo en Zustand, nunca en localStorage
- isVerified=false hasta /auth/me exitoso - UI protegida no flashea
- clearSession() en 401/403 de /auth/me
- api_key del Setup Wizard se pasa via callback, nunca por URL

---

## 2026-06-09 - F02 frontend Chat Core - APPROVED

**Scope:** frontend solamente
**Archivos creados (13):**
- `store/chatStore.ts` - mensajes por room, typing por room, sin duplicados por id
- `hooks/useSocket.ts` - socket singleton via getSocket, disconnectSocket en cleanup
- `hooks/useChat.ts` - join/leave room, suscripciones con cleanup riguroso, typing debounce 1500ms
- `hooks/useChatRooms.ts` - suscripcion basica a room:opened
- `molecules/MessageBubble.tsx` - burbuja con alineacion por isOwn, texto plano, ImageAttachment opcional
- `molecules/TypingIndicator.tsx` - 3 puntos animate-bounce escalonados, texto via i18n
- `molecules/MessageInput.tsx` - textarea text-base, preview imagen, spinner upload, Enter-to-send desktop
- `molecules/ImageAttachment.tsx` - img con lightbox overlay
- `molecules/DateDivider.tsx` - Hoy/Ayer/DD-MM-YYYY con lineas horizontales
- `organisms/ChatHeader.tsx` - 48px, ChevronLeft opcional, X de cierre
- `organisms/MessageList.tsx` - grupos por fecha, scroll to bottom, .message-list CSS
- `organisms/ChatPanel.tsx` - composicion ChatHeader + MessageList + MessageInput
- `templates/ClientView.tsx` - ChatPanel conectado a room 'general'

**Archivos modificados:**
- `templates/WidgetShell.tsx` - placeholder client reemplazado por ClientView real
- `molecules/index.ts`, `organisms/index.ts`, `templates/index.ts` - exports
- `i18n/en.ts` + `es.ts` - 5 claves nuevas (chat.typingOne, typingMany, today, yesterday, generalRoom)
- `styles/globals.css` - .message-list con -webkit-overflow-scrolling: touch

**Resultado verificacion:** typecheck exit 0, build exit 0 (ESM ~34KB)

**Notas:**
- Cleanup socket usa referencias nombradas a handlers (no socket.off generico) - evita remover listeners ajenos
- addMessage verifica duplicados por msg.id antes de agregar al store
- sendImage usa solo Authorization header; backend emite message:new via socket (no agregar localmente)

---

## 2026-06-09: f04 frontend Orders Board: APPROVED

**Archivos creados:** `store/orderStore.ts`, `store/boardStore.ts`, `hooks/useOrders.ts`, `molecules/OrderStatusBadge.tsx`, `molecules/OrderCard.tsx`, `organisms/OrdersColumn.tsx`, `organisms/OrdersBoard.tsx`, `organisms/OrderDetail.tsx`, `organisms/OrderCreateForm.tsx`, `organisms/ClientOrders.tsx`
**Archivos modificados:** `molecules/index.ts`, `organisms/index.ts`, `templates/AgentView.tsx`, `templates/AdminView.tsx`, `templates/ClientView.tsx`

**Correcciones post-review:**
- `OrderCard`: inlinado el badge de status con `_STATUS_COLOR` map, eliminado import de `OrderStatusBadge` (molecule no debe importar molecule)

**Implementado:**
- Kanban 5 columnas (pending/active/taken/completed/cancelled) para agent/admin
- Expand/collapse a fullscreen via `boardStore` (`fixed inset-0 z-50`)
- iOS: `WebkitOverflowScrolling: touch` + `scrollSnapType: x mandatory` en columnas
- `ClientOrders`: lista vertical con modal `OrderCreateForm`
- Socket `order:updated` actualiza board en tiempo real via `useOrders`
- `AgentView`, `AdminView`, `ClientView` con tercer tab Orders

---

## 2026-06-09: f07 frontend Polish & Mobile UX: APPROVED

**Archivos creados:** `hooks/useVirtualKeyboard.ts`, `hooks/useSwipeDown.ts`, `CHANGELOG.md`
**Archivos modificados:** `templates/ChatButton.tsx`, `molecules/ImageAttachment.tsx`, `styles/globals.css`, `templates/FloatingWidget.tsx`, `organisms/ChatPanel.tsx`, `molecules/MessageBubble.tsx`

**Aprobado en primera ronda.** Sin correcciones necesarias.

**Corregidos (bugs pre-existentes descubiertos en auditoria):**
- `ChatButton.tsx`: `color="white"` en prop Lucide reemplazado por `className="text-[--color-text-on-accent]"` (R_CSS)
- `ImageAttachment.tsx`: `bg-black/80` en lightbox overlay reemplazado por `bg-[--color-overlay-heavy]` (R_CSS)

**Implementado:**
- `@keyframes widget-open` + `.widget-enter` en `globals.css` (fade-in + slide-up 200ms)
- `FloatingWidget.tsx`: clase `widget-enter` aplicada al panel con guard `prefersReducedMotion`; swipe-down > 80px cierra el widget via `useSwipeDown`
- `ChatPanel.tsx`: `useVirtualKeyboard()` hace scroll al input activo cuando el teclado virtual redimensiona el viewport
- `MessageBubble.tsx`: envuelto en `React.memo` para evitar re-renders innecesarios
- `CHANGELOG.md`: creado con entrada v0.1.0

**Verificacion final:**
- `pnpm typecheck`: exit 0
- `pnpm build`: exit 0 (ESM 94.01KB, CJS 100.28KB, sin .css suelto en dist/)

---

## 2026-06-09: f06 frontend Themes: APPROVED

**Archivos creados:** `molecules/ThemeCard.tsx`, `hooks/useProjectSettings.ts`, `organisms/AdminSettings.tsx`
**Archivos modificados:** `styles/globals.css` (@import light-clean.css), `molecules/index.ts`, `organisms/index.ts`, `templates/AdminView.tsx` (5to tab settings), `i18n/en.ts`, `i18n/es.ts`

**Aprobado en primera ronda.** Sin correcciones necesarias.

**Implementado:**
- `ThemeCard`: molecula de preview visual con hex hardcodeados en THEME_PREVIEWS (excepcion deliberada a R_CSS para representacion visual)
- `useProjectSettings`: hook que consume `GET /api/v1/projects/me`, `PATCH /api/v1/projects/me`, `POST /api/v1/projects/me/rotate-key`; aplica tema via `setTheme()` al montar
- `AdminSettings`: formulario de configuracion de proyecto (nombre, tema, posicion, label); selector de temas via ThemeCard con preview en vivo; seccion API key con copy y rotate con confirmacion
- `AdminView`: 5to tab "Settings" + `<AdminSettings>` como contenido
- `globals.css`: `@import './themes/light-clean.css'` agregado (fix: light-clean era huerfano sin este import)
- `settings.tab` / `settings.themes.*` / `settings.positions.*` agregados a en.ts y es.ts

**Notas:**
- live theme preview: `handleThemeSelect` aplica `applyTheme()` inmediatamente; solo persiste al backend en form submit
- `initialized` flag en AdminSettings: hidrata el form desde `project` solo una vez, evita reset en re-renders

---

## 2026-06-09: Gaps audit frontend (post f07): APPROVED

**Scope:** frontend solamente: 5 gaps identificados en audit completo post f07
**Archivos creados:** `organisms/DirectChatList.tsx`
**Archivos modificados:** `organisms/index.ts`, `templates/FloatingWidget.tsx`, `templates/WidgetShell.tsx`, `organisms/UserDetail.tsx`, `templates/AgentView.tsx`, `templates/AdminView.tsx`, `i18n/en.ts`, `i18n/es.ts`, `apps/demo/src/App.tsx`

**Aprobado en primera ronda.** Sin correcciones necesarias.

**Implementado:**
- `DirectChatList`: organism que filtra rooms con `id.startsWith('direct:')` de `useChatRooms`; estado vacío con MessageCircle; click → callback `onSelectRoom`
- `FloatingWidget`: split outer (`SuportumChat`) / inner (`SuportumChatInner`); outer wraps `I18nProvider` + `ThemeProvider` internamente; props nuevos: `theme`, `locale`, `userToken`, `onSetupComplete`
- `userToken` pre-auth: `useEffect` en mount llama `setSession(userToken, null, '', '')` si no hay token activo; `useSessionVerifier` resuelve rol/userId via `/auth/me`
- `WidgetShell`: prop `onSetupComplete` pipe-through hasta `handleSetupComplete`
- `UserDetail`: prop `onStartDirectChat`; botón "Iniciar chat directo" (solo si `canManage && onStartDirectChat`); roomId = `direct:{sorted[0]}:{sorted[1]}`
- `AgentView` + `AdminView`: tab 'direct' con `DirectChatList` y navegación a `ChatPanel` con back chevron; AdminView pasa `onStartDirectChat` a UserDetail que navega al room directo
- `i18n`: claves `chat.noDirectRooms`, `chat.startDirect` en en.ts y es.ts
- `demo/App.tsx`: removidos wrappers externos `ThemeProvider` e `I18nProvider`

**Resultado verificación:**
- `pnpm --filter suportum-chat typecheck`: exit 0
- `pnpm --filter suportum-chat build`: exit 0

**Observación del reviewer (no bloqueante):**
- `useChatRooms` solo acumula rooms via evento socket `room:opened`; la lista de direct chats estará vacía en primer render frío hasta que llegue el evento del backend

---

## 2026-06-09: f05 frontend User Management: APPROVED

**Archivos creados:** `store/userStore.ts`, `hooks/useUsers.ts`, `molecules/RoleBadge.tsx`, `molecules/UserActions.tsx`, `molecules/UserRow.tsx`, `organisms/AdminUsers.tsx`, `organisms/UserCreateForm.tsx`, `organisms/UserEditForm.tsx`, `organisms/UserDetail.tsx`, `organisms/ProfilePanel.tsx`
**Archivos modificados:** `molecules/index.ts`, `organisms/index.ts`, `templates/AdminView.tsx`, `templates/AgentView.tsx`, `templates/ClientView.tsx`, `i18n/en.ts`, `i18n/es.ts`, `styles/globals.css`, `lib/api.ts`

**Correcciones post-review:**
- R_CSS: `text-white`, `bg-black/40`, `bg-white` reemplazados por CSS vars; tokens `--color-text-on-accent`, `--color-toggle-knob`, `--color-overlay` agregados a `globals.css`
- R_I18N: `'All'`, `'Email'`, `'Created'` hardcodeados reemplazados; claves `common.all`, `common.createdAt` agregadas a en.ts y es.ts
- `lib/api.ts`: fix para respuestas 204 (DELETE users): guard antes de `response.json()` evita SyntaxError en body vacio

**Implementado:**
- `AdminUsers`: lista con filtros de rol + estado, botones crear/editar/desactivar (admin only, anti-lockout)
- `UserCreateForm`: email + username + password + rol; manejo de `EMAIL_TAKEN` y `USERNAME_TAKEN`
- `UserEditForm`: cambio de rol y estado; guard `user.id === userId` retorna null (anti-lockout)
- `UserDetail`: vista de detalle del usuario; botones edit/deactivate solo para non-self
- `ProfilePanel`: cambio de username y password (sin selector de rol); iOS-safe con text-base
- `AdminView`: 4to tab "Users" + routing a UserDetail via `selectedUser`
- `AgentView` y `ClientView`: 4to tab "Profile" + ProfilePanel

---

## 2026-09-26: Reorganizacion de features + b08/b09/f08/f09: APPROVED (las 4)

**Contexto de la sesion:** arranco como debugging de un bug de produccion (DB/uploads
guardados en `tempfile.gettempdir()`, que en el VPS Linux resuelve a `/tmp` y se
puede borrar en cualquier reboot). Al arreglarlo, se detecto un segundo bug real:
`WidgetShell.tsx` decidia mostrar Setup Wizard vs Login mirando solo si `apiKey` no
estaba vacio, sin validar nada contra el backend, lo cual permitia que una key de
otro ambiente pasara como valida. Al planificar el fix como feature nueva, se
detecto ademas que `features/f08-project-branding.md` vivia en la raiz del repo
como spec full-stack unico (backend+frontend mezclados), inconsistente con el
resto de features (separadas por proyecto en `backend/features/` y
`frontend/features/`).

**Reorganizacion de specs (sin cambios de codigo):**
- `features/f08-project-branding.md` (raiz) dividido en `backend/features/08-feature-project-branding.md`
  (b08) y `frontend/features/08-feature-project-branding.md` (f08). La raiz `features/`
  ahora solo tiene el plan maestro (`fundation-suportum-plan.md`).
- Nueva feature de validacion creada ya separada desde el inicio:
  `backend/features/09-feature-apikey-domain-validation.md` (b09) y
  `frontend/features/09-feature-apikey-domain-validation.md` (f09).
- `.claude/CHECKPOINTS.md` actualizado con checkpoints especificos de F08 y F09, mas
  un checkpoint global nuevo (Python 3.9 en VPS: `Optional[X]`, nunca `X | None`).

**b08: Project Branding (backend): APPROVED:**
Ya estaba completamente implementado desde el commit foundation. Unico cambio: fix
de un em dash preexistente en `app/core/upload.py`.

**b09: Validacion API Key + Dominio (backend): APPROVED:**
**Archivos creados:** `backend/migrations/002_add_project_domain.sql`, `backend/app/core/domain.py`,
`backend/tests/test_project_verify.py`
**Archivos modificados:** `backend/app/database.py` (`run_migrations()` generalizado para
correr todos los `migrations/*.sql`, con manejo acotado de `OperationalError` porque
`ALTER TABLE ADD COLUMN` no es idempotente en SQLite), `backend/app/models/setup.py`
(`ProjectVerifyResponse`), `backend/app/api/v1/projects.py` (`GET /projects/verify`,
publico, rate limit 30/60s por IP), `backend/app/api/v1/setup.py` (bind de `domain`
al crear el proyecto).
Decisiones clave: fail closed (sin Origin/Referer resoluble → `domain_mismatch`,
nunca `ready`), sin bypass de localhost/dev (decision explicita del usuario), dominio
comparado solo por hostname (sin protocolo/puerto).

**f08: Project Branding (frontend): APPROVED (ronda 2, rechazado en ronda 1):**
Ya estaba casi completo desde una sesion anterior. Ronda 1 rechazada por 3 issues:
(1) logo default era un PNG de marca real en base64 (106 KB, triplicaba el bundle a
310 KB) en vez del SVG inline que pedia el spec, (2) boton "Quitar logo" con touch
target menor a 44px, (3) `useProjectBranding.ts` reimplementaba `fetch()` a mano en
vez de usar `apiClient` (sin interceptor de refresh/401).
**Decision del usuario:** usar el SVG placeholder generico en vez del PNG de marca
real, priorizando bundle liviano sobre fidelidad de marca.
Ronda 2: `atoms/AzanoLogo.tsx` reescrito como `<svg>` JSX inline; `.setup-logo-remove`
con `min-height/width: 44px`; `lib/api.ts` `request()` extendido para detectar
`FormData` y omitir `Content-Type` sin perder el interceptor de 401; se agrego
`apiClient.postForm()`; `useProjectBranding.ts` reescrito para usarlo. Bundle bajo de
310 KB a 206 KB ESM.

**f09: Validacion API Key + Dominio (frontend): APPROVED:**
**Archivos creados:** `molecules/ProjectNotFoundPlaceholder.tsx` (icono `PackageSearch`,
sin boton de reset), `molecules/DomainBlockedPlaceholder.tsx` (icono `ShieldAlert`,
copy "Houston, tenemos un problema... Los datos se ven raros.")
**Archivos modificados:** `lib/api.ts` (`verifyProject()`, nunca lanza), `templates/WidgetShell.tsx`
(`ShellStatus` extendido a 6 valores: `checking|setup|ready|not_found|blocked|error`;
el 6to no estaba en la tabla resumen del spec original pero si en su seccion 6),
`i18n/en.ts` y `es.ts`.
**Regla de negocio critica implementada:** cuando `verify` devuelve `not_found`, el
widget NO auto-redirige a Setup Wizard ni llama `onProjectReset()`: requiere
correccion manual de la key por parte de quien integro el widget. Error de red del
propio `verify` usa `ErrorPlaceholder` generico (`errors.NETWORK_ERROR`, reusada de
`LoginView.tsx`), nunca se confunde con `not_found` ni `blocked`.

**Deuda tecnica senalada (no resuelta esta sesion, fuera de scope):**
- Em dashes preexistentes en `backend/app/guide_ai.py`, `backend/app/services/email.py`,
  `backend/app/api/v1/users.py` (del commit foundation, no relacionados a b08/b09).
- `SetupWizard.tsx` no renderiza `<ProjectLogo>` en su propio header (el spec original
  de f08 lo mencionaba como uno de los 3 lugares, pero el contrato detallado y los
  criterios de aprobacion solo pedian el uploader del paso 1).

---

## 2026-10-20 - b10/f10 Experiencia de chat y b11/f11 Chats de Soporte - IMPLEMENTADO (sin Reviewer)

**Aviso:** estas dos parejas de features se trabajaron en una sola sesion de iteracion directa con el
usuario (sin pasar por Implementer/Reviewer). Estan implementadas y verificadas con tests de backend
y build de frontend, pero NO tienen revision del Reviewer ni prueba manual completa en navegador.

**b10 / f10 - Experiencia de chat** (specs: `backend/features/10-feature-chat-experience.md`,
`frontend/features/10-feature-chat-experience.md`)
- Imagen con texto, visor animado con copiar/descargar, historial paginado con scroll al final,
  comandos `/test` y `/testadmin` (solo admin) con popup de sugerencias, pantalla de carga con
  branding y reintentos del verificador de sesion, neon y etiqueta TEST en el demo.
- Fixes: `.webp` como `text/plain` en Python 3.9, subida a salas `direct:a:b` en Windows,
  mensaje de imagen emitido con campos distintos al contrato.
- Dependencias a `@latest`, venv local en Python 3.9 (igual al VPS 3.9.25).

**b11 / f11 - Chats de Soporte** (specs: `backend/features/11-feature-support-chats.md`,
`frontend/features/11-feature-support-chats.md`)
- Rediseno del chat directo sobre tickets: app Soporte para todos los roles, historial de tarjetas,
  8 estados, limite de 3 chats activos, creacion al enviar el primer mensaje, chat finalizado en
  solo lectura, `OsShell.setBackHandler` para atras interno.
- Migraciones nuevas: `003_add_message_simulated_as.sql`, `004_support_chats.sql`.
- Codigo eliminado: `DirectChatList`, `useChatRooms`, `TicketCreateForm`, `PriorityBadge`, `DirectApp`.
- Chats de Soporte exentos de la purga por retencion (decision del usuario).

**Decisiones del usuario:** un chat finalizado se puede leer pero no reabrir desde el usuario; la
funcion Directo se mantiene a nivel backend; la gestion de chats por el staff queda para un panel
posterior (la app Tickets cubre el hueco mientras tanto).

**Deuda detectada (no resuelta):**
- `app/core/cleanup.py` busca adjuntos en `uploads/chat/<sala>` y se guardan en
  `uploads/<proyecto>/chat/<sala>`: la purga deja archivos huerfanos en disco.
- Vista previa del logo en `AdminSettings` con URL relativa (posible imagen rota, sin verificar).
- Sin pruebas automaticas de frontend.

**Ajustes posteriores (2026-10-20):**
- Primer mensaje de un chat de Soporte con imagen (texto, imagen o ambos), `POST /tickets` ahora multipart;
  logica de imagen compartida en `core/chat_images.py`.
- Historial REST `GET /messages/{room_id}` unificado con el del socket (`core/history.py`): ya no
  revela el admin real tras mensajes simulados, incluye adjuntos y pagina con `before_id`.
- Tests nuevos: subida a chat cerrado (owner 403, staff 200), imagen del staff abre el chat,
  historial REST.

## Sesion 2026-10-21: avisos, comandos de accion y marcas de estado (b12 / f12)

Specs: `backend/features/12-feature-chat-alerts-and-status.md` y `frontend/features/12-feature-chat-alerts-and-status.md`.

- Aviso `message:notify` a la sala personal del destinatario; sonido y `(Nuevo)` con punto en la barra
  minimizada; puntos de no leidos en el icono de Soporte y en las tarjetas (`NotifyDot`, `notificationStore`).
- Comandos `/testnotify`, `/testnotifyadmin` (diferidos) y `/changestatus` (accion, con ayuda de estados,
  buscador en el popup y respuesta `command:result`).
- `refund` pasa a estado final (bloquea al dueno y libera cupo). Ultimo mensaje en las tarjetas y orden por
  `last_message_at`. Marca `Chat <estado>` como mensaje de sistema sin revelar al actor.
- Ids de mensaje UUID v7 para que el desempate del historial respete el orden de insercion.
- Fix del socket: reconectaba con el token vencido tras la inactividad (`auth` ahora es un callback).
- Cursor automatico al abrir el chat. Colores: Prioritario magenta, Cerrado rosa.
- Revision de aislamiento de estilos: 0 selectores fuera de `.suportum-root`, keyframes con prefijo.
- Las secciones equivalentes que se habian anotado en b10, f10, b11 y f11 se movieron a b12 y f12.
- Verificacion: backend 94 tests pasan, el paquete compila. Sin commits todavia. Sin prueba manual.

## Sesion 2026-11-17: ampliaciones de b12 / f12, moderacion y mejoras de interfaz

Specs: `backend/features/12-feature-chat-alerts-and-status.md` y `frontend/features/12-feature-chat-alerts-and-status.md`.

- Chat general: ahora avisa con el widget minimizado (backend: `emit_message_notify` a todos los conectados salvo el remitente;
  frontend: punto en el icono de Chat general).
- Moderacion: `/ban <usuario> [dias] <motivo>` y `/unban`, con motivo obligatorio y un admin que no puede bloquear a otro admin. Un
  bloqueado no envia mensajes, imagenes ni crea chats, y no aparece escribiendo; ve un aviso en lugar del campo de texto, en vivo
  (`user:ban`, `ban:state`). Pantalla Usuarios: lista de bloqueados, bloquear y desbloquear, motivo e historial.
- Historial de bloqueos en `user_bans_log` (solo agregar, sin FK a `users`, migraciones 005 a 007). Un hallazgo: la base local ya tenia la
  006 sin la columna `reason`, por eso la columna va en la 007.
- Glitch VHS reutilizable (`glitch.css`, `GlitchText`, `useGlitch`) y espacio reservado de errores en login y registro; ojito en la contrasena
  del login; boton de reintentar ante `NETWORK_ERROR` con 3 intentos en 3 s y loader.
- Chat: chip flotante del dia (dias en hora local, antes por dia UTC), flecha de volver al ultimo mensaje con contador, colores de los argumentos
  de los comandos en el campo de texto.
- Demo: animacion del logo sin recalcular el brillo en cada cuadro y pausada sin foco. Dependencias actualizadas. `deploy.sh` actualiza paquetes
  cuando hay versiones nuevas, con verificacion y rollback.
- Verificacion: backend 135 tests pasan, el paquete compila. Sin pruebas automaticas de frontend (scripts desechables para el tokenizador de
  comandos, el helper de reintento y los dias en hora local). Sin prueba manual.
- Pendiente: Reviewer completo de b12 y f12 y prueba manual del usuario.

### Revision de b12 y f12 (Reviewer completo, 2026-11-17)

- Backend: REJECTED por una fuga: el motivo y quien aplico un bloqueo llegaban a un agente o al propio bloqueado. Corregido (solo el admin
  recibe el detalle). Tambien: usuarios ambiguos (`AMBIGUOUS_USER`, y el REST bloquea por id), `active_ban` falla cerrado, el rol de un admin se
  relee de la base al moderar, rollback completo de `deploy.sh` (paquetes y repositorio) y pruebas de migraciones sobre una base existente.
  Suite: 146 pasan.
- Frontend: APPROVED, con dos medios corregidos (la capa de colores hereda estilos del sitio host y puede desalinearse; desfase vertical en
  Safari e iOS) y varios bajos (capa de colores con el campo deshabilitado, aviso si desbloquear falla, un 429 no se reintenta, codigo real del
  error en el historial, `dvh`, limpieza de una referencia).
- Verificacion que quedo en el repositorio: `backend/tests` (incluidos `test_migrations.py` y `test_deploy_script.py`) y
  `frontend/packages/suportum-chat/tests` (tokenizador, reintento y dias en hora local). Sin archivos de prueba sueltos.

### Decisiones tras la revision (2026-11-17)

- Un usuario ascendido a admin deja de estar bloqueado (el evento queda en el historial como `promoted_to_admin`).
- Un agente bloqueado no puede hacer absolutamente nada: guarda comun de REST (con la excepcion de `/auth/me`), sockets (`room:join`,
  `message:load_more`, `direct:open`, no se une a `general`), expulsion de las salas al bloquearlo y pantalla propia en el frontend.
- Pendientes menores resueltos: el tokenizador de colores respeta el tope de 300 s y el texto obligatorio de `/testnotify`, y los `aria-label`
  fijos pasaron a i18n. Suite: 165 backend y 25 frontend (`pnpm test`).

## Sesion 2026-11-18: tickets en tarjetas, /assign, maquinas de estados, desasignar y encabezado plegable

Specs: `backend/features/14` a `17` y `frontend/features/13` a `17`.

- f13: Tickets en grid de tarjetas coloreadas por estado (mapa unico `status-accent.css`), barra de filtros plegable con pildoras por
  estado, orden por creacion o actividad, tarjetas compactas (2 por fila en widget pequeno).
- b14 y f14: comando `/assign` solo en chats de ticket, validaciones contra ambiguedad, tooltip con admins y agentes asignables
  (`GET /tickets/assignees`).
- b15 y f15: maquinas de estados reutilizables (motor puro, maquina del ticket, maquina de comandos, maquina del compositor) con
  contrato JSON compartido backend y frontend verificado por tests.
- b16 y f16: `DELETE /tickets/{id}/agent` (admin o el agente asignado), panel plegable "Status Ticket" con pildoras de color, badge de
  admin arcoiris con `--rainbow-gradient` compartido. Carrera validar y UPDATE cerrada con `AND agent_id = ?` (codigo `TICKET_CHANGED`).
- f17: encabezado plegable del detalle de ticket (estado, titulo, cliente, agente, panel cerrado por defecto).
- b17: `PATCH /tickets/{id}` con `agent_id` aplica las mismas reglas que `/assign` (TARGET_BANNED, IS_TICKET_OWNER, TICKET_FINAL,
  ALREADY_ASSIGNED). Decision: un PATCH con estado y agente sobre un ticket final devuelve `TICKET_FINAL` sin escribir.
- Chat: borrador por sala en memoria (se borra al enviar y al cerrar sesion), altura del campo reiniciada. Punto de General: la
  escucha de `message:notify` ahora tambien con el widget cerrado y la sala activa se suelta al empezar a minimizar. No se pudo
  reproducir el bug original; dos huecos reales corregidos.
- Limpieza: 0 em dash en todo el repo.
- Verificacion: backend 2942 tests, frontend 242 tests, contrato al dia, typecheck y build limpios. Reviewer completo aprobo f15 y el
  bloque b17, b16 y frontend. Pendiente: prueba manual visual del usuario.

### Sesion 2026-11-18 (segunda parte): navegacion de detalles, transiciones y refresco de listas

- Atras del header controla la navegacion interna (`useBackHandler`): ticket, pedido y usuario vuelven a su lista y luego al home; se
  quitaron las barras y flechas de volver de TicketDetail, OrderDetail y UserDetail.
- `SlideStack` y `lib/slidePhase.ts`: transicion deslizante lista/detalle reutilizable (Tickets, Pedidos, Usuarios, Soporte).
- Salida glitch de los avisos (`FeedbackBanner`, `lib/exitPhase.ts`, `suportum-glitch-out`) y salida suave con `effect='none'`.
- Barra del detalle de ticket clicable completa (un solo boton). Contador de filtros: ahora cuenta las pildoras seleccionadas
  (`appliedFilterCount`), oculto con todos o ninguno.
- Refresco silencioso de listas (`lib/listLoad.ts`, `requestSeq.ts`, `listOps.ts`, `sessionOwner.ts`, `store/sessionReset.ts`): sin
  parpadeo al abrir un detalle, revalidacion al montar y al reconectar, descarte de respuestas viejas, reset de tickets, pedidos,
  usuarios, soporte y chat al cerrar sesion o cambiar de usuario o proyecto. El reviewer completo rechazo la primera version (fuga entre
  sesiones y listas obsoletas); corregido y aprobado por reviewer-light.
- Contrato: `react` y `react-dom` pasan a `^19.0.0` como peer (por `inert`); READMEs y spec 00 actualizados.
- Verificacion: backend 2942 tests, frontend 273 tests, typecheck y build limpios, 0 em dash. Pendiente: prueba manual visual.

### Sesion 2026-11-23: vencimiento de sesion controlado por el backend (extension de b07 y f01)

- Socket: guard de token (`requires_fresh_token`, error `AUTH_TOKEN_EXPIRED`), evento `auth:refresh`, aviso proactivo `session:expired` y
  desconexion tras gracia `SOCKET_AUTH_GRACE_SECONDS` (30).
- Duracion por env: `REFRESH_TOKEN_EXPIRE_MINUTES` (opcional, manda sobre `REFRESH_TOKEN_EXPIRE_DAYS`, ahora 1 dia por defecto).
  Boton de panico: `SESSIONS_VALID_AFTER` (epoch, tokens anteriores rechazados con `AUTH_SESSION_REVOKED` en REST, refresh, session y socket).
- `GET /api/v1/auth/session`. Cookie de refresh pasa a path `/api/v1/auth` (la antigua se limpia en login y logout).
- Frontend: `useSessionWatch` (abrir, maximizar, restaurar, visibilidad), `useSocketAuth`, aviso "Tu sesion expiro" animado con boton Ok
  (`SessionExpiredOverlay`), formularios limpios al cruzar la sesion, entrada glitch del launcher tras login (solo transform, opacity,
  clip-path y brightness).
- Docs: seccion "Control de Sesion" en `backend/README.md` (ES y EN), guia `/guide`, specs b07 y f01 (secciones 8, 9, 13, 14) y f07.
- Multisesion permitida a proposito (sin limite ni registro de sesiones).
- Pendiente: prueba manual visual de la animacion del home (mejora grafica prevista), confirmar cambio de path de la cookie antes de publicar.

### Sesion 2026-11-24 y 2026-11-25: Buzon de chats directos, registro seguro y pulido de interfaz

- b18 y f18, Buzon de chats directos: tablas `direct_chats` y `direct_chat_members`, maquina `direct_machine` con contrato compartido (apps por rol: Usuarios solo admin), REST `/api/v1/direct-chats`, acceso solo para los dos participantes (REST, socket, historial, upload), rol vigente de DB, no leidos persistentes, comandos `/close`, `/reopen`, `/ban`, `/unban` en directos, purga solo de directos cerrados. App Buzon en el frontend con filtros, busqueda, paginacion, tarjetas, dialogo de borrado por rol y buscador de usuarios (max 10). Retirado el flujo viejo de directos en Soporte. Dos bugs previos corregidos: purga de archivos huerfanos y handler de errores anidados.
- Registro seguro (extension de b07 seccion 10 y f01 seccion 15): captcha de suma validado en servidor y pintado en canvas con glitch, limites por IP (hora y minuto) y globales con interruptor a 1000 cuentas por hora, tablas `account_creations` y `security_events` para un monitor futuro, errores de bloqueo sin pistas (un solo 429 `RATE_LIMITED` y un solo `CAPTCHA_INVALID`), memoria acotada.
- Pulido de interfaz (notas 11.2 a 11.9 de f07): cuadricula synthwave en el home, menu del mensaje solo admin con hover, Usuarios y Tickets en grilla con filtros plegables, paginacion cliente, transicion al filtrar, busqueda flotante y selector de tamano, tooltip HUD en los iconos del home (0,5 s), texto no seleccionable, barra de idioma a la derecha con chispas glitch, iconos de cerrar y reabrir sin candado.
- Reviewers: completo para b18/f18 (rechazo la primera version, corregido) y para el registro seguro (rechazo por memoria y docs, corregido), rapido para el pulido (rechazo por hover fuera de media query, corregido).
- Verificacion: backend 3147 tests, frontend 519 tests, typecheck y build limpios, 0 em dash.
- Pendiente: pruebas visuales manuales (glitch, tooltip, chispas, canvas en iOS, tema claro), confirmar el cambio de path de la cookie de refresh antes de publicar, deuda menor: hover sin media query en message-bubble.css y app-launcher.css, `apps/demo/src/widget.css` desactualizado.

### Sesion 2026-11-25 (segunda parte): ajustes de seguridad y calidad, y aislamiento del widget (f19 fases 0 y 1)

- Mensajes genericos sin pistas: login "Datos invalidos" (usuario inexistente, inactivo o contrasena erronea indistinguibles, con hash dummy para igualar el trabajo) y registro con un solo codigo `DATA_IN_USE` (409). `EMAIL_TAKEN` y `USERNAME_TAKEN` se conservan solo para el alta por admin. `/setup` tambien responde `DATA_IN_USE` y se elimino `check-slug` (b07 11.3).
- Migracion 011: `account_creations` pasa a id TEXT uuid. El runner de migraciones soporta una primera linea `-- skip-if: <SELECT>` para migraciones idempotentes.
- `ConfirmDialog` reutilizable (desactivar usuario, borrar mensaje, borrar chat directo) y opcion "Abrir" solo tactil en el menu de las tarjetas.
- Barrido de `:hover` (52 reglas envueltas en `@media (hover: hover)`) con test que impide regresiones; guiño de la barra minimizada migrado a CSS. `apps/demo/src/widget.css` reducido a lo propio de la demo. Auditoria del CSS publicado (`scripts/audit-css.mjs`, `tests/cssScope.test.mts`).
- f19, aislamiento total del widget, fases 0 y 1: 14 `@keyframes` renombrados a `suportum-*`, plugin `rem` a `px` en el build, reset propio acotado con `all: initial`, nuevas reglas ERROR del audit, demo sin preflight. Decisiones: Shadow DOM `open`, `px` fijos, z-index maximo, alcance de estilos y comportamiento, entrega por fases.
- Textos de los tooltips del home por rol, y tooltip HUD con retraso de 0,5 s.
- Verificacion: backend 3157 tests, frontend 561 tests, typecheck, build y audit limpios, 0 em dash.
- Pendiente: f19 fases 2 a 5 (Shadow DOM y migracion de handlers, pagina hostil, aislamiento de comportamiento), prueba visual de la demo tras el cambio de fuente base y reset, deuda: `throw` en `lib/api.ts` y dos hooks.

### Sesion 2026-11-25 (tercera parte): f19, aislamiento total del widget

- Shadow DOM `open` bajo `suportum-chat-host`, promovido a la capa superior (Popover API) con respaldo de z-index maximo; CSS compilado a string (Tailwind, `rem` a `px`, prefijado, `--tw-*` incondicionales) e inyectado dentro del shadow; la demo usa la misma cadena que el paquete (plugin de Vite con HMR).
- Reset propio con `all: initial`, fuentes solo genericas (`system-ui, ui-sans-serif, sans-serif` y `monospace`), `::backdrop` del sitio neutralizado con `:host::backdrop`, `hostZoom` contra el `zoom` del host.
- Escudo de eventos en el host (teclado, composicion, portapapeles, raton, rueda, tactil, foco) contra JavaScript hostil del sitio; handlers del widget migrados a `domScope` y `scopeEvents` (`composedPath`, `activeElementOf`).
- Comportamiento: sin `pushState`/`popstate` (en Android el atras del sistema ya no cierra el modo ventana), almacenamiento solo `suportum:*` via `safeStorage` y apagable con `persist={false}`, sin efectos sobre titulo, body, scroll o foco de la pagina.
- Verificacion: auditoria de CSS (`scripts/audit-css.mjs`), paginas hostiles, host Tailwind y CSS puro (`scripts/isolation-run.mjs`, 52 de 52), verificacion con sesion iniciada contra backend temporal (opcional, larga), y prueba de consumo del paquete empacado (`pnpm smoke:consumer`). Dos rondas de reviewers encontraron huecos reales (checks vacuos, `::backdrop`, atajos de teclado del sitio) que se corrigieron.
- Tipos de Node: `@types/node` en la raiz del workspace y `tsconfig.node.json` del paquete; `pnpm typecheck` cubre ahora tests y `tsup.config.ts`.
- Puerta recomendada: `pnpm typecheck && pnpm test:full && node scripts/audit-css.mjs && node scripts/isolation-run.mjs && pnpm smoke:consumer`.
- Pendiente: Safari, iOS, Firefox y teclado virtual sin verificar; `throw` en `lib/api.ts` y dos hooks; dependencias sin uso en `apps/demo/package.json` (`@tailwindcss/vite`, `tailwindcss`).

### Sesion 2026-11-25 (cuarta parte): ajustes del home, tooltips y /setup

- Resize del home: se probaron un fundido, un FLIP y un glitch al redimensionar y se descartaron a pedido del usuario; el reacomodo de la grilla es nativo (CSS `auto-fill`) y el redimensionado no dispara ninguna animacion. La entrada glitch tras el login, la entrada del montaje y las chispas del idioma no cambian.
- Tooltips del home: el `>` del titulo titila sin fin (se quito el cursor `_`) y `(Support)` va en el titulo de las apps solo de staff (`STAFF_ONLY_APP_IDS`: tickets y users), no en la descripcion.
- `/setup`: slug, correo y usuario repetidos responden un unico `409 DATA_IN_USE` (igual que el registro), hash antes de comprobar para igualar tiempos, y se elimino `GET /setup/check-slug/{slug}`, un oraculo publico de existencia de proyectos. El wizard muestra el mensaje generico.
- Tipos de Node, `ConfirmDialog` y demas ajustes de la tanda anterior ya estaban commiteados; esta tanda solo agrega lo anterior.
- Verificacion: backend 3161 tests, frontend 674 tests, typecheck, build, auditoria de CSS y SSR limpios.

### Sesion 2026-11-25 a 2026-12-01 (quinta parte): chispas del home, HMR, app Ordenes en tarjetas y filtros compartidos

- Chispas al hacer clic en el fondo cuadriculado del home (base de un futuro easter egg, en pausa): racha `+1..+10` con numeros que crecen, aviso DESPEGUE o LIFTOFF al llegar a 10, bloqueo del conteo mientras dura el aviso, solo mitad inferior y nunca sobre controles, limpieza completa del canvas con dpr fraccionario. Hooks de extension `onStreak` y `onLiftoff` sin uso todavia.
- HMR del widget en Windows: el plugin `vite-plugin-widget-css.mjs` comparaba rutas con `\` contra rutas de Vite; se normaliza con `slash()` y se agrego `pnpm hmr:check`.
- f20: la app Ordenes pasa de Kanban a tarjetas en grilla con la linea visual de Usuarios y Tickets: filtros por estado, tipo, prioridad, asignacion y orden, busqueda, paginacion, detalle rehecho con linea de progreso, pulso en vivo, `content-visibility` y animacion del home pausada bajo las apps. Convencion de claves opcionales en `details` (`priority`, `amount`, `currency`, `reference`, `notes`, `due_at`). Tomar una orden como agente tambien asigna el agente.
- f20 backend: `backend/scripts/seed_orders.py` siembra 60 ordenes de prueba reproducibles con `--reset` y `--clean` (marca `_seed` y usuarios `seed_*`).
- f21: filtros compartidos (`FilterBar`, `FilterPanel`, `FilterRow`) y un solo CSS compacto para Tickets, Usuarios, Ordenes y Buzon, label encima de los controles.
- Verificacion: backend 3175 tests, frontend 739 tests, typecheck, build y auditoria de CSS limpios. Sin reviewers por pedido del usuario.
- Pendiente: prueba visual del usuario; siguiente feature b21 y f22 (ingreso de ordenes por pago desde sitios externos).

### Sesion 2026-12-02 a 2026-12-05 (sexta parte): ingreso de ordenes por pago, reclamo, listado en servidor, clave del proyecto y Ajustes por microapps

- b21 y f22: `POST /api/v1/integrations/orders` con clave de servidor `sk_live_` (hash, Bearer, rechaza Origin, rate limit, `allowed_ips`, revocable, hasta 5 activas), idempotencia por `Idempotency-Key`, dos ids (`id` y `payment_id`), correo obligatorio, aislamiento estricto por proyecto, migracion 012, docs publicas `/guide` y `/guide-ai` rediseñadas, panel de Integraciones y aviso de ordenes nuevas.
- b22 y f23: reclamo de compra por comprobante (`POST /orders/claim`, referencia + payment_id + correo de la cuenta, todo fallo 404 identico, 5 fallos por hora por usuario y 20 por IP, intento registrado antes de evaluar), listado con filtros, busqueda sin acentos, orden, paginacion, `total`, `counts` y `types` en el servidor (migracion 013), CORS expone `Retry-After`, el query string ya no se loguea (sin access log de gunicorn; nota para Nginx). Frontend: dialogo "Vincular una compra" y lista de ordenes dirigida por el servidor.
- b23 y f24: el slug lo genera siempre el servidor (nombre + 6 hex), rotacion de la clave con limite de 5 por hora y evento de seguridad, `enforce_domain` por proyecto (migracion 014, solo admin), tabla del modelo de seguridad en README y guias. Ajustes en microapps por rol (admin: Clave, Estilo, Marca, Conectar, Mi cuenta; client y agent: Estilo, Avisos, Perfil), clave siempre visible (bug: el hook leia `res.project`), reconexion del socket tras rotar, sonido de mensajes `suportum:sound`.
- Reviewers: completos de b22/b23 (APPROVED) y f23/f24 (REJECTED por etiquetas cortadas y area tactil, corregido) y una pasada light de las correcciones.
- Hallazgo pendiente: la validacion de dominio solo se aplica en `/projects/verify`; login, registro y sockets resuelven el proyecto por `api_key`. Decision del usuario pendiente (A: dejarlo, B: exigirlo con `enforce_domain=1`).
- Analisis de BlazingBoost (dashboard de booster) y specs de las siguientes features: b24/f25 Notas, b25/f26 ejecucion de la orden (tiempo estimado, estado de pago, detalles adicionales), b26/f27 Wallet y pago de ordenes (`settled`). Puntuacion queda pendiente.
- Pendiente del usuario: reiniciar el backend (migraciones 012 a 014), correr `seed_orders.py`, `pnpm smoke:consumer`, ajustar `log_format` de Nginx, restringir el origen a Cloudflare para `allowed_ips`.

### Sesion 2026-12-05 (septima parte): Notas, ejecucion de la orden, Wallet y dominio en todo

- b24/f25 App Notas: notas personales privadas (migracion 015), microcards, reorden por arrastre (Pointer Events propios, tactil con pulsacion larga y teclado), reorden optimista con cola de un solo envio.
- b25/f26 ejecucion de la orden (migracion 016): `estimated_at` (agent y admin editan, client solo ve), `payment_state` solo staff (cambia solo el admin, nunca llega al client), `extra_details` editables por client, agent y admin incluso en ordenes `api`; filtros y orden nuevos; seed ampliado.
- b26/f27 Wallet (migracion 017): libro de movimientos inmutable en enteros (activos y pasivos, contra-movimientos), `POST /orders/{id}/payment` solo admin y atomico (conexion propia BEGIN IMMEDIATE), estado `settled` (Completada y pagada), wallet por rol con tarjetas, filtros y `wallet:updated` por socket, envio de dinero del admin, boton Recargar deshabilitado con glitch para el cliente.
- Revision completa: backend rechazo por doble pago (paid, held, paid): ahora "ya pagada" sale del libro, `held` se rechaza con un `paid` vigente, repago permitido tras anular, PATCH atomico, CancelledError. Frontend rechazo por prefijo del panel de pago, rotulo del wallet del admin y Notas sin `claimListOwner`, mas bajos; todo corregido.
- T5 (opcion B del usuario): con `enforce_domain=1` login, registro, handshake de sockets y `/projects/verify` exigen el dominio con un helper unico; sin Origin se rechaza; con 0 solo cuenta la api_key.
- Decisiones del usuario: estado de pago solo admin; repagar tras anular; puntuacion de clientes y gestores queda pendiente.
- Verificacion: backend 3663 tests, frontend 926 tests, typecheck, build y audit-css limpios, sin em dash. Sin reviewer light por limite de cuota del usuario.
- Pendiente: puntuacion (3.7), ajustar `log_format` de Nginx y restringir el origen a Cloudflare en el VPS, `pnpm smoke:consumer`.

### Sesion 2026-12-05 (octava parte): mantenimiento, multi moneda, color de notas

- b27/f28 modo mantenimiento (migracion 018): Danger zone solo admin con mensaje opcional y confirmacion por nombre del proyecto; client y agent se vencen de verdad (`sessions_valid_after`), admin entra siempre; en el cliente es una ventana holograma cyberpunk con boton Ok superpuesta al login, que reaparece al intentar entrar como no admin o al ser expulsado.
- b28/f29 moneda: lista cerrada de 11 monedas sin conversion, moneda por defecto editable por el admin, saldo y totales por moneda en Wallet, orden con su propia moneda, 422 `CURRENCY_NOT_SUPPORTED`; calendarios del filtro de Wallet corregidos con `color-scheme` y tokens.
- b29/f30 color de notas (migracion 019): hex `#rrggbb` validado, circulo cromatico con luminosidad y colores rapidos, contraste AA automatico.
- "Enviar dinero" del admin pasa a "Ajustar saldo" (Añadir saldo y Quitar saldo).
- Verificacion: backend 3776 tests, frontend 978 tests, typecheck, build y audit-css limpios, sin em dash. Sin reviewers por indicacion del usuario.

### Sesion 2026-12-05 (novena parte): boton del chat

- Boton flotante con mas linea grafica: degradado teñido con el acento, borde neon, anillo exterior de arcos cortados, halo de glow, beacon fino y entrada animada; icono en color de acento y marcas con token de superficie (ya no negro ni blanco fijo). Hover solo con `@media (hover: hover)` y `prefers-reduced-motion` respetado.

### Sesion 2026-12-05 (decima parte): operaciones del Wallet y confirmacion de logout

- b30/f31 (migracion 020): el admin ahora tiene Recargar (propia, sin validar, evento de seguridad), Enviar (exige saldo propio en esa moneda, dos movimientos enlazados con `transfer_id` y contraparte) y Retirar (exige saldo de la cuenta, se lo devuelve al admin). El boton pasa a "Gestionar saldo". Las tarjetas muestran la operacion y la contraparte.
- Tarjeta de saldo del Wallet mas baja (unos 98 px a unos 60 px, sin etiqueta visible "SALDO").
- Modal cyberpunk de confirmacion al cerrar sesion (launcher y vista de agente bloqueado); los cierres automaticos no lo piden.
- Verificacion: backend 3787 tests, frontend 985 tests, typecheck, build y audit-css limpios, sin em dash.
- Pendiente: puntuacion 3.7 (el usuario la esta pensando), filtro por operacion en el Wallet (opcional).

### Sesion 2026-12-05 (undecima parte): velo de modales, CORS y filtros de notas

- Velo translucido `--color-scrim` en los modales (dialogo de confirmacion, mantenimiento, aviso de sesion).
- Fix CORS: `Idempotency-Key` permitido en el preflight (ajuste de saldo y pago de ordenes fallaban en navegador).
- f32 filtros y paginacion de Notas: barra compartida con busqueda, color y orden (manual, recientes, antiguas, A-Z), paginacion 20/40/60, contador, arrastre solo con orden manual y sin filtros, reorden por pagina.
- Verificacion: frontend 1003 tests, typecheck, build y audit-css limpios.

### Sesion 2026-12-06: filtro de color de Notas por familias

- f33: el filtro de color pasa de hex exacto a 14 familias por rangos de tono OKLCH (rojo a rosa, marron, blanco, gris, negro) con contador y solo las presentes; la familia se calcula en el cliente, sin cambios de backend. Tabla de 29 colores de referencia como pruebas.
- Verificacion: frontend 1007 tests, typecheck, build y audit-css limpios.

- Barra unica de Notas: una sola fila con filtros, buscar, contador (cupo 12/200 o filtradas 3 de 12) y Nueva nota (solo icono en ancho estrecho), unos 65 px menos de alto; notas sin color usan el azul del chat.

- Editor de Notas: selector de color como circulo junto al titulo que abre un modal cyberpunk con el selector; comentario "Solo tu ves tus notas." tenue y en cursiva.

### Sesion 2026-12-06 (segunda parte): nombres de rol personalizados

- b31/f34: el admin puede cambiar los nombres de Cliente, Agente y Admin (singular, plural automatico) desde la microapp "Roles" en Ajustes, con restablecer; guardado en `projects.settings.role_names` (GET/PUT/DELETE `/projects/role-names`, evento `roles:updated`); los nombres se aplican en toda la interfaz con un helper central y marcadores en i18n.
- El Home muestra el rol con el color de cada rol (Cliente, Agente, Admin).
- Verificacion: backend 3841 tests, frontend 1045 tests, typecheck, build y audit-css limpios.
