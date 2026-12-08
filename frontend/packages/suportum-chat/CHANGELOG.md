# Changelog

## [Unreleased]

## [0.4.0] - 2026-12-08

- **Documentacion al dia (b40, solo textos).** README del paquete y del frontend corregidos y ampliados, sin cambios de codigo ni de comportamiento.
  - Corregido: la ventana abierta del chat sigue la esquina elegida en escritorio (el README decia que quedaba abajo a la derecha), la prop `persist` lista sus seis claves `suportum:*` (faltaban `sound`, `position` y `button-style`), los temas son 10 (no "oscuro y claro"), los estilos ya no se "inyectan" (viven dentro del Shadow DOM) y la tabla de props del README del frontend ahora tiene las diez props reales.
  - Nuevo en el README del paquete (EN y ES): "Who controls what" (precedencia verificada en `src/lib` y `src/i18n`), "Network and CSP requirements" (derivado del codigo y de `dist/index.mjs`, no probado contra una CSP real), "Privacy" y "Bundle weight" (`dist/index.mjs` 1,100,307 bytes, 331,655 con gzip).
- **Estilos del boton cerrado del chat (f47, con b38 en el backend).** El boton tiene 9 estilos: `beacon` (el de siempre, el defecto, sin cambiar un pixel: comprobado con `scripts/theme-equivalence.mjs --allow-additions`, cero diferencias en Crew Dragon y Light Clean), mas `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar` y `bubble`. Todos dibujan solo con tokens del tema activo, asi que un tema distinto da un boton distinto.
  - Datos y precedencia (igual que la esquina): 1) eleccion personal de este dispositivo (`suportum:button-style`, via `safeStorage`, respeta `persist={false}`, se escribe solo al elegir), 2) estilo del proyecto (`button_style` de `GET /setup/branding`, tolerante a un backend viejo), 3) `beacon`. `resolveButtonStyle` es pura: invalidos y vacios cuentan como "no hay". La prop publica del widget NO cambia.
  - Sin parpadeo: el boton espera a la marca (la misma espera maxima que la esquina y el tema) y no se ve un estilo y luego otro. Con eleccion personal sale de inmediato. Un fallo de red cae a `beacon`.
  - Pantallas: selector `ButtonStylePicker` (radiogrupo, flechas, Inicio y Fin, 2 columnas en movil y 3 en escritorio) con vista previa EN VIVO de cada estilo con los colores del tema activo (animada solo en la tarjeta activa y con el puntero encima). La tarjeta del estilo por defecto efectivo lleva la insignia de verificado. Cliente y agente: "Estilo del Botón de Chat" en Apariencia, al instante, con "Usar el del proyecto". Admin: "Estilo por Defecto del Botón de Chat", se guarda con el formulario en `settings.button_style`; error `BUTTON_STYLE_INVALID` localizado.
  - CSS: `styles/templates/chat-button-styles.css` (modificador `cbs cbs--<id>` en el contenedor, solo cuando no es `beacon`). Dos tokens nuevos en los 10 temas: `--fx-glow` y `--fx-shade` (brillo en tema oscuro, sombra suave con `--rgb-ink` en tema claro). Solo `transform` y `opacity` en animaciones, `prefers-reduced-motion` apaga las infinitas, tamano de toque minimo de 44 px.
  - `ChatIcon` pasa de `templates/ChatButton.tsx` a `atoms/ChatIcon.tsx` (mismo marcado). Pruebas en `tests/chatButtonStyles.test.mts` (registro, precedencia, almacenamiento, contraste del icono y del texto de `pill` en los 10 temas, CSS, cableado, textos).
