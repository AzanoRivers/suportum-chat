# f47: Estilos del boton cerrado del chat (9 formas, todas con el tema)

Contrato backend: `backend/features/38-feature-button-style.md` (otro agente lo implementa en paralelo; no toques backend). Misma arquitectura
que la posicion del boton (f38: `38-feature-button-position-applied.md`, `lib/buttonPosition.ts`, `hooks/useButtonPosition.ts`, `PositionPicker`,
`lib/brandingStore.ts`, `useProjectBrandingPublic`). Lee tambien `templates/ChatButton.tsx`, `styles/templates/floating-widget.css`,
`styles/animations.css`, `lib/themes.ts` y `styles/themes/crew-dragon.css`.

## El boton actual se conserva EXACTAMENTE (estilo `beacon`)
El boton cerrado de hoy (circulo con la burbuja de chat, baliza pulsante, anillo segmentado y el guino) YA se adapta al tema y le encanta al
usuario: pasa a ser el estilo `beacon`, el POR DEFECTO, SIN cambiar un pixel. Prueba de equivalencia de f35 con `--allow-additions` contra
`C:\Users\andro\AppData\Local\Temp\claude\92d0f3b97db98cb8\e6744437-62b8-4d38-8e4a-e5407c7b104f\scratchpad\baseline.css` con cero diferencias. Para `beacon` el
HTML y las clases no cambian (los estilos nuevos se activan con un modificador en el contenedor, solo cuando el estilo no es `beacon`).
Se le agrega la marquita de verificado en el selector (ver Pantallas), nunca en el boton real.

## Los 8 estilos nuevos (todos usan SOLO tokens del tema activo, 10 temas)
Ids y nombres (es / en): `dot` Punto / Dot, `outline` Contorno / Outline, `pill` Pildora / Pill, `neon` Neon / Neon, `glass` Cristal / Glass,
`hex` Hexagono / Hexagon, `radar` Radar / Radar, `bubble` Burbuja / Bubble. `beacon` Faro / Beacon. Registro unico en `lib/buttonStyles.ts`
(ids en orden `beacon, dot, outline, pill, neon, glass, hex, radar, bubble`, `DEFAULT_BUTTON_STYLE = 'beacon'`, `isButtonStyle`,
`normalizeButtonStyle`, `parseButtonStyle`, `labelKey` i18n `settings.buttonStyles.<id>`).
- Minimalistas: `dot`: circulo pequeno plano de color acento, icono de chat simple, sombra suave, sin anillos. `outline`: circulo transparente tipo
  vidrio con borde de 2 px en acento e icono en acento; al pasar el puntero o al enfocar se rellena. `pill`: pildora horizontal con el icono y
  la etiqueta del boton (la misma que ya se lee de la marca, `label`), con ellipsis y ancho maximo `calc(100vw - 48px)`; es el unico que muestra
  texto visible.
- Elaborados con efectos: `neon`: cuadrado redondeado con borde de brillo neon que respira (pulso suave) y reflejo en acento. `glass`: cristal
  esmerilado (`backdrop-filter` con prefijo `-webkit-`) con brillo diagonal que recorre el boton de vez en cuando. `hex`: hexagono (`clip-path`
  con prefijo `-webkit-`) con borde de degradado giratorio. `radar`: circulo con barrido tipo radar (degradado conico que gira dentro del
  boton, via `transform` de un pseudo-elemento, SIN `@property`) y dos anillos de pulso. `bubble`: el boton entero es una burbuja de dialogo con
  cola hacia la esquina elegida (la cola sigue las 4 posiciones) y un leve balanceo.
- Todos: se adaptan al tema con tokens (`--color-accent`, `--color-accent-glow`, `--color-bg-surface`, `--color-bg-elevated`, `--color-text-on-accent`,
  `--color-border-*`, `--rgb-accent`, `--rgb-shadow`, `--rgb-ink` y el segundo color vivo del tema `--spark-b`/`--arg-command` para los degradados), de modo que
  un tema distinto da un boton distinto; en los temas claros reemplazan brillos por sombras suaves (con `--rgb-ink`). Cada estilo declara
  en su CSS `--chat-btn-fg` y `--chat-btn-bg` con tokens para poder probar el contraste del icono (>= 3) y del texto de `pill` (>= 4.5) en los 10
  temas. Tamano de toque minimo 44 px, `prefers-reduced-motion` apaga o reduce toda animacion infinita, solo `transform` y `opacity` en animaciones
  (rendimiento en movil), keyframes con prefijo `suportum-`, hover solo en `@media (hover: hover)`, sin `rem`, sin `@property`, prefijos webkit
  (`context-iphone-bugs.md`), ningun literal de color (el guardian no se amplia: los colores vienen de tokens; si algun estilo necesita un color
  que no existe, se agrega como token en los 10 temas con el mismo conjunto de nombres).
- Siguen funcionando con TODOS los estilos: las 4 esquinas (`cornerClasses`), la animacion de llegada glitch (`arrive`, f38), el boton de
  restaurar de la ventana minimizada (el mismo `ChatButton`), el foco visible, el `aria-label` con la etiqueta, y que la ventana abierta y la
  barra minimizada sigan la esquina (f40). El area clicable es el boton, no el halo.
- Un estilo puede reutilizar el icono `ChatIcon` o dibujar el suyo (SVG, `aria-hidden`).

