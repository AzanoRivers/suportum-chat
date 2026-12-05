# f30: Color de notas con circulo cromatico (frontend)

Contrato backend: `backend/features/29-feature-note-color.md` (campo `color` hex `#rrggbb` o null).

## UI
- Selector en `NoteEditor`: circulo cromatico (rueda de tono, saturacion fija alta o control propio) mas control de
  luminosidad, y una fila de ~8 colores rapidos mas boton "Sin color". Vista previa en vivo. Implementado con Pointer
  Events propios (sin librerias), accesible por teclado (flechas ajustan tono y luminosidad) y tactil, sin lag en iOS.
- El color se aplica a la tarjeta (`NoteCard`) y al editor: fondo suave y borde/acento con el color, via custom property
  `--note-color` (unica excepcion permitida de style) y `color-mix`/`var()` en el CSS. El texto elige claro u oscuro con
  contraste minimo WCAG AA calculado en una funcion pura (`lib/noteColor.ts`: hex valido, normalizar, luminancia,
  texto sobre color, conversion HSL a hex).
- Notas sin color conservan el estilo actual. Guardado optimista, error con `FeedbackBanner`.
- Reglas de aislamiento de f19, iOS, atomico, i18n es y en.

## Pruebas
`noteColor.test.mts`: validacion de hex, normalizacion, HSL a hex, contraste AA para extremos (blanco, negro, amarillo,
azul), `audit-css`, `pnpm test`, typecheck, build.
