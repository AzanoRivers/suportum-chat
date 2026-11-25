# 01: Auth Widget Frontend

## 1. Objetivo
Flujo de autenticación completo dentro del widget: login, setup wizard para primer uso,
verificación de sesión con el backend, recuperación de sesión al recargar (via cookie refresh),
y el shell del widget con routing por rol.

## 2. Componentes a Implementar

### Atoms (nuevos/extender de F00)
- `Spinner` con prop `label` para accesibilidad

### Molecules
- `FormField`: `label` + `Input` + mensaje de error
- `StepIndicator`: puntos de progreso para el wizard (paso 1/3, 2/3, 3/3)
- `ForbiddenPlaceholder`: ícono `ShieldOff` + texto de acceso denegado
- `ErrorPlaceholder`: ícono `AlertCircle` + texto de error con código

### Organisms
- `LoginView`: formulario email/password + botón submit + link "primer uso"
- `SetupWizard`: 3 pasos: nombre del proyecto → cuenta admin → confirmación
- `LoadingScreen`: full screen con Spinner mientras se verifica sesión

### Templates
- `FloatingWidget`: shell principal: botón flotante + panel expansible
- `WidgetShell`: routing por rol: LoginView / Spinner / ClientView / AgentView / AdminView
- `ChatButton`: botón flotante con `MessageCircle` de Lucide

## 3. Stores Zustand

### `store/authStore.ts` (ya creado en F00 skeleton)
```ts
interface AuthState {
  token: string | null
  role: 'client' | 'agent' | 'admin' | null
  userId: string | null
  projectId: string | null
  isVerified: boolean
  setSession: (token, role, userId, projectId) => void
  clearSession: () => void
  setVerified: () => void
}
```

### `store/widgetStore.ts` (nuevo)
```ts
interface WidgetState {
  isOpen: boolean
  isExpanded: boolean
  open: () => void
  close: () => void
  expand: () => void
  collapse: () => void
}
```

## 4. Hooks

### `hooks/useAuth.ts`
```ts
export function useAuth(apiUrl: string, apiKey: string) {
  // 1. Al montar: llamar /auth/refresh con cookie para recuperar sesión
  // 2. Si token en store: llamar /auth/me para verificar
  // 3. Retornar { user, isLoading, login, logout }
}
```

### `hooks/useAutoRefreshOnMount.ts`
Intenta `POST /api/v1/auth/refresh` con cookie al montar. Si OK → `setSession + setVerified`. Si falla → sin sesión (mostrar login).

### `hooks/useSessionVerifier.ts`
Cuando `token` cambia: llama `/auth/me` → si OK → `setVerified()`; si falla → `clearSession()`.

## 5. UI/UX: Login

### Maquetación Login (mobile)
```
┌─────────────────────────┐
│ Soporte              [×] │
├─────────────────────────┤
│                          │
│   ◉ Suportum             │  ← logo/brand del widget
│                          │
│   Email                  │
│   [___________________]  │
│                          │
│   Contraseña             │
│   [___________________]  │
│                          │
│   [    Iniciar sesión   ] │  ← primary button full width
│                          │
│   Primera vez? Configura  │  ← link al setup wizard
│                          │
└─────────────────────────┘
```

### Colores (Dragon UI)
- Fondo: `bg-bg-surface`
- Input border normal: `border-border-default`
- Input border focus: `border-accent`
- Input border error: `border-status-cancelled`
- Botón primary: `bg-accent text-bg-base` hover `bg-accent-hover`

### Estado de error
- Under cada input en `text-status-cancelled text-sm`
- Error general (credenciales incorrectas): banner en `bg-status-cancelled/10 border-status-cancelled`

## 6. UI/UX: Setup Wizard

### Paso 1: Nombre del proyecto
```
┌─────────────────────────┐
│ Configurar Soporte   1/3 │
├─────────────────────────┤
│                          │
│   Nombre del proyecto    │
│   [___________________]  │
│                          │
│   Slug (URL)             │
│   [___________________]  │
│   ✓ Disponible           │  ← verificación async al escribir
│                          │
│            [   Siguiente →] │
└─────────────────────────┘
```

### Paso 2: Cuenta de admin
```
Email admin + username + password
```

### Paso 3: Confirmación
```
¡Listo! Tu api_key es:
sproj_xxxxxxxxxxxxxxxxxx

Copia esta clave y úsala como:
<SuportumChat apiKey="sproj_xxx..." />

[  Abrir panel de admin  ]
```

