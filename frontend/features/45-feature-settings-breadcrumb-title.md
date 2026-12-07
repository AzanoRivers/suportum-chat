# f45: Titulo con ruta en Ajustes ("Ajustes / Roles - NombreDelProyecto")

Ajustes es una micro app con sub micro apps (la cuadricula de `SettingsHub` y sus pantallas: Llave, Apariencia, Identidad, Moneda, Roles,
Integraciones, Cuenta, Zona de peligro, Apariencia personal, Chat, Perfil). Hoy, dentro de cualquiera, la cabecera de la ventana
(`templates/OsShell.tsx`) solo dice "Ajustes - NombreDelProyecto". Debe decir, dentro de una pantalla de Ajustes:
`Ajustes / <Pantalla> - NombreDelProyecto`, por ejemplo "Ajustes / Roles - AzanoLocalTest". En la cuadricula de Ajustes (sin pantalla abierta)
queda como hoy: "Ajustes - NombreDelProyecto". En el inicio y en las demas apps nada cambia.

Nota: f44 (`44-feature-home-title.md`) toca la misma zona de `OsShell.tsx` (el titulo del inicio). Parte del codigo ya modificado por f44.

## Diseno
- Mecanismo generico, igual al de `setBackHandler`/`useBackHandler`: el shell ofrece a la app abierta un `setSubtitle(text | null)` y la app
  (hoy solo `SettingsHub`) lo llama con el nombre de la pantalla abierta, o `null` al volver a la cuadricula y al desmontarse (limpieza
  del efecto). Un hook `hooks/useAppSubtitle.ts` (patron de `useBackHandler`). El texto es el mismo i18n que ya muestra el icono de la
  pantalla (`settings.screens.<id>`), traducido al idioma activo; nunca un literal aparte (R5/i18n). Cuidado con los nombres de
  rol: si alguna pantalla usa nombres de rol personalizados en su etiqueta, el titulo usa la misma etiqueta que el icono.
- El shell guarda el subtitulo en estado propio y lo borra al volver al launcher, al cambiar de app y al cerrar sesion (`goHome`,
  `openApp`, `handleDisconnect`), para que nunca quede un subtitulo de otra app. Las demas apps (Ordenes, Wallet, Notas, Soporte,
  Mensajes) no lo usan y siguen igual.
- Render del titulo: `<main>` + (si hay subtitulo) ` / ` + `<span class="os-title__sub">` + (si hay proyecto) ` - ` + `<span class="os-title__project">`. El
  separador " / " con el color atenuado del proyecto o similar; el subtitulo con peso o color propio, sin alterar la tipografia del
  resto. El nombre del proyecto es lo primero que se recorta (ellipsis) si no cabe; el subtitulo se recorta antes que el titulo principal.
  Debe verse bien en movil y en la ventana estrecha (revisa el CSS de `.os-title`). Cero estilo inline, tokens de tema, sin `rem`.
- Accesibilidad: el titulo completo es un texto normal (lectores de pantalla lo leen en orden); sin atributos raros. La animacion de
  deslizamiento entre cuadricula y pantalla ya existe; el cambio de titulo puede ser instantaneo o con la transicion de opacidad ya
  usada por el widget (respeta `prefers-reduced-motion`).
- El boton de atras de la cabecera sigue igual (vuelve a la cuadricula y luego al home).

## Reglas
Aislamiento f19 (sin `rem`, sin `@property`, prefijo `suportum-`), iOS, cero estilo inline salvo custom properties, atomico, tokens de tema
(guardian de literales sin ampliar, equivalencia de f35 con `--allow-additions` contra la linea base
`C:\Users\andro\AppData\Local\Temp\claude\92d0f3b97db98cb8\e6744437-62b8-4d38-8e4a-e5407c7b104f\scratchpad\baseline.css`), i18n es y en completos si se
agrega alguna clave, sin em dash, nunca `throw`. Sin navegador, sin servidores, sin commit. No correr `isolation-run.mjs`.

## Pruebas
Funcion pura para armar las partes del titulo (principal, subtitulo, proyecto) con casos: home, app sin subtitulo, Ajustes en cuadricula,
Ajustes con pantalla, sin nombre de proyecto, subtitulo nulo o vacio; hook `useAppSubtitle` (publica y limpia al desmontar y al volver);
lectura de fuente de `OsShell` (limpia el subtitulo en `goHome`, `openApp` y `handleDisconnect`) y de `SettingsHub` (publica la etiqueta
de la pantalla abierta y `null` en la cuadricula). typecheck, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, equivalencia de f35.

## Reporte final
Archivos tocados, resultado de cada comando, decisiones. Si el reporte se trunca, escribe primero los resultados de comandos.