## Datos y precedencia (igual que la posicion)
- Proyecto: `GET /setup/branding` campo `button_style` (id o null). `lib/brandingStore.ts` suma `buttonStyle` tolerante a backend viejo y
  `setCachedButtonStyle` (patron de `setCachedTheme`); `useProjectBrandingPublic` lo expone; `useProjectSettings` actualiza la cache al guardar.
- Personal por dispositivo (solo almacenamiento propio, sin servidor): `suportum:button-style` via `safeStorage` (agregar a `STORAGE_KEYS`,
  respeta `persist={false}`, escribe solo cuando el usuario cambia, se puede borrar con "Usar el del proyecto").
- Precedencia pura `resolveButtonStyle({ personal, project })`: 1) personal del dispositivo; 2) proyecto; 3) `beacon`. Invalidos o vacios cuentan como
  "no hay". Nunca lanza. Con pruebas.
- Sin parpadeo de estilo: el boton ya espera la marca (`BRANDING_WAIT_MS`, `positionReady`/`themeReady`); el estilo se resuelve en la misma
  espera y no se ve un estilo y luego otro. Con eleccion personal se muestra de inmediato. Un fallo de red cae a `beacon`.
- Hook `hooks/useButtonStyle.ts` (patron de `useButtonPosition`) y `ChatButton` recibe `buttonStyle` (prop) desde `FloatingWidget`, tambien en la
  instancia de restaurar. La prop publica del widget NO cambia.

## Pantallas
- Componente nuevo `ButtonStylePicker` (organismo) y `ButtonStyleCard` (molecula) con la misma semantica que `ThemePicker`/`ThemeCard`: radiogrupo, flechas,
  Inicio y Fin, foco visible, rejilla de 2 columnas en movil y 3 en escritorio, tarjetas con una vista previa del estilo EN VIVO con los colores del tema
  activo (el mismo CSS del boton, reducido o a escala, estatico por defecto y animado solo en la tarjeta activa y al pasar el puntero; sin gastar bateria
  con 9 animaciones infinitas), el nombre debajo y el check de seleccionada. La tarjeta del estilo por defecto (`DEFAULT_BUTTON_STYLE`, y la
  efectiva del proyecto si el admin eligio otra) lleva la marquita de verificado (`BadgeCheck`, como en `ThemeCard`) con texto accesible "Estilo por
  defecto del chat" / "Chat default style".
- Cliente y agente (`PersonalAppearanceScreen`): campo "Estilo del Botón de Chat" (en: "Chat Button Style") debajo de "Posición del Botón de Chat" (o
  donde corresponda), con el efectivo actual como valor, aplicacion al instante en este dispositivo, boton "Usar el del proyecto" (apagado si no hay eleccion
  personal) y texto de ayuda (se guarda solo en este dispositivo).
- Admin (`AppearanceForm`, junto a la posicion por defecto): mismo selector con titulo "Estilo por Defecto del Botón de Chat" (en: "Default Chat Button
  Style"), se guarda con el resto del formulario en `settings.button_style` (`null` si es `beacon` y el admin no quiere forzarlo? NO: el admin elige un id y se
  envia tal cual; `beacon` se envia como `beacon`; el campo vacio no existe en el selector). Error del servidor `BUTTON_STYLE_INVALID` con mensaje i18n.
  Como en f38, el admin tambien puede tener eleccion personal guardada en su dispositivo y vale para el.
- Textos es y en completos y simetricos, sin em dash, Title Case en espanol en etiquetas de campo. Etiquetas `settings.buttonStyles.<id>`, `settings.buttonStyle`,
  `settings.appearance.hints.buttonStyle*`, `errors.BUTTON_STYLE_INVALID`.

## Reglas
Aislamiento f19 (sin `rem`, sin `@property`, prefijo `suportum-`, nada global ni en `document.head`/`body`, almacenamiento solo `suportum:*`), iOS, cero
estilo inline salvo custom properties, atomico, tokens de tema (guardian de literales sin ampliar, equivalencia de f35), i18n completo, nunca `throw`,
sin em dash. R5: la lista cerrada y el defecto del proyecto viven en el backend; los ids y los estilos visuales son constantes de presentacion del front.
Sin navegador, sin servidores, sin commit. No correr `isolation-run.mjs`.

## Pruebas
Registro (ids, normalizacion, `parseButtonStyle` con basura), `resolveButtonStyle` (capas, invalidos), `brandingStore` con y sin `button_style` y
`setCachedButtonStyle`, almacenamiento personal (clave, `persist`, solo al cambiar, borrar), contraste por estilo y tema (`--chat-btn-fg` sobre
`--chat-btn-bg` >= 3, `pill` texto >= 4.5, en los 10 temas; las excepciones de colores base de un tema van registradas con motivo, sin esconderlas),
cada estilo declarado en CSS con los 4 corners y con regla de `prefers-reduced-motion`, ningun literal de color nuevo, `ChatButton` aplica el modificador
solo cuando no es `beacon` (HTML y clases de `beacon` intactos), selector (flechas, Inicio y Fin, insignia solo en el por defecto), claves es/en
simetricas y sin em dash. typecheck, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, equivalencia de f35 con `--allow-additions` (cero
diferencias en Crew Dragon y Light Clean y en las reglas de `beacon`).

## Reporte final
Archivos tocados, resultado de cada comando, decisiones (que token usa cada estilo, como limitaste las animaciones de las vistas previas, tamanos). Si el
reporte se trunca, escribe primero los resultados de comandos.
