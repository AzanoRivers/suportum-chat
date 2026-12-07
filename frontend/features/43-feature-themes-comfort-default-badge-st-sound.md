# f43: Temas oscuros mas claros y legibles, marca de tema por defecto y sonido de Stranger Things

Sigue a f42 (`42-feature-cartum-themes.md`). Tres cambios. El usuario decidio que, para Suportum, los fondos de los temas oscuros
de Cartum son demasiado oscuros e incomodos: se aclaran respetando la idea de cada tema, aunque se aparten de los valores de Cartum.
Los temas claros (`light-clean`, `light`, `le-art`) y `crew-dragon` NO se tocan.

## 1. Marca "verificado" en el tema por defecto
- En `ThemeCard`, la tarjeta del tema `DEFAULT_THEME` (hoy Crew Dragon) lleva junto al nombre una marquita tipo insignia de verificado
  (icono Lucide `BadgeCheck`, 14 a 16 px, color de acento del tema vigente de la interfaz via token, no el de la vista previa), distinta
  del check de "seleccionado" (que sigue igual). Si la tarjeta por defecto es tambien la activa, se ven las dos marcas sin romper la fila
  ni desbordar el nombre en movil (2 columnas).
- Accesible: `title` y texto para lector de pantalla "Tema por defecto del chat" / "Chat default theme" (clave i18n nueva, es y en, p. ej.
  `settings.themes.default`). La insignia es decorativa (`aria-hidden`) y el texto accesible va aparte (visualmente oculto o en el
  nombre accesible del radio). Sin hover fuera de `@media (hover: hover)`.
- La decision de cual es el tema por defecto sale de `DEFAULT_THEME` del registro (no codificar `crew-dragon` en el componente). El
  estilo va en el CSS de `theme-card` (cero estilo inline). Prueba: solo la tarjeta del tema por defecto la muestra y las otras no.

## 2. Temas oscuros mas claros y con mejor contraste
Aplica a: `dark`, `cyber-soft`, `matrix`, `cyber-human`, `stranger-things`. `dusk` conserva su fondo (ya es el mas claro y el usuario
lo da como referencia de comodidad), pero si algun texto suyo no llega a los umbrales de abajo se corrige igual. Los claros no se tocan.

Reglas (decididas por el usuario, ya no rige la fidelidad exacta de Cartum en estos temas, si la rige el principio de cada uno):
- Mantener el tono (matiz) de cada tema: bg, surface, elevated y border conservan el mismo matiz HSL de Cartum (tolerancia de 6 grados)
  y una saturacion parecida. Matrix sigue siendo verde fosforo sobre verde muy oscuro, Cyber Human violeta noche, Stranger Things
  indigo nocturno, Dark gris azulado casi neutro, Cyber Soft azul grisaceo. Lo unico que sube es la luminosidad.
- Luminosidad objetivo (HSL, L): `bg` entre 15 % y 19 % (referencia: el de Dusk, 19 %); `surface` 5 a 7 puntos mas que bg; `elevated`
  4 a 6 puntos mas que surface; `border` claramente separado de surface (razon de contraste >= 1.6 contra surface). Si un valor se
  siente mas natural fuera de ese rango por el matiz (por ejemplo Matrix), documenta cual y por que, sin pasar de 22 %.
- Contraste (calculo WCAG sobre los valores resueltos): texto principal sobre bg, surface y elevated >= 7; `--color-text-secondary` y
  `--color-text-muted` sobre surface y elevated >= 4.5 (se aclara el `muted` en el mismo matiz si hace falta; el de Cartum ya no es
  intocable en estos temas); `--color-text-label` >= 4.5 sobre surface; acento sobre bg >= 3.5 y sobre surface >= 3 (se puede aclarar
  levemente el acento en el mismo matiz si el fondo mas claro lo deja bajo; reporta cada cambio con antes y despues); texto sobre
  acento >= 4.5 (para `dark`, el texto sobre `#6366f1` puede ser negro puro o el color que sobrepase, esto elimina la excepcion de `dark`);
  estados de orden y de pago >= 3 sobre surface y distintos entre si (como f42).
- Mantener lo que ya esta bien: el acento (primary de Cartum), accent secundario, danger/success/warning de Cartum se conservan tal cual
  salvo que no lleguen a los umbrales sobre el fondo nuevo; en ese caso se aclaran en el mismo matiz lo minimo y se reporta.