## 7. `FloatingWidget.tsx`: Shell Principal

```tsx
export function SuportumChat({ apiUrl, apiKey, ...props }: SuportumChatProps) {
  const { isOpen, open, close } = useWidgetStore()
  const { token, isVerified, role } = useAuthStore()
  useAutoRefreshOnMount()
  useSessionVerifier()

  if (!isOpen) return <ChatButton onClick={open} label={props.buttonLabel ?? 'Soporte'} />

  return (
    <div className="fixed inset-0 lg:fixed lg:bottom-6 lg:right-6 lg:inset-auto lg:w-96">
      <WidgetShell apiUrl={apiUrl} apiKey={apiKey} onClose={close} />
    </div>
  )
}
```

## 8. `WidgetShell.tsx`: Routing por Rol

```tsx
export function WidgetShell({ apiUrl, apiKey, onClose }) {
  const { token, role, isVerified } = useAuthStore()

  if (!apiKey) return <SetupWizard apiUrl={apiUrl} />
  if (!token)  return <LoginView apiUrl={apiUrl} apiKey={apiKey} />
  if (!isVerified) return <Spinner label="Verificando sesión…" />

  return (
    <>
      {role === 'client' && <ClientView apiUrl={apiUrl} apiKey={apiKey} />}
      {role === 'agent'  && <AgentView  apiUrl={apiUrl} apiKey={apiKey} />}
      {role === 'admin'  && <AdminView  apiUrl={apiUrl} apiKey={apiKey} />}
    </>
  )
}
```

## 9. iOS Safari: Reglas

```tsx
// Widget container: usar dvh con fallback
<div
  className="fixed inset-0 lg:..."
  style={{ height: '100vh' }}
  // clase CSS que sobreescribe con dvh:
>
```

```css
/* En globals.css o componente */
.widget-full {
  height: 100vh;
  height: 100dvh;
}
```

```tsx
// Inputs: SIEMPRE text-base (16px)
<Input className="text-base" ... />  // ← nunca text-sm en inputs
```

## 10. Desarrollo: Pasos

1. Implementar `store/widgetStore.ts`
2. Implementar `hooks/useAutoRefreshOnMount.ts`
3. Implementar `hooks/useSessionVerifier.ts`
4. Implementar `atoms/` que falten para login (ya están los base de F00)
5. Implementar `molecules/FormField`, `StepIndicator`, `ForbiddenPlaceholder`, `ErrorPlaceholder`
6. Implementar `organisms/LoginView`
7. Implementar `organisms/SetupWizard` (3 pasos)
8. Implementar `templates/ChatButton`
9. Implementar `templates/WidgetShell`
10. Implementar `templates/FloatingWidget`
11. Exportar todo desde `index.ts`
12. Probar en demo: login → sesión activa → `isVerified=true` → rol correcto visible

## 11. Auditoría

### 11.1 Checklist de Seguridad
- [ ] Access token solo en Zustand (sin `localStorage.setItem('token', ...)`)
- [ ] `isVerified=false` hasta `/auth/me` exitoso: UI protegida nunca flashea antes
- [ ] `clearSession()` en 401/403 → LoginView se muestra
- [ ] Setup Wizard no expone api_key en URL

### 11.2 Checklist iOS Safari
- [ ] Inputs del login: `text-base` (16px)
- [ ] Botones: `min-h-11` (44px touch target)
- [ ] Widget container: `100dvh` con fallback `100vh`
- [ ] Sin `overflow-x: clip` en ningún componente de este feature

### 11.3 Checklist de Funcionalidad
- [ ] Login con credenciales incorrectas → error visible bajo el form
- [ ] Login exitoso → `isVerified=true` → rol correcto → vista correcta
- [ ] Recargar página → `useAutoRefreshOnMount` recupera sesión sin re-login
- [ ] Cookie refresh expirada → LoginView sin error
- [ ] Setup Wizard step 1: slug verifica disponibilidad async
- [ ] Setup Wizard step 3: muestra api_key copiable

## 12. Criterios de Aprobación (Done)
- [ ] Login funciona, setea token en Zustand, verifica con /auth/me
- [ ] Recarga de página recupera sesión via cookie
- [ ] Wizard crea proyecto y muestra api_key
- [ ] Routing por rol correcto (client/agent/admin ve su vista)
- [ ] Inputs son text-base (verificar con DevTools → 16px)
- [ ] Reviewer confirma APPROVED

## 13. Extension: sesion del socket gobernada por el servidor

