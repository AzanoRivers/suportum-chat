# 24 - Configuracion de la api_key del chat - Frontend

> **Feature ID:** f24
> **Contraparte:** `backend/features/23-feature-project-identity-and-key.md` (b23), seccion 2 (T1 y T2).
> **Origen:** pedido del usuario (2026-12-02): la api_key se puede regenerar (solo una por proyecto) desde las opciones de
> configuracion del chat, y esa pantalla "necesita mejoras".

## Tareas
- **F1. Seccion "Clave del widget" en `AdminSettings`** (solo admin): muestra la api_key actual enmascarada
  (`sproj_ab12...wxyz`) con botones Mostrar/Ocultar y Copiar (reutilizar `CopyField`/`CopyButton` de f22), una nota breve de
  lo que es ("Identifica tu chat en tu sitio. Es publica: va en el codigo de tu pagina. Si crees que se filtro, regenerala") y el
  boton "Regenerar clave".
- **F2. Regenerar con confirmacion**: `ConfirmDialog` que explique "La clave anterior dejara de funcionar de inmediato. Tendras
  que actualizar `apiKey` en todos los sitios donde instalaste el chat." con boton de peligro. Al confirmar: llamada a
  `POST /api/v1/projects/me/rotate-key` en un hook con retornos controlados (sin `throw`). Exito: mostrar la clave nueva con
  Copiar y aviso "Actualiza apiKey en tu sitio" (texto por i18n a partir del codigo `UPDATE_EVERYWHERE` del backend). Error o
  429 (con minutos si llega `Retry-After`): mensaje generico por i18n. Mientras envia, boton deshabilitado y spinner.
- **F3. Estado local**: la clave nueva vive solo en el estado de la seccion, sin persistir en `safeStorage`. Tras rotar, el
  widget en curso sigue funcionando porque usa JWT; documentar en la ayuda de la seccion que otros sitios dejan de cargar hasta
  actualizar la clave.
- **F4. Limpieza del slug**: revisar `SetupWizard`/`useProjectSettings`/i18n; el slug ya no se elige ni se valida. Eliminar las
  claves i18n sin uso (`slugAvailable`, `slugTaken`, etc.) y cualquier campo o chequeo de disponibilidad del slug. Si se muestra
  el slug en configuracion, hacerlo de solo lectura. Que el asistente de `/setup` no envie `slug`.
- **F5. Mejoras de la pantalla**: orden claro de secciones (Clave del widget, Integraciones de f22, resto), sin estados de carga
  parpadeantes, accesibilidad (foco, etiquetas), textos en es y en.

## Reglas
CLAUDE.md del proyecto (aislamiento f19, cero estilos inline salvo custom properties, sin `throw`, sin em dash, hover solo en
`(hover: hover)`, sin `rem`, fuentes genericas, keyframes `suportum-`). Verificacion: `pnpm typecheck`, `pnpm test`, `pnpm build`,
`node scripts/audit-css.mjs`. Sin navegador, sin servidores, sin reviewers, sin commit. Tests de la logica pura (mascara, hook).
Agregar seccion "Decisiones" al final.

## Decisiones
- **Contrato**: `rotateApiKey` espera `{ api_key, warning }` (ya no `project`). La clave nueva reemplaza a la anterior solo en el
  estado local del hook. `warning` solo se acepta si es un codigo SCREAMING_SNAKE_CASE; un texto libre (backend anterior) se
  ignora y se usa `UPDATE_EVERYWHERE`. El texto del aviso sale siempre de i18n (`settings.key.warnings.*`).
- **Logica pura** en `src/lib/projectKey.ts` (mascara, lectura de la respuesta, `runRotate`, mensajes de fallo), sin importar el
  cliente HTTP para probarla con `node --test` (`tests/projectKey.test.mts`). El error se lee de forma estructural
  (`code`, `status`, `retryAfter`).
- **Mascara**: `sproj_ab12...wxyz` (10 primeros y 4 ultimos). Una clave corta solo deja el final.
- **CopyField** gana `display`: lo mostrado puede ser la mascara y lo copiado siempre es la clave completa.
- **Confirmacion**: `ConfirmDialog` (tono danger). El 429 muestra los minutos si llega `Retry-After`; otro fallo, texto generico.
  Tras rotar con exito la clave se muestra completa y aparece el aviso "Actualiza apiKey en tu sitio".
- **`updateSettings` ya no lanza**: devuelve `{ ok } | { ok: false, code }` (regla global sin `throw`).
- **Orden de la pantalla**: Clave del widget, Integraciones (f22), resto de ajustes. Carga con `Spinner` en vez de texto, boton
  Guardar con spinner sin cambiar de ancho, etiquetas `htmlFor`, grupo de radios con nombre y avisos con `role`.
- **Slug**: el asistente de `/setup` ya no lo enviaba; se eliminaron `slug`, `slugAvailable` y `slugTaken` de i18n y el campo del
  tipo `Project`. No se muestra en Ajustes.
- La clave nueva no se persiste: ni `safeStorage` ni stores.
- **F6 Validar dominio del sitio**: interruptor `role="switch"` junto a la clave (en `ProjectKeySection`), respaldado por
  `enforce_domain` (bool) de `GET/PATCH /projects/me`. Ausente se trata como activo (lado seguro). Apagarlo pide `ConfirmDialog`
  con la advertencia; encenderlo no. Cambio optimista con vuelta atras si el PATCH falla (`runOptimisticToggle`, en
  `src/lib/domainGuard.ts`, probado en `tests/domainGuard.test.mts`). Sin persistencia local. El PATCH envia solo
  `{ enforce_domain }`; no se reemplaza el proyecto con la respuesta.