- **Tema global del proyecto y tema personal de la cuenta (f46, con b37 en el backend).** El tema que el admin guardaba en Ajustes no llegaba a clientes ni a agentes, y la eleccion personal vivia solo en el dispositivo. Ahora hay dos temas distintos.
  - Capas del tema que se aplica, de mayor a menor: 1) el tema PERSONAL de la cuenta, 2) el tema del PROYECTO (global, el campo `theme` de `GET /setup/branding`), 3) el prop `theme` del sitio, 4) `crew-dragon`. `resolveTheme` es una funcion pura: un valor invalido o vacio cuenta como "no hay" y `dark-dragon` sigue valiendo como `crew-dragon`.
  - **Cambio de comportamiento:** antes el prop `theme` ganaba sobre el tema guardado en el dispositivo. Ahora el tema del proyecto y el personal ganan sobre el prop, igual que ya pasa con la etiqueta del boton, la posicion y el titulo del inicio. Quien pasaba `theme` para forzar un tema ya no lo consigue si el admin definio uno global o el usuario eligio el suyo.
  - Tema personal (cualquier rol): se guarda en la cuenta con `PATCH /auth/me/preferences`, se lee de `GET /auth/me` (`preferences.theme`) al iniciar o restaurar la sesion y se sincroniza entre dispositivos. Cliente y agente lo eligen al instante, sin boton Guardar, con aplicacion optimista y reversion con aviso si el servidor falla. Boton nuevo "Usar el del proyecto" (en: "Use the project default") que lo quita de la cuenta.
  - `suportum:theme` pasa a ser solo una copia local del tema personal, para pintar sin esperar la red (tambien en el login): se escribe al elegir o al cargar la cuenta, se borra si la cuenta no tiene preferencia (la cuenta manda) y respeta `persist={false}`. Cerrar sesion no la borra. Una eleccion que un dispositivo tenia guardada de antes (o el tema del proyecto que el admin dejaba ahi sin querer) no se migra a la cuenta: la primera vez que se lee una cuenta sin preferencia, la copia local se descarta.
  - Tema del proyecto (solo admin): en Ajustes, Apariencia hay un interruptor **Personal | Global** (empieza en Personal; Global lleva el icono de advertencia y un aviso en linea). Global edita un borrador del formulario; al Guardar, si el tema global cambio, un modal de advertencia ("Aplicar a Todos") pide confirmacion y solo al confirmar se envia `settings.theme` junto con el resto. Cancelar no envia nada. Si no cambio, no hay modal ni se envia. Guardar el global no toca la preferencia personal de nadie, ni la del admin.
  - `useProjectSettings` deja de llamar a `setTheme` (antes escribia `suportum:theme` y pisaba la eleccion personal del propio admin): solo actualiza la cache de marca (`setCachedTheme`).
  - Sin parpadeo: sin cache personal, el boton espera a la marca (la misma espera maxima que la esquina) antes de pintarse, para no aparecer con `crew-dragon` y saltar al tema del proyecto. Un fallo de red cae a prop o defecto.
  - La insignia de verificado de `ThemeCard` marca el tema por defecto efectivo del usuario (el del proyecto, o la prop, o `crew-dragon`). El sonido de Stranger Things sigue sonando solo al elegir ese tema en un selector, nunca al cargar la preferencia de la cuenta ni el tema del proyecto.
  - Nuevo: `SegmentedControl` admite un icono por opcion; `ThemePicker` admite una accion de restablecer; `ThemeProvider` recibe `apiUrl` (lo pasa `SuportumChat`) y el contexto de `useTheme` suma `defaultTheme`, `personalTheme`, `ready` y `applyPersonalTheme`. Pruebas en `tests/themeScope.test.mts`.
- **Temas de CartumCMS (f42).** 8 temas nuevos, ademas de `crew-dragon` y `light-clean` (que no cambian, comprobado con `scripts/theme-equivalence.mjs --allow-additions`): `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light` y `le-art`. Total 10, en ese orden en el selector de Ajustes. El prop `theme`, `suportum:theme` y `settings.theme` aceptan los ids nuevos; un valor desconocido sigue cayendo a Crew Dragon y `dark-dragon` sigue siendo un alias obsoleto de `crew-dragon`.
  - Solo color: cada tema declara el mismo conjunto de tokens que Crew Dragon con los 11 colores de Cartum (bg, surface, surface-2, border, primary, accent, text, muted, danger, success, warning). El `primary` de Cartum es el acento de Suportum; el `accent` de Cartum pasa a chispas, comandos, piso del home y estado activo. No se portan sonidos ni efectos propios de Cartum.
  - Los temas claros (`light`, `le-art`) comparten con `light-clean` los overrides de tooltip, monto del detalle de orden y tarjetas de billetera, y las reglas de `color-scheme` de los controles nativos de fecha y lista.
  - Pruebas nuevas: `themeCartum.test.mts` (fidelidad de los colores de Cartum, registro, etiquetas, selector y proveedor) y `themeContrast.test.mts` (contraste WCAG, con las excepciones de colores de Cartum registradas). Sin cambios en el backend: no hay lista blanca de temas.
