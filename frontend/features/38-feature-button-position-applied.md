# f38: Posicion del boton de chat: default del proyecto y eleccion personal

Contrato backend: `backend/features/33-feature-public-button-position.md` (`GET /setup/branding` devuelve `position`).
Misma arquitectura que f37 (`lib/brandingStore.ts`, `useProjectBrandingPublic`, `useButtonLabel`, `lib/buttonLabel.ts`): leela y
reutiliza el patron.

## Comportamiento
- La posicion que el admin guarda en Ajustes (Estilo) es el DEFECTO del proyecto para todos.
- Cada usuario (cliente, agente, y tambien cualquier visitante del dispositivo) puede elegir su propia esquina en SU dispositivo.
  Se guarda solo en el almacenamiento propio del widget (`suportum:position` via `safeStorage`, respeta `persist={false}`;
  agregar la clave a `STORAGE_KEYS`, escribir solo cuando el usuario cambia, nada en el servidor).
- Precedencia de la esquina del boton: 1) eleccion personal guardada en este dispositivo; 2) posicion del proyecto
  (`position` de `/setup/branding`); 3) prop `position` del sitio; 4) `bottom-right`. Funcion pura `resolvePosition` con pruebas
  (valores invalidos o vacios cuentan como "no hay"; validar contra las 4 esquinas, `normalize` en minusculas). Documentar en
  README es y en (el valor del admin manda sobre la prop, igual que la etiqueta; la eleccion personal manda sobre ambos).
- El boton se lee antes del login: la eleccion personal se lee de forma sincrona del almacenamiento (sin esperar red); la del
  proyecto viene de la marca.
- Sin saltos de esquina: si no hay eleccion personal, el boton espera a que la marca resuelva (fallo o tope de 1500 ms,
  `BRANDING_WAIT_MS` de f37) antes de mostrarse, para no aparecer en una esquina y moverse a otra. Con eleccion personal se muestra de
  inmediato. Un fallo de red cae a prop o defecto, nunca rompe el boton.
- La barra minimizada de escritorio (hoy fija en `bottom-6 right-6`, ver `FloatingWidget`/`OsShell`) pasa a seguir la misma
  esquina que el boton. Revisa tambien donde se ancla la ventana abierta del chat: si hoy depende de `position`, que siga
  funcionando bien en las 4 esquinas; si esta fija, dejala como esta y reportalo (no la rediseñes). Cuidar movil/iOS (safe areas),
  `prefers-reduced-motion` y las animaciones de entrada/salida que hoy asumen abajo a la derecha (que no se vean rotas en otras
  esquinas).
- En vivo: al guardar el admin la posicion del proyecto, actualizar la cache de marca (mismo mecanismo de f37: `setCachedBranding`
  o equivalente). Al cambiar la eleccion personal, el boton se mueve al instante.

## Ajustes
- Admin (`AppearanceForm`, bajo el separador "Admin"): el selector actual (`PositionPicker`) sigue, pero su texto de ayuda y titulo
  dejan claro que es la POSICION POR DEFECTO del chat para todos ("Posición por Defecto del Botón de Chat", en: "Default Chat
  Button Position"; ayuda: quien no elija otra la ve aqui; cada usuario puede cambiarla en su dispositivo).
- Cliente y agente (`PersonalAppearanceScreen`): nuevo campo "Posición del Botón de Chat" (en: "Chat Button Position") con el mismo
  `PositionPicker`, con valor inicial la efectiva actual. Un boton/enlace "Usar la del proyecto" (en: "Use the project default") que
  borra la eleccion personal y vuelve al defecto; se ve apagado o deshabilitado si no hay eleccion personal. Mostrar cual es el
  defecto del proyecto (por ejemplo una insignia "Por defecto" sobre la esquina del proyecto en el selector, o texto de ayuda) sin
  ensuciar el selector. Se aplica al instante, sin boton Guardar, como el resto de preferencias personales.
- El admin NO ve campo personal (su selector ya es el defecto); si un dispositivo tiene eleccion personal guardada, vale tambien para
  el admin ahi (no hay logica por rol en el boton, que se muestra antes del login).
- Textos es y en completos, sin em dash. Title Case en espanol en etiquetas de campo, como el resto de Estilo.

## Reglas
Aislamiento f19 (sin rem, sin @property, prefijo suportum-, almacenamiento solo suportum:*), iOS, cero estilo inline salvo custom
properties, atomico, tokens de tema (el guardian de literales de color y la equivalencia de f35 con `--allow-additions` deben
seguir pasando). Sin navegador, sin servidores, sin commit.

## Pruebas
`resolvePosition` (todas las combinaciones de precedencia, invalidos), lectura/escritura/borrado de la eleccion personal con
`persist` apagado, `parseBranding` con `position`, cache en vivo, claves es/en completas, pantalla personal con el campo y el boton de
restablecer (por lectura de fuente como en f36), pantalla admin con el titulo nuevo. typecheck, test, build, audit-css, equivalencia.