- **F7 Rediseño por rol**: dos pantallas, cada rol ve solo lo suyo y ninguno ve lo del otro.
  - **Admin** (app `settings`, `AdminSettings`, que ademas devuelve `null` si el rol no es admin): Clave del widget con el
    interruptor "Validar dominio" (tarjeta destacada, borde superior de acento), Integraciones y claves de servidor (f22),
    Identidad (nombre y logo) y Apariencia (tema del proyecto, idioma, posicion y etiqueta del boton). Barra de Guardar fija
    al pie. El idioma se guarda en `settings.language` del proyecto y ademas se aplica al instante al widget del admin.
  - **Client y agent** (app `profile`, `ProfilePanel` + `UserSettings`, que devuelve `null` para admin): Cuenta (usuario y
    contrasena), Notificaciones (sonido de mensajes), Apariencia personal (tema e idioma de este dispositivo). Nada viaja al
    servidor. El aviso de ordenes de f22 para staff no tiene opcion de apagado hoy: no se invento una.
  - **Sonido de mensajes**: preferencia nueva, `suportum:sound` (solo `off` apaga; defecto activo), aplicada al montar
    (`hydrateChatSound`) y respetada por `playChatAlert`. Respeta `persist={false}`.
  - **Componentes nuevos** (molecules): `SettingsSection` (tarjeta con icono, titulo, descripcion; `tone="critical"`),
    `SettingsField` (etiqueta pequena arriba, ayuda), `SettingsSwitch` (`role="switch"`, usado por dominio y sonido) y
    `ChoiceGroup` (radios reales en cuadricula de 2). CSS en `styles/molecules/settings.css`. `.integrations` paso a ser tarjeta.
  - Sin estilos inline nuevos, hover solo en `(hover: hover)`, inputs a 16px, toques de 36px o mas.
  - **Sin ver visualmente**: ninguna pantalla se abrio en navegador. Pendientes de revision del usuario: la barra sticky de
    guardar sobre el scroll en iOS, el contraste de la tarjeta critica en tema claro y el ajuste de ancho en 397px.
- **Backend alineado (T4)**: `projects.py` devuelve `enforce_domain` (bool) en el proyecto y acepta `{ enforce_domain }` (StrictBool)
  en el PATCH, tal como lo consume `useProjectSettings`. La rotacion devuelve `{ api_key, warning: "UPDATE_EVERYWHERE" }`.
- **F8 Ajustes como microapps** (reemplaza la pantalla unica de F7; reutiliza sus moleculas):
  - **Estructura**: `SettingsHub` (cuadricula de iconos con las clases `app-icon-btn` del home, via `SlideStack` y
    `useBackHandler`, igual que Tickets). Las pantallas viven en `ProjectScreens.tsx` (admin) y `PersonalScreens.tsx`
    (client y agent). Cada una es corta, sin scroll interminable. No se invento otro sistema de apps: las apps de escritorio
    siguen siendo `settings` (admin) y `profile` (client y agent), con los mismos ids que fija `appsForRole`, asi que la
    politica de roles y sus tests no cambian. La app `profile` ahora se llama "Ajustes" (icono Settings) y abre el hub.
  - **Que ve cada rol** (`lib/settingsScreens.ts`, probado): ADMIN: Clave y dominio, Apariencia (tema del proyecto, idioma,
    posicion, etiqueta del boton), Identidad (nombre y logo), Integraciones (claves de servidor, con un aviso de que NO es
    la clave del widget y de que cada proyecto tiene una sola), Mi cuenta (usuario y contrasena; es mi criterio en lugar de
    una pantalla "Seguridad" vacia). CLIENT y AGENT: Apariencia (tema e idioma de este dispositivo), Chat y notificaciones
    (sonido de mensajes) y Perfil. `resolveScreen` impide abrir una pantalla de otro rol y cada pantalla se defiende sola.
  - **Guardado**: la clave, el dominio (optimista), el logo y las preferencias personales guardan al instante. Apariencia e
    Identidad del proyecto tienen un boton Guardar propio (barra al pie).
  - **Por que no se veia la api_key**: el backend devuelve el proyecto PLANO en `GET/PATCH /projects/me`, pero el hook leia
    `res.project`, que era `undefined`: el proyecto nunca cargaba (el error se tragaba en silencio) y la clave salia vacia.
    Ahora `parseProjectResponse` acepta la forma plana y la envuelta, hay estado de error con Reintentar (nunca queda vacio) y
    la clave se muestra completa de entrada (Ocultar la enmascara). Cubierto en `tests/settingsScreens.test.mts`.
  - **F9 reconexion al regenerar**: al rotar con exito la clave nueva pasa a `activeKeyStore` (solo memoria). `FloatingWidget`
    y `WidgetShell` usan `resolveApiKey(prop, override)`, asi todos los hooks reabren el socket con la clave nueva, y
    `getSocket` recrea el socket si el namespace (la clave) cambio (`shouldRecreateSocket`). No se recarga la pagina ni se
    pierde la sesion. El override se limpia al perder la sesion. Los sitios que usan la clave vieja siguen necesitando
    actualizarla (aviso en pantalla).
  - **Sin ver visualmente**: ninguna pantalla se abrio en navegador. A revisar: la cuadricula del hub, el deslizado
    cuadricula a pantalla, la barra de Guardar fija en iOS y la reconexion real del socket tras regenerar (solo cubierta por
    pruebas de logica pura). No se corrieron `isolation-run` ni `smoke:consumer` (abren navegador).