- **Sistema de temas (f35).** `dark-dragon` pasa a llamarse **Crew Dragon** (`crew-dragon`) y se ve exactamente igual (comprobado por `scripts/theme-equivalence.mjs`: cero diferencias en el CSS compilado). Agregar un tema ahora es un archivo CSS, un import, una entrada del registro y una etiqueta.
  - Compatibilidad: el prop `theme` acepta `'crew-dragon' | 'light-clean'` y, **obsoleto**, `'dark-dragon'`. Un `suportum:theme` guardado y el `settings.theme` de un proyecto con el id viejo siguen funcionando y se leen como `crew-dragon`; el widget solo escribe el id nuevo. Un valor desconocido cae a Crew Dragon. Sin migracion en el backend (`settings` es JSON libre y no hay lista blanca de temas).
  - Cambio visible solo en la pantalla de ajustes: la vista previa de Crew Dragon usa sus colores reales (antes mostraba una paleta casi negra que no era la del tema). La etiqueta pasa de "Dark Dragon" a "Crew Dragon".
  - Registro `lib/themes.ts` como fuente unica (ids, etiqueta, esquema de color, colores de vista previa, superficie de las notas), `lib/themeStorage.ts` para leer y escribir el tema guardado. `ThemeId` e `ThemeInput` se exportan como tipos. Ya no hay un tipo de tema duplicado en cinco sitios.
  - CSS: los tokens de color viven en `styles/themes/<id>.css` (Crew Dragon deja ademas el respaldo en `.suportum-root`); `tokens.css` conserva solo lo que no varia por tema. Todos los temas declaran el mismo conjunto de tokens. `light-clean` conserva su apariencia: lo que no redefinia ahora lo declara de forma explicita con el valor de Crew Dragon.
  - Barrido de colores fijos: 148 literales de color salen de los CSS de componentes hacia tokens (`--color-success`, `--color-danger`, `--color-late`, `--color-text-on-accent-solid`, triadas `--rgb-*`, `--bg-widget`, `--bg-panel-glass`, entre otros) y se borran 31 overrides `.theme-light-clean .x` (otras 4 reglas de `color` y `color-scheme` pasan al archivo de cada tema; quedan 7 overrides sin literales porque dependen de variables locales de la tarjeta o mezclan colores). El canvas del captcha lee `--glitch-red` y `--glitch-cyan`.
  - Pruebas: registro y alias (`themes.test.mts`), paridad de tokens y coincidencia registro/CSS (`themeTokens.test.mts`), guardian de literales de color (`colorLiterals.test.mts`) y la propia prueba de equivalencia (`themeEquivalence.test.mts`).