El backend decide cuando vence el token de un socket abierto (ver `backend/features/07-feature-audit-security.md`, seccion 8). El frontend no calcula expiraciones.

- `hooks/useSocketAuth.ts` (montado en `FloatingWidget`): ante `AUTH_TOKEN_EXPIRED` por el evento `error` del socket renueva por REST con `tryRefreshToken` (el mismo mecanismo de `lib/api.ts`, que actualiza el token del store), emite `auth:refresh` con el token nuevo y espera el ack.
- Si la renovacion REST falla, o el servidor rechaza el token, o desconecta el socket (`io server disconnect`), se usa el logout existente (`clearSession`, y el efecto de `FloatingWidget` resetea los stores y llama `clearListOwner`), lo que lleva a la pantalla de login.
- Sin ack (timeout) no se hace nada: si el token no llego, el servidor desconecta y se cierra sesion.
- Reintento del evento rechazado: el servidor solo informa el nombre del evento, no su contenido, por eso solo se reintentan los eventos sin datos propios (`ban:state`). `message:send`, `room:join` y el resto NO se reintentan (el usuario reenvia el mensaje, la sala se vuelve a unir al reabrirla).
- Logica pura en `lib/socketAuth.ts` con pruebas en `tests/socketAuth.test.mts`.

## 14. Extension: vigilancia de sesion y transicion de expiracion

El cliente no calcula expiraciones: pregunta al servidor (`GET /auth/session`) y reacciona.

- `hooks/useSessionWatch.ts` (montado en `FloatingWidget`): chequea al abrir, maximizar o restaurar de minimizado, al volver la pestana a visible (`visibilitychange`), al recibir `session:expired` y ante una desconexion por auth. Una sola llamada en vuelo (`createFetchGate`) y separacion minima entre chequeos (`lib/sessionWatch.ts`, logica pura).
- Respuesta renovada: se actualiza el token del store (y el socket recibe `auth:refresh`). 401: arranca el aviso de expiracion.
- `lib/sessionExpiry.ts`: maquina de estados pura del aviso (`idle -> overlay -> leaving -> idle`) reutilizando la tecnica de `lib/exitPhase.ts`. Al vencer se muestra el overlay "Tu sesion expiro" con entrada glitch y queda abierto, sin temporizador, hasta que el usuario pulsa el boton Ok (atomo `Button`, i18n `session.ok`; Enter y Escape tambien cierran). Ok lanza la salida glitch (respeta `prefers-reduced-motion`), cierra la sesion y deja ver el login. Mientras esta abierto, los paneles de debajo van `inert` + `aria-hidden` y el foco va al Ok (`role="alertdialog"`). Un segundo evento de expiracion con el aviso abierto no lo duplica ni lo reinicia. Si el widget esta minimizado o cerrado, el aviso queda pendiente y se ve al abrirlo. Se elimino el banner persistente del login (redundante con el Ok).
- Textos en i18n es/en. Los inputs del login montan vacios tras cerrar sesion.
- Pruebas: `tests/sessionWatch.test.mts`, `tests/sessionExpiry.test.mts`.

## 15. Extension: captcha de suma en el registro

Contrato del servidor: `backend/features/07-feature-audit-security.md`, seccion 10. Esto no es una feature nueva.

