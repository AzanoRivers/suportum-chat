# f40: La ventana abierta y la barra minimizada siguen la esquina del boton

Sigue a f38 (`lib/buttonPosition.ts`, `useButtonPosition`, `cornerClasses`, `.corner-safe.corner-*`). Hoy el boton y la barra minimizada
ya siguen la esquina elegida, pero la ventana abierta esta fija en `lg:bottom-6 lg:right-6` y las animaciones de entrada, cierre y
minimizado asumen abajo a la derecha. Resultado: con el boton arriba o a la izquierda la ventana abre y colapsa en otra esquina.

## Comportamiento (escritorio, `lg` y mas; en movil la ventana sigue a pantalla completa y el boton ya sigue la esquina)
- Los tres estados comparten la MISMA esquina, la efectiva (`position` de `useButtonPosition`: personal, proyecto, prop, defecto):
  boton cerrado, ventana abierta y barra minimizada. Cambiar la esquina en Ajustes con la ventana abierta la mueve al instante a la
  nueva esquina (sin animacion de viaje, sin romperse; la ventana no se cierra ni pierde su estado).
- Ventana abierta: anclada a la esquina con el mismo margen que el boton y la barra (24 px o la zona segura si es mayor, mismas
  reglas `.corner-safe` / `env(safe-area-inset-*)`). Funcion pura nueva en `lib/buttonPosition.ts` (p. ej. `windowCornerClasses`)
  con las 4 esquinas, con variantes `lg:` para no tocar el modo movil (`fixed inset-0`). En Tailwind las clases deben aparecer
  completas en el codigo fuente (sin armarlas por pedazos).
- Alto: el alto de escritorio es 600 px (`.widget-full-height`) y expandido `min(860px, 90vh)`. En una esquina de arriba o de abajo
  la ventana nunca debe salirse de la pantalla: limitar con `max-height: calc(100dvh - 2 * margen)` (con fallback `100vh`) cuando
  el viewport es bajo. No debe taparse ni recortarse el encabezado de la ventana.
- Animaciones (todas respetan `prefers-reduced-motion` como hoy):
  - Entrada (`widget-enter`) y cierre (`widget-exit`): `transform-origin` en la esquina elegida (hoy `bottom right`).
  - Minimizar (`widget-minimize-exit`) y restaurar (`widget-restore-enter`): la ventana y la barra miden 430 px de ancho y comparten
    esquina, asi que el origen horizontal es `center` y el vertical es `bottom` si la esquina es de abajo o `top` si es de arriba
    (hoy `bottom center`). La barra (`bar-close-exit`, `bar-shrink-enter`, `bar-grow-exit`) ya usa origen izquierdo/derecho:
    revisar que sea coherente con las 4 esquinas.
  - Implementar con clases modificadoras por esquina (p. ej. `.corner-top` / `.corner-left` o `data-corner`), no con estilos inline.
- Con el defecto `bottom-right` TODO queda visualmente identico a hoy (mismas posiciones, tamanos, origenes y animaciones). Es la
  regla principal: no cambiar nada para quien no mueva el boton.
- Buscar otros elementos anclados a `bottom-right` que pertenezcan al widget y queden desalineados (toasts, avisos, lightbox,
  popovers fuera de la ventana, indicadores): `grep` de `bottom-6`, `right-6`, `bottom-right`, `inset`, `fixed` en `src`. Los que
  esten dentro de la ventana no cambian. Si hay alguno fuera, ajustalo a la misma esquina o reportalo.
- Esquina superior: la ventana no debe pegarse a la cabecera fija del sitio anfitrion mas de lo que hoy se pega el boton (mismo
  margen de 24 px). No inventar margenes nuevos por tipo de sitio; reportar solo si algo choca.

## Reglas
Aislamiento f19 (sin rem, sin @property, prefijo suportum-, keyframes con prefijo, hover solo en `@media (hover: hover)`), iOS
(`dvh` con fallback, safe areas, prefijos webkit), cero estilo inline salvo custom properties, atomico, tokens de tema (guardian de
literales de color y equivalencia de f35 con `--allow-additions` deben seguir pasando). Sin navegador, sin servidores, sin commit.
No correr `isolation-run.mjs`.

## Pruebas
`windowCornerClasses` y el modificador de origen por esquina (4 esquinas, `bottom-right` produce exactamente las clases/estilo de
hoy), lectura de fuente de `FloatingWidget` (la ventana usa la esquina efectiva, no clases fijas `lg:bottom-6 lg:right-6`), CSS
(origenes por esquina para entrada, cierre, minimizar y restaurar; max-height con `dvh` y fallback; reduced-motion sigue apagando
las animaciones), cambio de `position` con la ventana abierta cambia el anclaje. typecheck, test, build, `node scripts/audit-css.mjs`,
equivalencia de f35 con `--allow-additions` (con el defecto no debe haber diferencias en lo ya existente).
