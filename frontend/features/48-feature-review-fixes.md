# f48: Correcciones de la revision amplia (marca por clave, cache de fallos, tema personal, CSS iOS)

Origen: revision amplia de solo lectura del rango `f615fed~1..HEAD`. Los hallazgos estan confirmados leyendo el codigo; verifica cada uno al empezar (si alguno
ya no aplica, dilo). Contrato backend: `backend/features/39-feature-review-fixes.md` (otro agente en paralelo; no toques backend). Lee `.claude/CHECKPOINTS.md`.

## 1. Marca por proyecto (MEDIA, par del backend)
`GET /setup/branding` pasa a recibir la clave publica del proyecto (con el mismo mecanismo que ya usan las demas llamadas publicas del widget, revisa
`lib/api.ts`/`lib/config.ts` y como la mandan login y registro). `lib/brandingStore.ts`: la cache, la peticion en vuelo y los `setCachedX` se indexan por
`apiUrl` Y clave (dos widgets de proyectos distintos en una misma pagina no comparten marca). Sin clave (instalaciones viejas) se comporta como hoy. Pruebas.
Ojo: `useProjectSettings` y los hooks de marca hoy llaman con `apiUrl`; ajusta las firmas con el menor cambio posible.

## 2. La cache de marca no debe guardar fallos (MEDIA)
`lib/brandingStore.ts` (alrededor de `settle(EMPTY_BRANDING)`): un error de red, un 429 o un 5xx hoy se cachea para siempre y `isBrandingReady` pasa a verdadero con marca
vacia, sin reintento hasta recargar. Arreglo: un fallo NO se cachea como si fuera la marca (o se cachea con un TTL corto de unos 15 s con reintento al siguiente uso);
no cachear si la respuesta no es `ok`. El boton sigue sin quedar bloqueado (el tope `BRANDING_WAIT_MS` se conserva). Un 200 valido se cachea como hoy. Pruebas del
store con una respuesta fallida seguida de una buena.

## 3. Lectura obsoleta del tema personal (BAJA)
`hooks/useSessionVerifier.ts` y `lib/personalTheme.ts`: solo se protege contra un guardado en curso (`pending > 0`); un `GET /auth/me` iniciado antes de un guardado
y resuelto despues pisa el tema nuevo con el viejo, y `confirmed`/`latest`/`pending` son estado de modulo compartido entre sesiones y usuarios. Arreglo: un contador de
version que se incrementa en cada guardado local y se compara cuando llega el `/me` (si cambio, se descarta esa lectura de preferencias), y el estado se reinicia al
cerrar sesion o cambiar de usuario. Pruebas.

## 4. Las flechas del selector guardan en cada pulsacion (BAJA)
`organisms/ThemePicker.tsx`: barrer los 10 temas con las flechas dispara hasta 10 `PATCH /auth/me/preferences` y consume el limite de 30 por minuto. Arreglo: la
seleccion se aplica al instante en pantalla (vista previa) pero el guardado en la cuenta se hace con debounce (unos 400 ms, gana el ultimo, y se vacia al desmontar o
al cambiar de pantalla sin perder el ultimo valor), y el clic o toque guarda sin esperar. El sonido de Stranger Things sigue sonando solo al elegirlo y no mas de una vez
por seleccion. Revisa que ButtonStylePicker no tenga el mismo problema (el estilo personal es local, sin servidor: solo confirma). Pruebas.

## 5. Rendimiento y recorte en Safari (MEDIA/BAJA, solo CSS)
`styles/templates/chat-button-styles.css`: (a) `hex` (~linea 206) y `bubble` (~linea 302) llevan `filter: drop-shadow` en el mismo elemento que anima un hijo o a si
mismo; Safari vuelve a rasterizar el filtro en cada cuadro. Mueve la sombra a un contenedor estatico (envoltorio) que no se anime, sin cambiar el aspecto. (b) `.cbs__fx`
(glass, radar) con `overflow: hidden`, `border-radius` y un hijo animado puede no recortar bien en Safari: agrega `isolation: isolate` (y `-webkit-mask-image` solo si hace
falta, con el prefijo). El estilo `beacon` no se toca: equivalencia de f35 con `--allow-additions` contra
`C:\Users\andro\AppData\Local\Temp\claude\92d0f3b97db98cb8\e6744437-62b8-4d38-8e4a-e5407c7b104f\scratchpad\baseline.css` con cero diferencias.

## Fuera de alcance
Dividir archivos grandes, el registro generico de claves de ajustes, mover `BRANDING_WAIT_MS` de lugar, cargar el mp3 de forma perezosa, y la accesibilidad de
`ButtonStylePicker` y `ThemeGlobalDialog` (solo anota si ves algo). Aislamiento f19 intacto, cero em dash, cero estilo inline salvo custom properties, nunca `throw`, i18n
es y en simetricos si agregas claves. Sin navegador, sin servidores, sin commit, no correr `isolation-run.mjs`.

## Verificacion y reporte
typecheck, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, equivalencia de f35 (`node scripts/theme-equivalence.mjs --baseline "<ruta de arriba>" --theme all
--allow-additions`). Reporte con resultados de comandos primero, archivos tocados y decisiones. Si se trunca, escribe primero los resultados de comandos.