- **Aislamiento total del widget (feature 19).** El widget ya no interviene ni es intervenido por la pagina donde se instala. API compatible: mismos props, mas el nuevo prop opcional `persist` (defecto `true`). Notas de migracion al final.
  - Shadow DOM y capa superior: se monta en un Shadow DOM (`<suportum-chat-host>`, `mode: open`) con su CSS adentro y SSR y StrictMode seguros. El host se promueve a la capa superior del navegador (Popover API, `popover="manual"`), con respaldo de `z-index` maximo (2147483647) donde no existe: ningun ancestro con `transform`, `filter`, `contain`, `will-change` o contexto de apilamiento cambia su posicion ni lo cubre. El `::backdrop` del host se neutraliza (una regla `::backdrop` de la pagina ya no tiñe ni desenfoca la pagina). Se reafirma al abrir el widget.
  - CSS propio: `rem` a `px` en el build (el widget ya no escala con `html { font-size }`), reset propio acotado a `.suportum-root` (`all: initial` mas preflight acotado), prefijado de todos los selectores, `--tw-*` inicializados sin `@property`, `@keyframes` con prefijo `suportum-`, variables que el codigo fija en linea declaradas `initial` en la raiz y contrazoom del host (`html { zoom }` ya no escala el widget).
  - Fuentes: pila SOLO de palabras clave genericas (`system-ui, ui-sans-serif, sans-serif` y `monospace`): un `@font-face` del host ya no puede reemplazarlas. Se quita `Inter` (cambio visual leve: se usa la fuente de interfaz del sistema).
  - Almacenamiento: toda lectura y escritura pasa por `safeStorage`, solo claves `suportum:*` (`suportum:theme`, `suportum:locale`, `suportum:pageSize`). Las claves antiguas `suportum-theme` y `suportum-locale` se migran una vez y se borran. El nuevo prop `persist={false}` no lee ni escribe nada; es por instancia para el tema y el idioma (por contexto, sin efectos en el render).
  - Navegacion: `OsShell` ya no usa `history.pushState` ni `popstate`. En Android el boton atras del sistema ya no cierra el modo ventana: navega la pagina anfitriona. La flecha atras del encabezado del widget sigue funcionando.
  - Eventos: el host detiene en burbuja los eventos de teclado, texto, portapapeles, puntero, clic, rueda, toque y foco, para que el JavaScript del sitio (atajos, `preventDefault`, trampas de foco) no rompa lo que se escribe en el widget ni se dispare mientras se usa. Los manejadores propios del widget escuchan en el shadow root (y en `document` solo para los clics de la pagina). Un manejador del sitio en fase de captura sobre `window` no se puede neutralizar (limite documentado).
  - Handlers compatibles con Shadow DOM: clic fuera, Escape, foco activo, seleccion y teclado virtual usan `composedPath()` y el `activeElement` correcto; el teclado virtual ya no desplaza la pagina anfitriona; el guard de foco del compositor mira tambien los campos de la pagina.
  - Auditoria y pruebas: nuevas reglas del audit (`RAW_REM_UNIT`, `ROOT_RESET_MISSING`, `PROPERTY_AT_RULE`, `HOST_RULE_MISSING`, `HOST_BACKDROP_MISSING`, `FONT_FAMILY_NAMED`, `CUSTOM_PROP_NOT_DEFINED`, `KEYFRAMES_UNPREFIXED` y otras), `scripts/ssr-smoke.mjs`, paginas de prueba (`apps/demo/isolation/`: limpia, hostil con CSS, `::backdrop` y JavaScript hostiles, host Tailwind, host CSS puro), runner `node scripts/isolation-run.mjs` (Chrome headless, huella de cada nodo, integridad de la pagina, sonda de que el host esta activo, entrada real de teclado, portapapeles, seleccion y rueda, pixeles del `::backdrop`, `--residue`, `--mutation-test`) y modo `--live` con un backend real temporal y sesion iniciada.
  - Build: `tsup` ya no usa `injectStyle`; el CSS compilado va como string dentro del JS (`scripts/compile-widget-css.cjs` y plugins de esbuild y Vite), nada en `document.head`. Nuevas devDependencies `postcss` y `esbuild`. `"sideEffects": false` en `package.json` y script `test:full` (`pnpm build && pnpm test`).
  - Cambio de comportamiento: `ThemeProvider` e `I18nProvider` exportados, usados fuera de `SuportumChat`, son providers de contexto sin estilos (el CSS vive en el shadow del widget).
  - Notas de migracion: (1) no hay que importar ni cargar ninguna hoja de estilos del widget ni depender de Tailwind; si tu app importaba el CSS del paquete, quita ese import. (2) Tu CSS global ya no alcanza al widget: si lo personalizabas con selectores de clase, esos selectores dejan de funcionar. (3) Las claves de `localStorage` cambian a `suportum:*` (migracion automatica). (4) En Android el boton atras del sistema navega tu pagina. (5) Monta `<SuportumChat />` como hermano de contenedores con manejadores de React (los eventos del widget siguen subiendo por el arbol de React por el portal) y, en navegadores sin Popover API, directamente bajo `<body>`. (6) Limites conocidos en el README del paquete y en `frontend/features/19-feature-style-isolation.md`.
