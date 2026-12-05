# b29: Color de notas (backend)

## Objetivo
Cada nota puede tener un color elegido libremente (circulo cromatico). Notas existentes quedan sin color.

## Reglas
- Migracion 019: columna `notes.color TEXT` nullable.
- Formato exacto `#RRGGBB` (hex de 6, mayusculas o minusculas, se normaliza a minusculas). Cualquier otro valor 422
  `NOTE_COLOR_INVALID`. `null` o ausente significa sin color y en PATCH/PUT permite quitarlo.
- Entra en crear, editar y en las respuestas de lista y detalle de notas. No cambia el reorden ni el tope de 200.
- No se acepta CSS, nombres de color ni `rgb()`: solo el hex, para evitar inyeccion de estilos.

## Pruebas
Crear con color valido, invalido (`red`, `#fff`, `javascript:`, 8 digitos) 422, editar y quitar, normalizacion a
minusculas, notas viejas con `null`, aislamiento por usuario intacto.
