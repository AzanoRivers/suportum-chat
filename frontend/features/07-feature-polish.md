# 07: Polish, Mobile UX y Auditoría Frontend

## 1. Objetivo
Revisión exhaustiva de calidad: mobile UX en iOS Safari, accesibilidad, performance,
errores de red, estados vacíos, animaciones, y auditoría final antes de publicar el paquete npm.

## 2. iOS Safari: Auditoría Completa

### Checklist de Propiedades CSS

```bash
# Buscar overflow-x: clip (prohibido en iOS Safari < 16)
Select-String -Path "frontend\packages\suportum-chat\src\**\*.{tsx,css}" -Pattern "overflow-x:\s*clip" -Recurse

# Buscar backdrop-filter sin webkit prefix
Select-String -Path "frontend\packages\suportum-chat\src\**\*.{tsx,css}" -Pattern "backdropFilter|backdrop-filter" -Recurse
# Verificar que cada uso tiene el prefijo webkit primero

# Buscar 100vh sin fallback (debe tener 100dvh también)
Select-String -Path "frontend\packages\suportum-chat\src\**\*.{tsx,css}" -Pattern "100vh" -Recurse
# Verificar que junto a cada 100vh hay un 100dvh

# Buscar text-sm en inputs (prohibido: mínimo text-base)
Select-String -Path "frontend\packages\suportum-chat\src\**\*.tsx" -Pattern "<input.*text-sm|<textarea.*text-sm" -Recurse
```

### Touch Targets
- [ ] Todo botón interactivo: `min-h-11 min-w-11` (44px: Apple HIG)
- [ ] Links en listas: `min-h-14` para touch cómodo
- [ ] Botón flotante: al menos `w-14 h-14` (56px)

### Keyboard Virtual (iOS)
Al enfocar un input, el teclado virtual reduce el viewport visible.
- [ ] Widget detecta que el input está en foco → scroll automático para que sea visible
- [ ] El panel de chat no queda oculto detrás del teclado

```tsx
// Hook para manejar el teclado virtual
function useVirtualKeyboard() {
  useEffect(() => {
    const onResize = () => {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        document.activeElement.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }
    window.visualViewport?.addEventListener('resize', onResize)
    return () => window.visualViewport?.removeEventListener('resize', onResize)
  }, [])
}
```

### Scroll Inercial
- [ ] Todos los contenedores con scroll: `-webkit-overflow-scrolling: touch`
- [ ] Message list, ticket list, order columns: verificar cada uno

## 3. Accesibilidad: Checklist

### ARIA y Semántica
- [ ] `<button>` para acciones, `<a>` para navegación: nunca `<div onClick>`
- [ ] Botones sin texto visible tienen `aria-label` (ej: botón × de cerrar)
- [ ] Botón flotante: `aria-label="Abrir chat de soporte"`
- [ ] Status badges: `aria-label="Estado: activo"` (no solo color)
- [ ] Loading state: `aria-busy="true"` en el contenedor que carga
- [ ] Error state: `role="alert"` en mensajes de error

### Foco y Teclado
- [ ] Tab order lógico: login form → botones → chat input
- [ ] Modales/drawers: focus trap dentro del modal mientras está abierto
- [ ] `Escape` cierra modales
- [ ] Al cerrar un modal: foco vuelve al elemento que lo abrió

### Contraste de Color (Dragon UI dark)
- [ ] Texto primario `#e8e8f0` sobre fondo `#111118`: ratio 9:1 ✓
- [ ] Texto secundario `#8888a8` sobre fondo `#111118`: verificar con herramienta (WCAG AA requiere 4.5:1)
- [ ] Texto muted `#44445a` solo para información no crítica: no para texto interactivo

## 4. Estados Vacíos: Checklist

Cada lista necesita un estado vacío elegante (no pantalla en blanco):

| Lista | Estado vacío |
|---|---|
| Message list | "Sé el primero en escribir en este chat." |
| Ticket list | "No hay tickets en este momento." |
| Orders board column | "(columna vacía)": sin texto extra |
| Orders board (sin ninguna) | "No hay órdenes activas." |
| Users list | "No hay usuarios registrados." |

```tsx
function EmptyState({ icon: Icon, message }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
      <Icon size={32} strokeWidth={1.5} className="text-text-muted" />
      <p className="text-sm text-text-muted">{message}</p>
    </div>
  )
}
```

## 5. Estados de Error de Red

Cada fetch debe manejar:
- **Loading**: `Spinner` mientras carga
- **Error de red** (sin conexión): mensaje "Sin conexión: intenta de nuevo" + botón retry
- **Error del servidor** (`INTERNAL_ERROR`): mensaje genérico + botón retry
- **Error de permisos** (`FORBIDDEN`): `ForbiddenPlaceholder`
- **No encontrado** (`NOT_FOUND`): estado vacío específico

```tsx
function useQuery<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const load = async () => {
    setIsLoading(true)
    setError(null)
    try {
      setData(await fetcher())
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'NETWORK_ERROR')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => { load() }, [])
  return { data, error, isLoading, retry: load }
}
```

## 6. Performance

### Bundle Size
- [ ] `tsup build` con `--minify`
- [ ] Verificar que `lucide-react` se importa por icono (tree-shaking): `import { X } from 'lucide-react'` ✓
- [ ] Sin imports barrel de todo Lucide: `import * as Icons from 'lucide-react'` ❌
- [ ] `socket.io-client` no se bundlea con el paquete: es `peerDependency`? No, va en `dependencies` pero instanciado solo cuando se conecta

### Renders Innecesarios
- [ ] `chatStore` usa selectors para evitar re-renders de todo el mensaje list
- [ ] `MessageBubble` es `React.memo`: no re-renderiza si las props no cambian
- [ ] `TypingIndicator` solo re-renderiza cuando `typingUsers` cambia

### Imágenes
- [ ] `ImageAttachment` usa `loading="lazy"` para imágenes del historial
- [ ] Dimensiones máximas en el CSS para evitar layout shift

## 7. Animaciones: Guidelines Dragon UI

Regla: animaciones mínimas, funcionales, no decorativas.

| Interacción | Animación | Duración |
|---|---|---|
| Abrir widget | fade-in + slide-up | 200ms ease |
| Cerrar widget | fade-out + slide-down | 120ms ease |
| Nuevo mensaje | fade-in | 120ms ease |
| TypingIndicator | bounce escalonado | loop |
| Expand panel | width + height transition | 200ms ease |
| Error banner | shake | 300ms ease |

```css
@keyframes widget-open {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
}
.widget-enter { animation: widget-open 200ms ease forwards; }
```

```tsx
// Reducir movimiento para accesibilidad
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const animation = prefersReducedMotion ? 'none' : 'widget-enter'
```

## 8. Swipe Down para Cerrar (Mobile)

En mobile, el widget full-screen permite cerrar con swipe down:

```tsx
function useSwipeDown(onClose: () => void) {
  const startY = useRef(0)

  return {
    onTouchStart: (e: React.TouchEvent) => { startY.current = e.touches[0].clientY },
    onTouchEnd: (e: React.TouchEvent) => {
      const deltaY = e.changedTouches[0].clientY - startY.current
      if (deltaY > 80) onClose()  // swipe down > 80px → cerrar
    },
  }
}
```

## 9. Estrategia de Releases y Actualizaciones

El paquete se publica en npm. El usuario final actualiza con un solo comando y recibe todos los cambios: estilos, lógica y componentes actualizados a la vez, sin tocar su código.

### 9.1 Contrato de Versiones (Semver)

| Tipo de cambio | Versión | Ejemplo |
|---|---|---|
| Bug fix, ajuste visual, nueva traducción, corrección iOS | `patch` (0.x.**Y**) | `0.2.1` |
| Nueva feature, nuevo prop opcional, nuevo idioma | `minor` (0.**X**.0) | `0.3.0` |
| Cambio en props requeridos, remoción de export, cambio de comportamiento | `major` (**X**.0.0) | `1.0.0` |

**Regla práctica:** si el usuario no cambia nada en su código y la app sigue funcionando, es `patch` o `minor`. Si necesita adaptar su integración, es `major`.

### 9.2 Flujo de Release (el equipo publica una actualización)

**Aclaración importante:** pnpm no es un registro. El registro es `registry.npmjs.org` (npm), el mismo que usa npm, yarn, o cualquier otro gestor. Se necesita cuenta en npmjs.com y hacer `npm login` una vez por máquina.

```powershell
# Desde frontend/packages/suportum-chat/

# Primera vez en la máquina: autenticarse en npm
npm login

# 1. Build limpio
pnpm --filter suportum-chat build

# 2. Verificar el contenido que se va a publicar (dry run)
pnpm --filter suportum-chat publish --dry-run

# 3. Bump de versión ANTES de publicar
#    npm rechaza el publish si la versión ya existe en el registro
npm version patch   # fix / ajuste visual:     0.2.0 -> 0.2.1
npm version minor   # nueva feature:           0.2.0 -> 0.3.0
npm version major   # cambio de API publica:   0.2.0 -> 1.0.0

# Alpha (desde el principio funciona igual que cualquier version):
# Editar manualmente "version": "0.1.0-alpha.1" en package.json

# 4. Publicar al registro npm
pnpm --filter suportum-chat publish --no-git-checks

# 5. Tag en git
git tag v0.2.1
git push origin v0.2.1
```

### 9.3 Comando de Actualización para el Usuario Final

Una vez publicada la nueva versión, el usuario solo necesita:

```bash
pnpm update suportum-chat     # gestor recomendado
npm update suportum-chat      # también válido
yarn upgrade suportum-chat    # también válido
```

Sin más pasos. El CSS viene embebido en el bundle (`injectStyle: true`), por lo que no hay archivos separados que re-importar ni configuración que tocar. La actualización es atómica: JS + estilos + lógica en un solo comando.

Después del update, sin reiniciar nada ni tocar configuración, el widget ya corre la nueva versión. El CSS actualizado viene embebido en el bundle gracias a `injectStyle: true` en tsup: no hay archivos CSS separados que re-importar.

### 9.4 API Pública Estable (superficie de breaking change)

Lo siguiente es la API pública del paquete. Cualquier cambio aquí es un `major`:

```ts
// Props del componente raíz: contrato estable
interface SupportWidgetProps {
  apiUrl: string          // requerido
  apiKey: string          // requerido
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'
  theme?: 'dark-dragon' | 'light-clean'
  locale?: 'en' | 'es'
}

// Export nombrado estable
export { SupportWidget } from './templates/SupportWidget'
```

Regla de implementación: nunca remover ni renombrar una prop sin subir major. Agregar props opcionales con default es siempre `minor`.

### 9.5 CHANGELOG

Mantener `frontend/packages/suportum-chat/CHANGELOG.md` con formato simple:

```markdown
## [0.2.1]: 2026-06-15
- Fix: botón de cierre no respondía en iOS 15

## [0.2.0]: 2026-06-10
- Add: soporte de idioma español
- Add: prop `locale`
```

Nunca incluir detalles de implementación interna ni referencias a tickets. Solo lo que impacta al usuario.

### 9.6 Checklist Pre-Publicación

```powershell
# Build limpio
pnpm --filter suportum-chat build

# Verificar archivos del paquete (solo dist/ y README.md)
pnpm --filter suportum-chat publish --dry-run

# Verificar que injectStyle funciona: abrir demo sin ningún import CSS externo
pnpm --filter demo dev
# Abrir localhost:5173: el widget debe verse con estilos correctos
```

- [ ] `"name": "suportum-chat"` (una sola 'p')
- [ ] `"version"` bumpeado correctamente según semver
- [ ] `"main"`, `"module"`, `"types"` apuntan a `dist/`
- [ ] `"peerDependencies"`: `react >= 18`, `react-dom >= 18`
- [ ] `"files"`: solo `["dist", "README.md"]`
- [ ] `dist/` tiene el CSS embebido en el JS (no hay `.css` suelto)
- [ ] `CHANGELOG.md` actualizado con los cambios de esta versión
- [ ] Sin `node_modules`, `src/`, `features/` en el paquete publicado
- [ ] `README` tiene el ejemplo de uso mínimo actualizado

## 10. Auditoría Final del Paquete npm

### Antes de `pnpm publish`
```powershell
# Build limpio
pnpm --filter suportum-chat build

# Verificar contenido del paquete
ls frontend\packages\suportum-chat\dist\

# Verificar exports en package.json
# main, module, types deben apuntar a dist/
```

### Checklist de package.json
- [ ] `"name": "suportum-chat"` (una sola 'p')
- [ ] `"version"` semver correcto
- [ ] `"main"`, `"module"`, `"types"` apuntan a `dist/`
- [ ] `"peerDependencies"`: `react >= 18`
- [ ] Sin `node_modules` ni `src/` en el paquete publicado (campo `"files"` en package.json)
- [ ] `README` con ejemplo de uso mínimo

## 10. Desarrollo: Pasos

1. Ejecutar grep de auditoría iOS (sección 2)
2. Corregir cada finding
3. Implementar `EmptyState` y aplicar en todas las listas
4. Implementar estados de error de red en todos los hooks de fetch
5. Implementar `useVirtualKeyboard` e integrar en `ChatPanel` y `LoginView`
6. Implementar swipe-down en mobile
7. Añadir `aria-label` donde falten
8. Verificar contraste de colores con herramienta (ej: axe DevTools)
9. `pnpm --filter suportum-chat build`: verificar `dist/` correctamente generado
10. Test en iPhone físico o simulador iOS

## 11. Test en Dispositivos

### Test Mínimo Obligatorio
- [ ] iPhone 14 (iOS 16): Safari: login, enviar mensaje, ver notificación de typing
- [ ] iPhone 13 (iOS 15): Safari: verificar dvh funciona
- [ ] Android Chrome: login, chat, upload imagen
- [ ] Desktop Chrome/Firefox: todas las funcionalidades