- Soporte: el borrador de un chat nuevo ofrece reintentar (3 intentos en 3 s con loader) ante un error de red; los avisos de
  chats directos marcan el icono de Usuarios y la fila de la persona; el staff recibe avisos de mensajes de clientes.
- Soporte: la app de chat directo pasa a ser **Soporte** para todos los roles. Historial de chats
  como tarjetas con asunto, fecha y estado, hasta 3 chats activos por usuario, el chat se crea al
  enviar el primer mensaje. Estados: pendiente, abierto, procesando, prioritario, error, reembolso,
  resuelto y cerrado. Un chat resuelto, cerrado o reembolsado se puede leer pero ya no admite mensajes
  y libera su cupo de chats activos.
- Soporte: al cambiar el estado de un chat aparece en la conversacion una marca sutil `Chat <estado>`
  (sin mostrar quien lo cambio), tambien en el historial.
- Soporte: punto naranja titilante de mensajes sin leer en el icono de Soporte y en la tarjeta del chat
  donde llegaron. Se quita al abrir Soporte o el chat correspondiente.
- Soporte: las tarjetas muestran `Ultimo mensaje: dd-mm-yyyy hh:mm` (fecha del ultimo mensaje) y la lista se ordena
  del mensaje mas reciente al mas antiguo.
- Chat: imagen con texto en el mismo mensaje, visor de imagen con animacion (copiar enlace y
  descargar), historial paginado hacia atras y apertura siempre desde el final.
- Aviso con el widget minimizado: suena `chatalert.wav` cuando llega un mensaje directo o de Soporte
  y la barra muestra `(Nuevo •)` en naranja con el punto parpadeando.
- Chat: el cursor queda en el campo de texto al abrir el chat general o uno de Soporte (en escritorio).
- Login y registro: los errores aparecen con un efecto glitch VHS y el espacio del mensaje queda reservado, asi mostrarlo
  u ocultarlo no mueve el formulario. El campo de contrasena del login tiene el ojito para ver u ocultarla, con el mismo
  glitch. El efecto es reutilizable: `GlitchText`, `useGlitch` y tres recetas CSS en un solo archivo.
- Comandos `/ban <usuario> [dias] <motivo>` y `/unban <usuario>` (solo admin): un usuario bloqueado no puede enviar mensajes en ningun
  chat (general, directo ni Soporte, tampoco imagenes ni crear chats) pero sigue leyendo. Sin dias el bloqueo es permanente
  (`/ban ana spam`); con dias vence solo (`/ban ana 7 spam`). El motivo es obligatorio. Un admin no puede bloquear a otro admin. El
  usuario bloqueado ve un aviso en lugar del campo de texto, que aparece y se quita en vivo.
- Un agente bloqueado no puede hacer absolutamente nada: en vez del panel ve un aviso con el plazo y la salida para cerrar sesion, y el servidor
  le niega todo (lectura, escritura y gestion de chats o pedidos). Un cliente bloqueado solo pierde la escritura. Ascender a admin a alguien
  bloqueado levanta el bloqueo y queda en su historial.
- Los textos de accesibilidad (minimizar, expandir, emojis, mostrar u ocultar contrasena, etc.) ahora estan traducidos.
- Usuarios (admin): chip `Bloqueados (N)` con la lista de usuarios bloqueados, etiqueta `Bloqueado` con el plazo, quien lo aplico y el
  motivo, y botones para bloquear (con dias o permanente, motivo obligatorio) y desbloquear desde la propia pantalla. Un bloqueado ya no
  aparece "escribiendo".
- Historial de bloqueos: cada bloqueo y desbloqueo queda registrado (quien, cuando, plazo y motivo) en una tabla que no depende de la
  cuenta, y el enlace `Historial (N)` de la fila lo muestra.
- Los errores de conexion en inicio de sesion, registro, configuracion y la pantalla de error del widget ahora tienen un boton para
  reintentar: hace hasta 3 intentos en 3 segundos con un loader.
