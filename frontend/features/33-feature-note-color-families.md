# f33: Filtro de color de Notas por familias (frontend)

Reemplaza el filtro por hex exacto de f32. Sin cambios de backend: el color de cada nota sigue guardandose como `#rrggbb`
y la familia se calcula en el cliente.

## Problema
Con la rueda cromatica casi cada nota tiene un hex unico: el filtro mostraba una pastilla por nota y no agrupaba
"los amarillos".

## Decision del usuario
Familias por rangos de tono, con contador por familia, mostrando solo las familias presentes, mas "Sin color".

## Clasificacion (funcion pura `noteColorFamily(hex)` en `lib/noteColor.ts` o `lib/noteColorFamily.ts`)
Se convierte `#rrggbb` (sRGB) a OKLCH (L, C, h en grados 0 a 360) con la matriz estandar de OKLab (sin librerias). Reglas,
en este orden:
1. `L >= 0.97` -> `white`. `L <= 0.18` -> `black`. `C < 0.045` -> `gray`. (Los neutros se deciden por luminosidad y croma,
   el tono ya no se percibe.)
2. Por tono h (grados OKLCH): red [5,38), orange [38,75), yellow [75,118), lime [118,142), green [142,172),
   teal [172,208), cyan [208,240), blue [240,282), purple [282,330), pink [330,360) y [0,5).
3. Marron: si cae en orange o yellow con `h < 100` y `L < 0.52`, o en red con `L < 0.42`, la familia es `brown`.
Orden de familias en la barra: red, orange, yellow, lime, green, teal, cyan, blue, purple, pink, brown, white, gray, black.

Tabla de verificacion (todos deben dar la familia indicada, ya probados fuera del repo): #facc15, #ffff00, #fff59d,
#fde047, #eab308, #ffeb3b -> yellow; #fffde7 -> white; #f59e0b, #f97316 -> orange; #ef4444, #b91c1c -> red; #84cc16 -> lime;
#22c55e, #166534 -> green; #14b8a6 -> teal; #06b6d4 -> cyan; #3b82f6, #1e3a8a, #6366f1 -> blue; #a855f7, #d946ef -> purple;
#ec4899, #fbcfe8 -> pink; #92400e, #7f1d1d -> brown; #6b7280, #64748b -> gray; #f5f5f5 -> white; #111111 -> black.
Incluir exactamente esa tabla como pruebas, mas bordes (hex invalido, mayusculas) y que el resultado sea estable.

## Filtro y UI
- El filtro de color pasa a guardar un id de familia (`all`, `none` o una de las 14 familias), no un hex. `normalizeColorFilter`
  acepta solo esos ids; un hex u otro valor cae a `all`. `filterNotes` compara la familia de cada nota con la elegida.
- `colorChoices`: familias presentes con su contador (cuantas notas), mas "Sin color" con contador. Se conserva visible la
  familia elegida aunque ya no tenga notas (para poder quitarla), con contador 0.
- Cada pastilla muestra una muestra de color representativa de la familia (valor fijo por familia, definido en una constante
  hex, pasado por la custom property `--swatch` como ya hace `StatusPill`), su nombre traducido y el contador. En el
  widget angosto puede ir solo con muestra y contador, con el nombre en `aria-label` y tooltip, si el texto no cabe.
- i18n es y en para los 14 nombres de familia.
- Mantener buscando, orden, paginacion, desactivacion de arrastre y reset de pagina como en f32.

## Pruebas
Tabla de clasificacion, filtro por familia (nota amarilla de cualquier tono en `yellow`), contadores, `none`, familia
elegida sin notas, normalizacion de filtros viejos (hex guardado en memoria cae a `all`), `reorder` sigue desactivado con
filtro. typecheck, test, build, audit-css.