### Fallback para iOS < 15.4 (sin dvh)
```css
.widget-full {
  height: 100vh;          /* fallback universal */
  height: 100dvh;         /* iOS 15.4+: sobreescribe si está disponible */
}
```

### 11.1 Nota: entrada glitch del home (AppLauncher)
Tras login o registro, los iconos del home aparecen en cascada con un glitch VHS (franjas con clip-path,
separacion rojo y cian por pseudo-elementos, salto lateral alterno via `--glitch-dir`). Solo transform,
opacity, clip-path y brightness; un unico juego de keyframes; `will-change` solo mientras anima. Tiempos
puros y tope de ~900 ms en `src/lib/launcherEntrance.ts` (con tests); estilos en
`src/styles/organisms/launcher-entrance.css`. Solo se activa si `requestAuthAnimation()` fue llamado
(login, registro); un remonte o volver al home no la repite. Re-expandir la ventana o restaurar sesion
usa la aparicion suave anterior. `prefers-reduced-motion`: fade corto sin movimiento.

### 11.2 Nota: piso synthwave del home (AppLauncher)
Cuadricula rosa (#FF5A7A) en perspectiva bajo el contenido del home, sobre el degradado `.widget-bg`.
Solo CSS: div decorativo `aria-hidden` `.app-launcher-grid` con `::before` como plano (`rotateX` + gradientes
de 1px), opacidad 0.2, mascara radial (con prefijo `-webkit-`) que lo desvanece hacia horizonte y bordes.
`pointer-events: none`, z-index 0; el resto de hijos del launcher va en `z-index: 1`. Loop de 3.2 s solo con
`transform` (translateY de un tile), sin JS; `prefers-reduced-motion` lo deja estatico. No se pausa al
minimizar porque el launcher se desmonta. Estilos en `src/styles/organisms/app-launcher.css`.

### 11.3 Nota: chevron de opciones de mensaje
Un unico camino de render (ChatPanel > MessageList > MessageBubble) sirve a General y Tickets. Permisos en la
funcion pura `src/lib/messageActions.ts` (`getMessageActions(role)`, `canDeleteMessage(role)`; hoy solo
`delete` para admin, rol nulo o desconocido sin acciones, con tests). MessageList deriva `onDelete` de ahi;
sin acciones la burbuja no dibuja boton ni wrap. El backend sigue siendo la autoridad (FORBIDDEN).
El chevron esta oculto (opacity 0, `pointer-events: none`, espacio reservado) y aparece con hover real
(`@media (hover: hover) and (pointer: fine)`), `:focus-visible` / `:focus-within`, menu abierto o mensaje
seleccionado. En tactil, tocar la burbuja la selecciona (un solo id en MessageList, `selected` por burbuja
para no romper el `memo`); tocar de nuevo o fuera la deselecciona; no se interfiere si hay texto
seleccionado. El dropdown cierra con clic fuera y Escape; boton con `aria-haspopup="menu"` y
`aria-expanded`, dropdown `role="menu"` e item `role="menuitem"`. `prefers-reduced-motion` sin transicion.

### 11.4 Nota: app Usuarios como Tickets (filtros plegables, grilla de tarjetas, menu de opciones)
Sustituye a `UserRow` y `UserActions` de `05-feature-users.md` (eliminados; la fila con botones siempre
visibles ya no existe). Filtros: `organisms/UserFilters.tsx` copia el patron de `TicketFilters` (barra con boton
Filtros, badge de filtros aplicados, chevron y conteo "n de total", panel `Collapse` con rol, estado y
bloqueados con su contador). El boton de invitar va en la misma barra, a la derecha; ya no hay header ni
titulo (Tickets tampoco lo tiene). Estado de vista en `store/userViewStore.ts` (reset en `clearListOwner` de
`store/sessionReset.ts`, al cerrar sesion) y logica pura en `lib/userView.ts` (`filterUsers`, `countBanned`,
`appliedUserFilterCount`, `userVisualState`). La barra, el panel y los estados vacios reusan las clases
`tickets-*`; lo propio (grilla, tarjeta, pildora, menu) esta en `styles/organisms/users.css`.
Grilla: `repeat(auto-fill, minmax(min(100%, 160px), 1fr))`: 2 columnas en el widget pequeno (397px utiles),
2 en un telefono de 375px, 4 expandido. `molecules/UserCard.tsx` (memo): pildora de estado en la cabecera
(Activo verde con punto, Inactivo gris con contenido atenuado, Bloqueado rojo con icono Ban y borde rojo),
avatar, nombre, RoleBadge, email truncado, punto de no leido, datos del bloqueo (hasta cuando, quien, motivo,
enlace de historial) y fecha de creacion relativa (`created_at`). El backend no envia ultima actividad ni
ultima conexion de usuarios, por eso no se muestran. Entrada escalonada solo en la primera carga.
Opciones: permisos en la funcion pura `lib/userActions.ts` (`getUserActions`: solo admin, nunca sobre uno
mismo, sin bloquear admins, desactivar solo si esta activo, desbloquear solo si esta bloqueado; con tests).
Sin acciones no hay boton ni espacio. El boton de tres puntos sigue el patron del chevron de mensajes (oculto
con espacio reservado; visible con hover real, `:focus-visible`, menu abierto o tarjeta seleccionada; una
seleccion a la vez en `AdminUsers`, deseleccion con pointerdown fuera, Escape cierra y devuelve el foco via
`hooks/useMenuDismiss.ts`). En tactil con acciones el primer toque selecciona la tarjeta (revela el boton) y
tocar la seleccionada abre el chat (`resolveCardTap`); con raton o sin acciones el clic abre directo. El
dropdown es absoluto dentro de la tarjeta, abre hacia abajo o arriba segun el sitio dentro del scroll
(`lib/menuPlacement.ts`), con `z-index` elevado mientras esta abierto. Desactivar no pide confirmacion
(no existe un patron de confirmacion en el proyecto); los fallos de desbloquear y desactivar salen en el
`FeedbackBanner`.

### 11.5 Nota: paginacion en cliente de Tickets y Usuarios
Decision de arquitectura: el backend NO pagina (`GET /api/v1/users` y tickets devuelven la lista completa) y no se
tocan backend ni contratos. La paginacion es en cliente sobre la lista ya filtrada y ordenada: filtros, orden,
conteos ("n de total" cuenta el total filtrado, no la pagina) y actualizaciones en vivo siguen correctos, y en el
DOM solo hay N tarjetas (20 por defecto), que era el cuello de botella con cientos. Si algun dia hay miles de
registros, el siguiente paso es paginacion en servidor (limit/offset o cursor con filtros y orden en el backend).
Logica pura en `lib/pagination.ts`: `PAGE_SIZES = [20, 40, 60]`, `DEFAULT_PAGE_SIZE = 20`, `normalizePageSize`
(cualquier otro valor cae a 20), `pageCount`, `clampPage`, `sliceAt`, `pageRange` ("a-b de n") y `pageWindow`
(maximo 5 elementos con elipsis: `1 2 3 ... 20`, `1 ... 10 ... 20`, `1 ... 18 19 20`).
Estado en `ticketViewStore` y `userViewStore`: `page`, `pageSize`, `setPage`, `setPageSize`. Cambiar filtros u
orden vuelve a la pagina 1. Cambiar el tamano tambien vuelve a la pagina 1 (lo mas simple y predecible, sin
aproximar el primer item visible). Si la lista se achica (filtrar, desactivar, cambios en vivo) la lista pinta
`clampPage(page, total, size)` y sincroniza el store en un efecto, sin saltos. `reset` (cierre de sesion) y
`resetFilters` devuelven a la pagina 1. El tamano es preferencia del dispositivo: se guarda en `localStorage`
(`suportum:pageSize`, compartida por ambas listas) con lectura y escritura en try/catch y validada contra
`PAGE_SIZES`; el reset de sesion no la borra (se relee). La pagina vive en el store: abrir un ticket o usuario y
volver conserva la pagina y el scroll vuelve a donde estaba (el scroll solo sube al cambiar de pagina o tamano,
`hooks/useScrollTopOnChange.ts`, `smooth` salvo reduced-motion).
UI: `molecules/Pagination.tsx` (memo, `styles/molecules/pagination.css`), pie fijo fuera del scroll de la grilla,
solo visible con mas de 20 elementos. `nav` con `aria-label`, botones anterior/siguiente (deshabilitados en los
extremos), numeros con `aria-current="page"`, objetivos de 44px, foco visible, hover solo con `(hover: hover)`,
indicador "Mostrando a-b de n" y el tamano con `SegmentedControl` (20 | 40 | 60). La entrada escalonada solo
ocurre en la primera carga de la pagina 1. `TicketCard` pasa a `memo` con `onOpen(ticket)` estable (el store), igual
que `UserCard`, y las tarjetas usan `key` por id, asi paginar o recibir un cambio en vivo solo redibuja lo que cambio.
Tests: `tests/pagination.test.mts`.

### 11.6 Nota: transicion de las grillas al filtrar, ordenar o paginar (Tickets y Usuarios)
Tecnica elegida: **dos fases sobre el bloque** (salida y luego entrada), no FLIP. FLIP exige medir cada tarjeta antes
y despues del cambio de DOM (con 60 tarjetas, lecturas de layout en un momento delicado del ciclo de React), no
sabe que hacer con las tarjetas que cambian de fila en una grilla `auto-fill` responsive (cambian de columnas segun
el ancho del panel) ni con las que entran y salen de la pagina, y es fragil con virtualizacion futura. Las dos
fases no leen layout, son solo `transform` y `opacity`, y son iguales en ambas listas. Costo asumido: las tarjetas
que se mantienen no se deslizan a su nuevo lugar, tambien se desvanecen y reaparecen (mismo nodo DOM, por `key`
de id, asi que el foco no se pierde).
Valores (`lib/listTransition.ts`, CSS en `styles/organisms/list-transition.css`): salida 140ms (`ease-in`, opacidad
a 0 y -4px), entrada 180ms (`ease-out`, opacidad desde 0 y +8px). Escalonado `--i * --tx-step`: escalon maximo 35ms
y tope total de 140ms (con 60 tarjetas el escalon baja a ~2,4ms), asi la entrada completa dura como mucho ~320ms.
Estado vacio: fundido de 220ms (`.tx-fade-in`). El mismo lenguaje de la entrada inicial (translateY + opacidad).
Senal: `viewChange` en `ticketViewStore` y `userViewStore`, un contador que sube SOLO en acciones del usuario:
alternar/reemplazar/limpiar estados, orden, filtros de rol/estado/bloqueados, tamano de pagina, `resetFilters` y
la nueva accion `changePage` (la usa el paginador). `setPage` (re-acotado de la lista, sin accion del usuario)
no lo toca, y las acciones sin efecto real (mismo orden, mismo tamano, misma pagina) tampoco (`bumpViewChange`,
`sameIds`). Cambios en vivo por socket, refresco silencioso, primer montaje y volver de un detalle no modifican
el contador, por lo que no animan (el hook arranca con el contador actual como "ya visto"). Tampoco anima durante
la entrada inicial (`enabled = !intro`) ni con `prefers-reduced-motion: reduce` (cambio instantaneo).
Hook `hooks/useListTransition.ts`: detecta el cambio de contador en el propio render (congela los items anteriores
sin pintar un frame con los nuevos), un unico temporizador por fase (sin JS por frame; se cancela al desmontar).
Cambiar otro filtro a mitad de la salida conserva lo congelado y el temporizador (el destino es siempre lo mas
reciente); a mitad de la entrada vuelve a salir desde lo visible. Si no habia tarjetas en pantalla entra directo
sin esperar una salida. `will-change` solo existe mientras la grilla tiene `tx-grid--out/--in` y se limpia al volver
a `tx-grid`. Las tarjetas salientes llevan `pointer-events: none`; en la entrada los clics funcionan. El paginador
y el conteo (`aria-live`) viven fuera de la grilla y no cambian. `--i` ahora se publica siempre en las tarjetas
(posicion), y la entrada inicial topa con `min(var(--i), 8)` en CSS. Una tarjeta nueva por socket aparece sin
animar (la entrada suave suelta de esa tarjeta se dejo fuera a proposito, para no animar fuera de una accion).
Tests: `tests/listTransition.test.mts` (escalonado con tope, decision de animar, fases, contador y senal en ambos
stores).

### 11.7 Nota: busqueda y selector de tamano de pagina en las barras de Tickets y Usuarios
- **Busqueda:** boton de lupa (solo icono) en la barra que abre un campo flotante (`molecules/SearchMenu.tsx`),
  posicionado en absoluto bajo la barra a todo su ancho, sin empujar la lista. Autofoco al abrir, boton X para limpiar,
  Escape cierra y devuelve el foco, clic fuera cierra y la busqueda aplicada se conserva. Enter aplica de inmediato y
  cierra. Con busqueda activa el icono lleva un punto y su `aria-label` dice "Busqueda activa: ...". El input es
  `type="search"` de 16px, con `enterkeyhint="search"` y sin autocorrect, autocapitalize ni spellcheck.
- **Logica pura:** `lib/searchText.ts` (normaliza con NFD, minusculas, espacios colapsados, tope de 80 caracteres, AND
  por palabras). Tickets buscan en titulo, cliente, agente asignado e id corto (el visible en el detalle). Usuarios en
  username y email. Cada lista precalcula un indice de texto con `useMemo` dependiente de la lista, no de la busqueda.
  Se aplica antes de filtrar por estado, ordenar y paginar, asi el conteo "n de total" la refleja.
- **Estado:** `search` en `ticketViewStore` y `userViewStore`. `setSearch` vuelve a la pagina 1 y sube `viewChange`
  solo si el valor normalizado cambia. El campo aplica con debounce de 200 ms (input local inmediato). `reset` y
  `resetFilters` (incluido "limpiar todo" de sin coincidencias) la limpian. No cuenta en el badge de filtros.
- **Tamano de pagina:** el conteo de la barra es ahora un boton con chevron (`molecules/PageSizeMenu.tsx`) que abre un
  menu flotante 20 | 40 | 60 ("Por pagina"), siempre disponible. `role="menu"` con `menuitemradio` y `aria-checked`,
  flechas, Home, End y Escape, foco devuelto al boton, y apertura hacia arriba o abajo con `lib/menuPlacement.ts`.
  `Pagination` ya no lleva el selector y solo aparece con mas de una pagina (`shouldShowPagination`).
- **Comun:** ambos usan `useMenuDismiss`, solo uno abierto a la vez (estado en la barra), animan solo opacity y
  transform (respetan `prefers-reduced-motion`), hover solo en `@media (hover: hover)`. Estilos en
  `styles/molecules/popover.css`. i18n `search.*` y `pagination.sizeButton`. La barra queda con `z-index: 30` sobre la grilla.
- **Tests:** `tests/search.test.mts` (helper, tickets, usuarios, acciones de ambos stores, visibilidad del paginador).
- **Pendiente:** prueba visual humana (posicion del popover en el widget pequeno y expandido, teclado en iOS, flip del menu).
- **Extension (f18 fase 2B):** la barra del Buzon suma un tercer popover, el buscador de personas de "Iniciar chat directo"
  (`molecules/StartChatMenu.tsx`), con el mismo posicionamiento y `useMenuDismiss`; `InboxFilters.actionSlot` acepta una funcion con
  el control del popover para que siga habiendo uno solo abierto. Tambien se reutiliza el lenguaje del aviso de sesion en un dialogo
  modal (`molecules/DirectDeleteDialog.tsx`, `styles/molecules/dialog.css`) con el bloqueo `store/modalLockStore.ts`. Detalle en f18, seccion 9.

### 11.8 Nota: tooltip de descripcion en los iconos del home

- **Comportamiento:** el cursor quieto 0,5 s sobre un icono del launcher (incluido cerrar sesion) muestra una etiqueta HUD con el nombre del app y una frase corta.
  Salir antes cancela. Al ocultarse hace un fundido de 120 ms. Si se pasa a otro icono justo despues de cerrar uno (ventana de 400 ms),
  el nuevo aparece con 250 ms en vez de 0,5 s (el retraso corto sigue siendo menor que el principal). Solo uno visible a la vez.
- **Dispositivos:** el cursor solo programa timer con hover real (`matchMedia('(hover: hover) and (pointer: fine)')` y `pointerType === 'mouse'`);
  en tactil no se programa nada. El CSS de la burbuja vive tambien dentro de ese media query. Decision: el foco por teclado
  (`:focus-visible`) la muestra tras el mismo retraso, pero como el CSS es solo hover/fine, en la practica solo en dispositivos con raton
  (portatil con teclado). En tactil con teclado bluetooth no aparece. Escape la cierra (WCAG 1.4.13).
- **Cancelacion:** `pointerleave`, `blur`, clic, Escape, scroll del home, `entrance` animando (el hook queda `disabled`) y desmontaje.
  Los listeners de Escape y scroll solo existen mientras hay un tooltip programado o visible.
- **Piezas:** `lib/tooltip.ts` (constantes `TOOLTIP_DELAY_MS` etc., decision, retraso corto con marca del ultimo cierre, posicion con
  `pickMenuSide` y clamp), `hooks/useHoverTooltip.ts` (un timer, estado y `bind(id, { title, text, color })`), `molecules/TooltipBubble.tsx`,
  `styles/molecules/tooltip.css`. La burbuja cuelga del `.app-launcher` (no del boton, la grilla recorta con overflow) y se coloca con
  `--tip-x/--tip-y/--tip-arrow`. Una sola lectura de `getBoundingClientRect` (icono y home) al mostrar; la altura del panel
  se estima por longitud de titulo y texto (`estimateTooltipHeight`) para elegir arriba o abajo sin render invisible ni segundo layout.
  Animacion solo opacity, transform, clip-path y filter brightness; con `prefers-reduced-motion` solo fundido. `pointer-events: none`, z-index 10 (bajo dialogos 35 y aviso de sesion 40).
- **Diseno (ajuste):** etiqueta HUD / terminal en lugar de burbuja de chat. Elegido: panel sin radio con borde fino al 45% del
  `--app-color`, linea de acento de 2px a la izquierda, dos corchetes de esquina tipo mira (arriba derecha, abajo izquierda), glow
  estatico suave, fondo oscuro translucido con `backdrop-filter` ligero (6px, con `-webkit-`; solo hover/fine, nunca en iOS tactil).
  Tipografia `--font-mono` 0.7rem: titulo del app en mayusculas con prefijo `> ` y cursor `_` que parpadea 4 veces (sin parpadeo con
  reduced-motion), descripcion debajo. Conector: trazo de 1px y 10px de largo con un punto en el extremo del icono (reemplaza la
  flechita), alineado arriba y abajo y compensado por el clamp con `--tip-arrow`. Entrada de 180 ms: barrido `clip-path` de izquierda a
  derecha con destello y un tic horizontal de 2px; salida: fundido de 120 ms. `will-change` solo en la animacion de entrada. Tema claro:
  fondo claro, texto oscuro, titulo con el color del app mezclado con oscuro para contraste AA. Se descartaron las esquinas cortadas con
  `clip-path` (no admiten borde en el corte sin capas extra) y el glitch multicapa (recargaba).
- **A11y:** `role="tooltip"` con id estable; el boton lleva `aria-describedby` solo mientras esta visible. El nombre accesible no cambia.
- **i18n:** `launcher.tips.<appId>` y `launcher.tips.signOut` en es/en. Sin clave, no hay tooltip. El id de la app deriva la clave (sin campo extra en `AppDef`).
- **Tests:** `tests/tooltip.test.mts` (logica pura, estimacion de altura y cobertura i18n de los ids de los tres roles).
- **Pendiente:** prueba visual humana (tema claro, widget compacto y expandido, posicion arriba/abajo, convivencia con la entrada glitch).

## 12. Criterios de Aprobación (Done)
- [ ] Cero findings en grep de auditoría iOS (clip, backdrop sin webkit, 100vh sin dvh, text-sm en inputs)
- [ ] Todos los estados vacíos implementados
- [ ] Todos los errores de red manejados con retry
- [ ] Test en iPhone: login y chat funcionan sin bugs de layout
- [ ] `aria-label` en todos los botones icónicos
- [ ] `pnpm build` produce `dist/` con CSS embebido (sin archivo `.css` suelto)
- [ ] Demo app abre sin ningún `import '...css'` y el widget se ve con estilos correctos
- [ ] `pnpm publish --dry-run` muestra solo `dist/` y `README.md`
- [ ] `CHANGELOG.md` existe y tiene la entrada de la versión actual
- [ ] Reviewer confirma APPROVED

### 11.9 Nota: texto no seleccionable, barra de idioma a la derecha y chispas glitch

- **Texto no seleccionable:** `user-select: none` (con `-webkit-`) y `-webkit-touch-callout: none` para `.os-title`, `.chat-header__title`, `.view-header` (login, registro, setup, baneo), `.app-user-strip` y `.app-footer`, ampliando la regla comun de `styles/utilities.css`, acotada a `.suportum-root`. Chats e inputs siguen seleccionables. Los headers no tienen arrastre ni doble clic propio, no hay handlers que romper.
- **Barra de idioma:** `.app-footer` con `justify-content: flex-end` y `flex-wrap`: [Globe + etiqueta + ES EN] pegados al extremo derecho. Padding con `max(..., env(safe-area-inset-*))`. El hover de `.app-lang-btn` ahora va en `@media (hover: hover)`.
- **Chispas al cambiar idioma:** `lib/langSparks.ts` (`LANG_SPARKS_MS` 450, `shouldFireLangSparks`, cuenta de chispas) con `tests/langSparks.test.mts`. `AppLauncher` pone `.app-lang--sparks` en el footer con un unico `setTimeout` (limpiado al re-disparar y al desmontar). La paridad `.app-lang--a/.app-lang--b` alterna el nombre de la animacion para reiniciarla sin remontar los botones. 5 spans `aria-hidden` por boton, animados solo en el activo, solo `transform`/`opacity` con `steps()`, custom properties `--sx/--sy/--sd` por `:nth-child`. Parpadeo glitch (translateX 1-2 px + brightness) en la etiqueta y el boton activo. `will-change` solo durante la clase. Reduced motion: sin nada. Tema claro: colores de chispa oscurecidos (`#0066cc`, `#d6285a`). CSS en `styles/organisms/lang-sparks.css`.

### 11.10 Nota: mensajes de auth genericos, ConfirmDialog y "Abrir" tactil

- **Mensajes genericos (seguridad):** login muestra un solo texto para cualquier fallo de credenciales ("Datos inválidos" / "Invalid details"; `lib/authErrors.ts` mapea `AUTH_INVALID_CREDENTIALS`, `USER_NOT_FOUND`, `USER_INACTIVE`). Registro: `DATA_IN_USE` (409) da "Debes registrarte con datos diferentes." / "Please sign up with different details."; `EMAIL_TAKEN` y `USERNAME_TAKEN`, si llegaran, se clasifican igual en `captchaApi`. Se conservan en i18n solo para crear usuario como admin (`UserCreateForm`). Tras `DATA_IN_USE` el captcha ya se gasto: se pide uno nuevo y los demas campos se conservan. Tests: `tests/authErrors.test.mts` (mapeo y palabras prohibidas en es y en) y `tests/captcha.test.mts`.
- **`molecules/ConfirmDialog.tsx`:** generaliza `DirectDeleteDialog` (alertdialog, `aria-modal`, foco atrapado y devuelto, Escape cancela, `modalLockStore`, glitch de entrada y salida, icono con pulso limitado, solo transform y opacity, reduced-motion). Props: `title`, `description`, `confirmLabel`, `cancelLabel`, `busyLabel`, `errorText`, `tone` (`danger` por defecto o `warning`, clase `.dialog__btn--warning`), `onConfirm` (devuelve `{ ok } | { ok: false, code }`, nunca lanza), `onClosed`, `returnFocusTo`, `fallbackFocus`. Logica pura en `lib/confirmDialog.ts` (`confirmReduce`, `canDismissConfirm`, `isConfirmBusy`, `confirmButtonClass`, `fillName`, `runConfirmAction`); `lib/directDelete.ts` conserva sus nombres como alias. `DirectDeleteDialog` es ahora solo los textos.
- **Desactivar usuario:** el menu de la tarjeta abre `ConfirmDialog` (tono `warning`) con el nombre y la consecuencia real: sin sesion hasta reactivar desde Editar (el login exige `is_active = 1`; se reactiva con el interruptor de estado de `UserEditForm`). `loading` en el boton, fallo generico dentro del dialogo sin cerrarlo, cierre con transicion al exito. Desbloquear no pide confirmacion; bloquear ya tiene formulario.
- **Borrar mensaje (admin):** `MessageList` abre `ConfirmDialog` (tono `danger`, "se elimina para todos y no se puede deshacer"). El borrado es por socket y no devuelve ack: al confirmar se emite `message:delete`, el dialogo se cierra con su transicion y el mensaje sale cuando llega `message:deleted`. Un solo dialogo a la vez (estado unico y widget inerte por el lock).
- **"Abrir" solo en tactil:** `UserCard` e `InboxCard` agregan "Abrir" / "Open" como primer item del menu de tres puntos (`withOpenItem` en `lib/userActions.ts`), con la clase `.user-menu__item--touch-only` oculta con `display: none` en `@media (hover: hover) and (pointer: fine)` (sin JS de deteccion, tambien oculta para lectores). Hace lo mismo que el toque principal. El doble toque (primero selecciona, luego abre) no cambia.
- **Pendiente:** prueba visual humana del dialogo (tono warning, tema claro, iPhone) y del item "Abrir" en tactil real.

### 11.11 Nota: barrido de hover, CSS de la demo y auditoria del CSS del paquete npm

- **Hover controlado:** los 52 `:hover` que estaban sueltos en `styles/**` (atoms, molecules, organisms, templates, utilities) ahora van dentro de `@media (hover: hover)`, incluido `.glass-panel ::-webkit-scrollbar-thumb:hover`. `:active` y `:focus-visible` quedan fuera del media query. `.theme-light-clean` no tiene reglas `:hover` propias. `tests/cssHover.test.mts` (con `tests/helpers/css.mts`) falla si reaparece un `:hover` fuera del media query (valida tambien `(hover: hover) and (pointer: fine)`); lista `ALLOWED` vacia para excepciones justificadas.
- **`onMouseEnter/Leave`:** `FloatingWidget` (barra minimizada) cambiaba clases de estilo, asi que se migro a CSS: `.widget-minimized:hover` dentro de `@media (hover: hover)` (ya no hay estado `isBarWinking`). Se dejan en JS `AssigneeSuggestions` y `CommandSuggestions` (solo mueven el indice activo de teclado/mouse, estado de React sin alternativa CSS) y `ChatButton` (ya se desactiva con `(hover: none)` y tiene su ciclo autonomo en movil).
- **`apps/demo/src/widget.css`:** antes importaba ~28 archivos del paquete a mano (le faltaban ~25) mas `@import "tailwindcss"` completo, duplicando lo que ya carga `suportum-chat` (`index.ts` -> `tailwind.css` -> `globals.css`). Ahora solo declara el orden de capas y `@import "tailwindcss/preflight" layer(base)` (el reset de la pagina demo). No hay `@source` propio: la demo no usa utilidades. Un archivo nuevo del paquete entra solo, con HMR. El CSS de la demo bajo de 202.8 KB a 173.2 KB, cada familia (`.bar-icon-btn`, `.app-tooltip`, `.inbox-status`, `.user-card`, `.captcha`) aparece una sola vez. El build y la publicacion a npm no dependen de este archivo.
- **Auditoria del dist:** `node scripts/audit-css.mjs` (tras `pnpm build`) extrae el CSS inyectado en `dist/index.mjs` y verifica scope `.suportum-root`, hover protegido, temas, duplicados y piezas que no pueden perderse (container, clip-path, color-mix, `-webkit-`, user-select, tooltip, captcha, inbox, users, dialog, lang-sparks, list-transition). `tests/cssScope.test.mts` lo ejecuta si `dist/` existe (si no, se omite). Ejecutarlo antes de publicar.
- **Hallazgos sin tocar (refactor aparte):** (1) el paquete no trae reset: la demo funciona con el preflight de Tailwind pero un host sin Tailwind no recibe `box-sizing`, reset de botones ni margenes; conviene un reset acotado a `.suportum-root`. (2) 14 `@keyframes` sin prefijo `suportum-` (`popover-in`, `dialog-*`, `app-tooltip-*`, `app-lang-*`, `tickets-badge-pop`, `app-launcher-grid-flow`): son globales al host. (3) `@property --tw-*` son globales pero idénticos a los de cualquier Tailwind v4. (4) las custom properties (`--color-*`, etc.) se definen bajo `.suportum-root`, sin fuga.
- **Tema:** `ThemeProvider` renderiza `<div class="theme-X">` hijo de `.suportum-root`, por eso el selector correcto tras el prefijado es `.suportum-root .theme-light-clean .x` (con espacio) y funciona. El script falla si aparece `.suportum-root.theme-X`.

### 11.12 Nota: reacomodo del home al redimensionar, tooltip con `>` titilante y setup generico

- **Resize del home:** se probaron un fundido de la grilla, un FLIP con deslizamiento y un glitch de salida y entrada al redimensionar, y los tres se descartaron a pedido del usuario. El reacomodo de la grilla es nativo (CSS `auto-fill`) y el redimensionado no dispara ninguna animacion de los iconos.
- **Tooltip (actualiza 11.8):** se quita el cursor `_`; el `>` del titulo titila sin fin mientras el tooltip esta visible (`opacity`, 1,2 s `ease-in-out`; fijo con reduced-motion). Las apps solo de staff (`STAFF_ONLY_APP_IDS` en `lib/launcherApps.ts`: `tickets`, `users`) muestran el sufijo `launcher.supportOnly` ("(Support)") en el titulo, sin mayusculas forzadas y mas tenue; se quita de las descripciones. `settings` (solo admin) y `profile` no lo llevan: son preferencias propias. `estimateTooltipHeight` cuenta el sufijo.
- **Setup:** `setupErrorKey` (`lib/authErrors.ts`) mapea `DATA_IN_USE`, `EMAIL_TAKEN` y `USERNAME_TAKEN` a `errors.DATA_IN_USE`; el wizard no distingue cual dato choco y conserva el formulario para corregir. `UserCreateForm` no cambia.
- **Pendiente:** ver a ojo el maximizar y minimizar repetido en desktop.


### 11.13 Nota: chispas y contador de clics seguidos sobre el fondo del home

- **Que es:** al pulsar el fondo cuadriculado del home salen chispas neon y un rotulo `+N` con los clics seguidos. Es la base de un easter egg futuro, que NO se implemento.
- **Zona sensible:** SOLO el fondo vacio de la MITAD INFERIOR del `.app-launcher` (espacio entre iconos y area libre de la grilla). Region: `isInSparkRegion(y, height, ratio)` (`lib/sparkZone.ts`, pura), con `y` relativa al rectangulo del contenedor y `SPARK_ZONE_TOP_RATIO = 0.5` (ajustable; el borde exacto cuenta como dentro). Un clic fuera de la region o sobre un control NO suma ni rompe la racha (se ignora por completo, sin chispas ni `onStreak`). Ademas del filtro por tipo, se excluye el contenedor completo de cada control (`.app-icon-btn`, `.app-user-strip`, `.app-footer`) aunque el clic caiga en un hijo no interactivo. Un unico `onPointerDown` en el contenedor (raton y toque, multitoque: cada puntero genera su efecto; con raton solo el boton primario). `isSparkZone(path, container)` (`lib/sparkZone.ts`) recorre el `composedPath` desde el destino hasta el contenedor (exclusive) y descarta `button`, `a`, `input`, `textarea`, `select`, `[role=button|menuitem|dialog|alertdialog|tooltip]`, `.session-notice` y `.app-tooltip`. Sin `preventDefault` ni `stopPropagation`.
- **Racha:** `nextStreak(prev, now, gapMs)` (`lib/clickStreak.ts`, pura). Dentro de `STREAK_GAP_MS` (700 ms, borde inclusive) suma, si no vuelve a 1. Sin tope de conteo. Vive en una ref del hook, sin re-render por clic.
- **Efecto:** `molecules/SparkLayer.tsx` (un `<canvas>` `aria-hidden`, `pointer-events: none`, z-index 5: sobre fondo e iconos, bajo el tooltip y los dialogos). Fisica pura en `lib/sparks.ts`, dibujo en `lib/sparksDraw.ts` (dos pasadas `lighter`, ancha tenue y fina brillante, sin `shadowBlur`; el `+N` con `bold 16px monospace`, rosa que vira a cian, escala hasta 1.35x). Hook `hooks/useSparkBurst.ts`: pool preasignado (480 chispas, 12 rotulos), un solo rAF que se detiene con el pool vacio, se cancela si la pestana se oculta, `dpr` maximo 2, `ResizeObserver` solo para el tamano del canvas, colores `--spark-a/b/c` leidos al disparar. Con `prefers-reduced-motion` solo hay `+N` fijo que se desvanece.
- **Parametros ajustables:** `STREAK_GAP_MS` 700; chispas por clic 10 a 24 (`BURST_MIN/MAX`) mas 1 por clic de racha, tope 28 (`BURST_CAP`); vida de chispas 450 a 700 ms; velocidad 110 a 300 px/s, x1.36 como maximo por racha; gravedad 360 px/s2; rastro 6 a 14 px; vida del rotulo 700 ms, sube 28 a 40 px; `STREAK_FULL` 10 (racha en que el rotulo ya es cian); topes del pool `MAX_PARTICLES` 480 y `MAX_LABELS` 12. Todo en `lib/sparks.ts` salvo `STREAK_GAP_MS`.
- **Punto de enganche del easter egg:** `useSparkBurst({ containerRef, canvasRef, onStreak })`. `onStreak(count)` se invoca en cada clic valido con el largo de la racha. `AppLauncher` hoy no lo pasa.
- **Pruebas:** `tests/sparks.test.mts` (racha, fisica, pool, rng sembrado, zona con nodos simulados, dibujo con ctx falso, reduced-motion).
- **Pendiente:** ver a ojo el efecto en raton y en toque real (sobre todo la ausencia de chispas sobre iconos, idioma y dialogos, y el aspecto en tema claro).

**Ajuste 11.13b: crecimiento del `+N`, despegue a +10 y aviso DESPEGUE / LIFTOFF**

- **Curva:** `streakIntensity(count)` (`lib/sparks.ts`) es ease-in cuadratica de +1 a `STREAK_PEAK` (9) y constante en 1 desde +9 (monotona, acotada en [0,1]; +1 = 0, +5 = 0.25, +9 y +10 = 1). El `+N` crece de 16 px (`LABEL_BASE_FONT_PX`) a 46 px (`LABEL_MAX_FONT_PX`, escala 2.875x; `+10` mide unos 83 px, cabe en 375 px), vive de 700 a 1000 ms (`LABEL_LIFE_MS`, `LABEL_LIFE_MAX_MS`), sube hasta 1.5x mas, vira de rosa a cian y en +9 y +10 pasa a blanco calido (`--spark-hot`, naranja oscuro en tema claro). Tres capas de texto: halo (`strokeText` grueso y tenue desde intensidad 0.3, sin `shadowBlur`), copias rosa y cian separadas 1 a 3 px con `lighter` y el texto. Desde +6 (`SHAKE_FROM`) tiembla 1 a 2 px. Velocidad de chispas hasta x1.63; cantidad 10 a 24 mas 1 por clic, tope 28.
- **Despegue:** `registerClick` (`lib/clickStreak.ts`) devuelve `{ count, liftoff, state }`. Al llegar a `STREAK_LIFTOFF` (10) `liftoff` es true una sola vez y `state` es `null`: la racha se reinicia y el siguiente clic, aun dentro de los 700 ms, es +1. El clic #10 muestra su `+10` al maximo y arranca el aviso.
- **Aviso:** `spawnLiftoff` arma un unico rotulo en el mismo canvas con el texto de `home.liftoff` (`DESPEGUE` / `LIFTOFF`, i18n; el hook lo lee con `useI18n`). Bold monospace dibujado caracter por caracter, ~70% del ancho con tope de 54 px, en la mitad inferior (72% del alto). Entrada con punch 1.6x a 1x en 160 ms, mantenimiento 1000 ms, salida 300 ms (total 1460 ms, `BANNER_*`). Corte RGB rosa y cian con `lighter`, franjas de glitch con la logica de bandas de `captchaGlitch.ts` (se limpian en 320 ms), lineas de escaneo finas. Mas 40 a 60 chispas (`LIFTOFF_MIN/MAX`) hacia arriba desde la base (gravedad `LIFTOFF_GRAVITY` -260 px/s2, estelas de 14 a 30 px, rosa y cian), dentro del tope de 480.
- **Fotosensibilidad:** el brillo del aviso solo tiene dos bajones programados a 0.6 (`BANNER_DIP_MS`), no aleatorios: dos destellos en 1.5 s, nunca mas de 3 por segundo y sin cambios de pantalla completa. El `rng` del glitch solo mueve franjas, no la opacidad.
- **Reduced-motion:** sin chispas, temblor, cortes, escaneo ni punch. El `+N` conserva su tamano creciente, estatico, y se desvanece por opacidad. El aviso es solo texto con fundido de opacidad de 1200 ms (`BANNER_REDUCED_MS`).
- **Parametros ajustables:** `STREAK_LIFTOFF` 10, `STREAK_PEAK` 9, `LABEL_MAX_FONT_PX` 46, `LABEL_LIFE_MAX_MS` 1000, aviso 160 + 1000 + 300 ms, `BANNER_MAX_PX` 54, `BANNER_WIDTH_RATIO` 0.7, chispas del despegue 40 a 60.
- **Puntos de enganche (easter egg futuro, NO implementado):** `useSparkBurst({ onStreak, onLiftoff })`. `onStreak(count)` en cada clic valido y `onLiftoff()` una vez por despegue. `AppLauncher` no pasa ninguno.
- **Pruebas:** `tests/sparksLiftoff.test.mts` y `tests/sparks.test.mts`.

- **Bloqueo durante el despegue (11.13c):** desde el clic #10 y mientras quede CUALQUIER elemento del despegue vivo (el aviso, el `+10` de ese clic y las chispas que suben, marcados con `liftoff` al crearlos), los clics del fondo se ignoran por completo: ni racha, ni chispas, ni rotulos, ni `onStreak`. `isLiftoffLocked(state)` (`lib/sparks.ts`) se calcula sobre el estado real de los pools, sin temporizador propio; `useSparkBurst` lo consulta antes de zona y racha. Se libera solo cuando se vacian los tres y el siguiente clic es +1. Con reduced-motion el bloqueo dura lo que el aviso (1,2 s). Las chispas normales de clics anteriores no lo sostienen. Los controles del home no se bloquean. Por eso un segundo despegue no puede ocurrir con el aviso activo (se quito el reinicio). `onLiftoff` sigue siendo el enganche del easter egg (NO implementado).

**Ajuste 11.13d: correcciones de revision (chispas)**

- **Decision pura:** `handleSparkClick(input)` (`lib/sparkClick.ts`) decide en orden fijo: bloqueo del despegue, boton del raton, zona, region (mitad inferior) y racha, y devuelve `ignore` (con el motivo y la racha intacta) o `burst` (`count`, `liftoff`, racha nueva). `useSparkBurst` solo reune datos y ejecuta la accion. `tests/sparks.test.mts` prueba esa funcion (orden, region, despegue, ventana y reloj que retrocede) en lugar de reimplementar el orden.
- **Tactil:** raton y lapiz cuentan en `pointerdown`. Un toque cuenta en `pointerup`, solo si se movio menos de `TAP_SLOP_PX` (10 px, `isTap`) y no hubo `pointercancel` ni un segundo dedo: un scroll o pinch ya no suma. Limite: dos dedos simultaneos sobre el fondo no cuentan (se toma como pinch). El hook devuelve `{ onPointerDown, onPointerUp, onPointerCancel }` y `AppLauncher` los esparce.
- **Tiempo:** se quito `MAX_DT_MS`. `frameSteps(dt)` reparte el tiempo real de cada fotograma en pasos de a lo sumo 50 ms (`MAX_STEP_MS`) con tope de 6 pasos (`MAX_STEPS_PER_FRAME`): en un equipo lento la animacion y el bloqueo siguen el reloj en vez de estirarse; una pausa larga se recorta.
- **Fotosensibilidad:** el glitch del aviso se re-sortea como mucho cada `GLITCH_FRAME_MS` (33 ms, 30 fps) con un acumulador en el aviso, no por fotograma (120 Hz). La prueba de "destellos limitados" mide re-sorteos y cambios de brillo por segundo ademas de `BANNER_DIP_MS.length`.
- **Memoria:** el buffer del canvas se asigna en el primer clic valido (antes 1x1) y se libera (1x1) al desmontar, con la pestana oculta o si el contenedor queda sin tamano.
- **HMR:** el plugin de Vite compara rutas sin distinguir mayusculas en Windows (`isInPackageSrc`, con prueba en `tests/widgetCssBuild.test.mts`).