### Diseno
- `molecules/Captcha.tsx`: marco con un `<canvas>` (el texto del desafio nunca viaja ni existe en el DOM), boton "Nuevo desafio" (`RefreshCw`, 44 px) y campo de respuesta (`inputMode="numeric"`, `pattern="[0-9]*"`, `maxLength=3`, `autoComplete="off"`, 16 px, solo digitos). Va dentro del formulario de `RegisterView`, antes del boton de crear cuenta. Canvas con `role="img"` y un `aria-label` generico.
- Dibujo: `lib/captchaDraw.ts` (puro, sin DOM): trazos con `lineCap/lineJoin round`, 2.2 px logicos, ruido mas tenue, scanlines una sola vez. El buffer es `220*dpr` (dpr acotado a 1..3), tamano CSS responsive (relacion 11:4, maximo 220 px de ancho). Los colores salen de `--color-accent` via `getComputedStyle` una vez por desafio y por cambio de tema (`MutationObserver` sobre la clase `theme-*`), nunca por cuadro.
- Glitch: `lib/captchaGlitch.ts` calcula bandas, separacion rojo/cian y parpadeo (generador con semilla, frame reutilizable). `hooks/useCaptchaCanvas.ts` compone buffers fuera de pantalla (limpio y copias rojo y cian, pintados una vez) con `drawImage` y `lighter`. Un unico bucle `requestAnimationFrame` a ~30 fps durante 320 ms que se detiene al terminar, se cancela al desmontar o al llegar otro desafio y se corta si la pestana se oculta. Con `prefers-reduced-motion` el cambio es instantaneo. Respuesta incorrecta: shake CSS del contenedor (solo `transform`), glitch al llegar el desafio nuevo, campo limpio y con foco.
- Maquina: `lib/captchaMachine.ts` (reducer puro: `idle`, `loading`, `ready`, `submitting`, `blocked`, `unavailable`, `error`; descarte de respuestas viejas con `seq`) y `hooks/useCaptcha.ts`. El desafio se pide solo cuando la vista de registro esta visible (prop `active` de `RegisterView`, que vive siempre montada) y se libera al salir. Un unico temporizador sirve para vencimiento (`expires_in`), reintentos de red (maximo 2, a 1 s y 3 s, luego boton) y fin del bloqueo; si la pestana esta oculta la peticion espera a que vuelva a verse. No se renueva mientras hay un envio en curso. La respuesta vive solo en el estado de la vista y se limpia al regenerar y al salir.
- Cliente: `lib/captchaApi.ts` (`fetchCaptcha`, `submitRegister`, clasificacion pura). No usa `apiClient` (un 401 no debe cerrar sesion) y no escribe nada a consola.

### Contrato y errores amables
- `GET /auth/captcha`: 200 desafio, 404 captcha desactivado (el formulario no lo muestra y el registro se envia sin sus campos; si luego llega `CAPTCHA_INVALID` se activa con el desafio recibido), 429 bloqueo.
- `POST /auth/register` envia `captcha_id` y `captcha_answer`.
- Mensajes (`captcha.errors.*`, es/en), sin cifras, sin codigos, sin decir IP, limite, pausa ni sugerir un tope global:
  - `CAPTCHA_INVALID`: "Esa respuesta no es correcta. Prueba con este nuevo desafio." (usa el desafio recibido, sin otra peticion).
  - `RATE_LIMITED` (cualquier 429, de register o captcha): un solo mensaje, "No pudimos crear tu cuenta en este momento. Intentalo de nuevo en unos minutos." Boton deshabilitado durante el bloqueo segun `Retry-After` (acotado a 30..300 s, 60 s si falta o es invalido) usado solo internamente: no se muestra cuenta regresiva. Al terminar se rehabilita en silencio y se pide un desafio nuevo.
  - 5xx, red, timeout y cualquier codigo desconocido: "Algo salio mal de nuestro lado. Revisa tu conexion e intentalo otra vez." Sin bloqueo del boton.
  - `DATA_IN_USE` (409; los codigos viejos `EMAIL_TAKEN` y `USERNAME_TAKEN`, si llegaran, se tratan igual): "Debes registrarte con datos diferentes." / "Please sign up with different details." Nunca dice cual dato choco ni si existe la cuenta. `VALIDATION_ERROR`: texto de siempre. Tras ellos (y tras 5xx) se pide un desafio nuevo y solo se limpia el campo del captcha.
  - Login: cualquier fallo de credenciales (`AUTH_INVALID_CREDENTIALS`, y por defensa `USER_NOT_FOUND`, `USER_INACTIVE`) muestra UN solo texto, "Datos inválidos" / "Invalid details" (`lib/authErrors.ts`). Ningun texto de login, registro o sesion revela si una cuenta existe, esta inactiva o fallo la contrasena (`tests/authErrors.test.mts`).
  - Respuesta vacia o de mas de 3 digitos: "Escribe el resultado de la suma", sin enviar.
- Nunca se muestra `error.code` ni `message` del servidor, ni van a `title` o a `aria-live` extra: solo el `FeedbackBanner`.

### Accesibilidad: limitacion conocida
El captcha es visual y no tiene alternativa de audio ni de texto: es una barrera para personas ciegas o con baja vision (el `aria-label` solo describe la tarea, no el contenido, por diseno). Decision futura pendiente: alternativa accesible (por ejemplo audio, o un desafio no visual) o una verificacion distinta. Es un freno contra bots simples, no una defensa contra un bot dedicado (ver la limitacion del backend, seccion 10.3).

### Pruebas
`tests/captcha.test.mts`: dibujo (escala, limites), glitch (determinismo, convergencia, reduced-motion), mapeo de errores (sin pistas), clamp de `Retry-After`, maquina de estados (transiciones, respuestas viejas, desafio renovado, 404).
