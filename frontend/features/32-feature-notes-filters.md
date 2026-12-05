# f32: Filtros y paginacion de Notas (frontend)

Sin cambios de backend: las notas ya estan en memoria (tope 200), todo se filtra, ordena y pagina en el cliente.

## Decisiones del usuario
- Reutilizar la herramienta de filtros compacta compartida que ya usan Ordenes y Wallet (misma barra plegable, mismos
  componentes y estilo, mismo patron de estado), no una nueva.
- Filtros: busqueda en titulo y contenido (insensible a acentos y mayusculas, mismo helper de plegado que Ordenes/Wallet si
  existe), color (solo los colores que existen en las notas del usuario, mas "Sin color"; con muestra del color) y orden:
  mi orden manual (por defecto), mas recientes, mas antiguas, titulo A-Z.
- Paginacion con los tamanos por defecto del resto del widget: 20, 40 y 60 (por defecto 20), mismo selector de tamano y
  mismo control de paginas que Ordenes y Wallet. Cambiar filtro, busqueda u orden vuelve a la pagina 1.
- Arrastre: se desactiva mientras haya busqueda o color activos, o un orden distinto al manual. Un aviso breve indica que
  se quite el filtro para reordenar. El reorden por teclado tambien se desactiva en esas condiciones. Con la vista en orden
  manual y sin filtros, el arrastre funciona como hoy y respeta la pagina visible (reordenar dentro de la pagina mueve en el
  orden global solo entre las notas de esa pagina; documentarlo en la spec y probar la funcion pura que lo calcula).
- Estado vacio con filtros ("Ninguna nota coincide" y boton limpiar filtros) distinto del estado sin notas.
- Contador "N de M notas" visible en la barra de filtros.

## Reglas
- Funciones puras en `lib/` (filtrar, ordenar, paginar, colores presentes, orden global tras reordenar una pagina) con
  pruebas. Estado de los filtros en memoria (store de vista de notas), reseteado en `sessionReset`, sin persistir.
- i18n es y en, atomico, aislamiento f19 (CSS por la cadena, cero rem nuevo fuera del patron, hover solo con hover:hover,
  cero style inline salvo custom properties como `--note-color` en la muestra), iOS, cero em dash.

## Pruebas
Busqueda con acentos, filtro de color incluyendo "Sin color", cada orden, paginacion y cambio de tamano, reset a pagina 1,
desactivacion del arrastre, orden global tras reordenar dentro de una pagina, estado vacio. typecheck, test, build,
audit-css.

## Implementacion (f32)
- `lib/noteView.ts`: `filterNotes`, `sortNotes`, `colorsPresent`, `colorChoices`, `appliedNoteFilterCount`, `canReorderNotes` y
  `reorderWithinPage`. Paginacion con `lib/pagination.ts` (`sliceAt`, `clampPage`). Estado en `store/noteViewStore.ts`
  (memoria, reseteado en `sessionReset`).
- UI: `organisms/NoteFilters.tsx` sobre `FilterBar`, `FilterPanel`, `FilterRow`, `SearchMenu`, `PageSizeMenu`, `SegmentedControl`,
  `StatusPill` (con muestra de color opcional) y `Pagination`, los mismos que Ordenes y Wallet.
- Reorden dentro de una pagina: `reorderWithinPage(allIds, page, pageSize, from, to)` toma las notas de esa pagina (tramo
  contiguo del orden manual), las reubica entre si y las devuelve a los mismos huecos del orden global. Las notas de otras
  paginas no cambian de posicion. Mover al borde de la pagina no cruza a la pagina vecina. `notesApi.moveNoteInPage` envia ese
  orden completo por la cola existente.
- Un orden distinto al manual cuenta como filtro aplicado (insignia) y "Limpiar filtros" vuelve a "Mi orden".