- Los fondos compuestos (`--bg-panel-glass`, `--bg-widget`), overlays, scrim, bordes `subtle/strong`, `--rgb-*`, scrollbar, preview del
  registro (`bg`, `surface`, `accent`, `text`) y `noteSurface` se recalculan coherentes con los fondos nuevos. La prueba de `noteSurface`
  contra el CSS sigue en pie.
- Las pruebas de f42 se actualizan: `themeCartum.test.mts` deja de exigir los valores exactos de bg/surface/surface2/border/muted en los 5
  temas oscuros y pasa a exigir lo de arriba (matiz dentro de tolerancia, luminosidad en rango, border separado), manteniendo la
  exactitud para los 3 claros. `themeContrast.test.mts` sube los umbrales de los 6 oscuros a los de esta seccion y mantiene las
  excepciones solo para los 3 claros (Light y Le'Art, tal como estan). La prueba falla ante una excepcion nueva no registrada.
- Crew Dragon y Light Clean: equivalencia de f35 con `--allow-additions` sigue en 0 diferencias.

## 3. Sonido de Stranger Things al elegir el tema
- Origen: `C:\DevCode\Repositories\04_cartum_cms\cms\public\sounds\st_c1.mp3` (63 KB) y su uso en `cms\lib\hooks\useStrangerThingsSound.ts`
  (solo lectura). Copiar el archivo a `src/assets/st_c1.mp3`.
- Se reproduce una vez cuando el USUARIO selecciona el tema Stranger Things en el selector (clic, toque, Enter, espacio o flechas del
  radiogrupo), en la pantalla del admin y en la personal (el punto comun es `ThemePicker`/`onChange`, o un hook propio como
  `hooks/useThemeSound.ts` con la logica pura en `lib/themeSound.ts`). NO suena al cargar el widget, al leer el tema del storage, al aplicar
  el tema del proyecto, ni al volver a seleccionar el tema que ya esta activo. Mientras suena no se reinicia ni se apila (un solo sonido a
  la vez, como Cartum).
- Respeta la preferencia de sonido del usuario que ya existe (`isChatSoundEnabled()` de `lib/chatAlert.ts`): si el sonido esta apagado, no
  suena. Sin lanzar nunca: si el navegador bloquea la reproduccion o no hay `Audio`, no pasa nada (resultado controlado, `.catch`).
- Empaquetado igual que `chatalert.wav`: loader `dataurl` en `tsup.config.ts` para `.mp3`, la declaracion de tipos del modulo, y todo
  lugar donde hoy se trate `.wav` (plugin o config de Vite del demo, tipos, scripts de aislamiento con su MIME, pruebas). El elemento
  `Audio` se crea en JS cuando hace falta y no se agrega al DOM: la pagina anfitriona no se toca (f19). Sin precarga al montar. Reporta
  cuanto crece el bundle (KB).
- Pruebas: suena solo al elegir Stranger Things (con un `Audio` falso), no al elegir otro tema, no al re-elegir el activo, no con el sonido
  apagado, no se apila, un fallo de `play()` no lanza, y no hay llamada a `Audio` al montar ni al hidratar el tema desde storage o proyecto.

## Reglas
Aislamiento f19 (sin `rem`, sin `@property`, prefijo `suportum-`, nada global, nada en `document.head`/`body`), iOS, cero estilo inline salvo
custom properties, atomico, i18n es y en simetricos, cero em dash, nunca `throw`. Los literales de color solo en `styles/themes/*.css` y
en `lib/themes.ts` (guardian sin ampliar). R5 ok. Sin navegador, sin servidores, sin commit, no correr `isolation-run.mjs`. No tocar backend.

## Verificacion y reporte final (obligatorio)
typecheck, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, equivalencia de f35 (`--allow-additions`, baseline del spec f42), cero
em dash. Reporta: tabla de los 6 oscuros con bg, surface, elevated, border, muted y acento ANTES y DESPUES (hex y L de HSL); cambios de
acento o de estados con su razon de contraste; razones de contraste clave por tema; excepciones; crecimiento del bundle; archivos tocados.
Si el reporte se trunca, escribe primero la tabla y los resultados.