- Comandos `/` con colores en el campo de texto (solo para quien puede ejecutarlos): el comando en azul claro, el usuario en blanco, los
  dias o segundos en amarillo, un valor de lista en verde y el motivo en rojo. El color depende del tipo de argumento, no del comando,
  y la ayuda del popup usa los mismos colores. Ejemplo: `/ban` azul, `ana` blanco, `7` amarillo, `spam` rojo.
- Chat general: ahora tambien avisa con el widget minimizado (sonido, `(Nuevo •)` y punto en el icono de Chat general). Antes
  solo avisaban los chats directos y de Soporte.
- Chat: burbuja flotante arriba con el dia de lo que se esta leyendo cuando no es hoy (`Ayer`, `Hace 2 dias` y desde el
  tercer dia la fecha); desaparece al llegar a los mensajes de hoy. Los separadores de fecha usan las mismas etiquetas.
- Chat: flecha flotante abajo a la derecha para volver al mensaje mas reciente cuando se ha subido por el historial.
  El salto es instantaneo, sin animacion de scroll. Si llegan mensajes de otras personas mientras se lee mas arriba, la flecha
  muestra un contador de mensajes nuevos.
- Chat: los dias del historial ahora se agrupan en hora local. Antes se agrupaban por dia UTC y un mensaje enviado de
  noche podia quedar bajo el dia siguiente.
- Chat: el cuadro de comandos tiene un buscador por coincidencias (comando y texto de ayuda).
- Comando `/changestatus <estado>` (admin, dentro de un chat de Soporte): cambia el estado del chat, con
  los estados validos como ayuda al escribir.
- Comandos `/test` y `/testadmin` para admins, con sugerencias al escribir `/`. Variantes diferidas
  `/testnotify <seg> <texto>` y `/testnotifyadmin <seg> <texto>` para probar el aviso con el widget minimizado.
- Pantalla "Verificando sesion" con el branding del proyecto (o `SuportumChat`) y reintentos
  automaticos si el backend tarda en responder.
- Conexion: si una app no logra cargar, muestra "Reintentando conexion..." y, pasados 15 segundos,
  el error de conexion con boton para reintentar. El chat avisa cuando pierde la conexion y
  reconecta sin limite de intentos.
- Eliminada la prioridad de tickets (ahora es un estado) y la lista de chats directos.
- Dependencias actualizadas a sus ultimas versiones.

## [0.3.0] - 2026-09-27

> Nota: el changelog no tenia entradas entre 0.1.0 y 0.1.7 (varios publishes
> sin registro, package.json se bumpea en cada publish a npm y no siempre hay
> un cambio grande detras de cada patch). Se retoma el registro desde aca.
> La 0.2.0 se salteo por un doble bump accidental antes de este publish, no
> existe como version publicada.

- Project branding: logo del proyecto opcional en el Setup Wizard (paso 1) y
  editable despues en AdminSettings. PNG/JPG/GIF/WebP, maximo 2MB, redimensionado
  automatico a 512px, convertido a WebP.
- Validacion de API Key + dominio: el widget consulta el backend antes de decidir
  que pantalla mostrar. Si la API Key no existe en el servidor, muestra una
  pantalla informativa en vez de asumir que hay que crear un proyecto nuevo. Si la
  API Key es de otro dominio al que fue registrada, bloquea con una pantalla de
  error, nunca intenta el login.
- `locale` ahora acepta `'auto'` (o se puede omitir el prop): detecta el idioma
  del navegador del visitante (ingles/espanol), y recuerda en `localStorage`
  cualquier cambio manual de idioma hecho desde el toggle del propio widget.

## [0.1.0] - 2026-06-09

Initial release.

- Chat en tiempo real via Socket.IO (namespaces por proyecto)
- Tickets: creacion, asignacion, estados, prioridad
- Ordenes: kanban 5 columnas con expand/collapse fullscreen
- Gestion de usuarios con roles (admin)
- Temas: dark-dragon y light-clean con preview en vivo
- Role-based UI: client / agent / admin desde el mismo componente
- i18n: ingles y espanol
- iOS Safari: anti-zoom en inputs, 100dvh fallback, scroll inercial
- Widget animado con soporte de swipe-down en mobile
