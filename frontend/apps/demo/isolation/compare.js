// Comparacion de huellas (feature 19 fase 4). Modulo PURO (sin DOM): lo usan la pagina (check.js, contra una pagina limpia cargada
// en un iframe) y el runner de Node (scripts/isolation-run.mjs), asi hay una sola definicion de "igual".
//
// Una diferencia es { path, prop, expected, actual }. `prop` es el nombre de la propiedad calculada, `rect` para la geometria,
// `pseudo:<::before>.<prop>` para pseudo-elementos, `canvas` para el hash del dibujo, o `node` si un nodo falta o sobra.

const EPS = 0.06

/** Variantes de la pagina hostil que llevan el CSS hostil estatico (comparan la huella como `host-css-no-effect`). */
const CSS_VARIANTS = ['all', 'css', 'inter', 'ancestor', 'ancestor-stack', 'overlay', 'js', 'js-capture', 'display-none']

/** Tolerancia de la geometria: exacta sin zoom; con zoom distinto de 1 se admite 1 px (ajuste a pixeles fisicos del navegador). */
export function rectTolerance(expectedZoom, actualZoom) {
  return expectedZoom === 1 && actualZoom === 1 ? EPS : 1
}

/**
 * Compara la huella `actual` contra la de referencia `expected`. Devuelve la lista de diferencias (vacia = identicas).
 * Los nodos se emparejan por ruta; si las rutas no coinciden se reportan como `node`.
 */
export function compareFingerprints(expected, actual) {
  const diffs = []
  if (!expected || !actual) return [{ path: '(huella)', prop: 'node', expected: expected ? 'presente' : 'ausente', actual: actual ? 'presente' : 'ausente' }]
  const tol = rectTolerance(expected.zoom, actual.zoom)
  const byPath = new Map(actual.nodes.map((n) => [n.path, n]))
  const seen = new Set()
  for (const e of expected.nodes) {
    const a = byPath.get(e.path)
    seen.add(e.path)
    if (!a) {
      diffs.push({ path: e.path, prop: 'node', expected: 'presente', actual: 'falta' })
      continue
    }
    for (const prop of Object.keys(e.props)) {
      if (e.props[prop] !== a.props[prop]) diffs.push({ path: e.path, prop, expected: e.props[prop], actual: a.props[prop] })
    }
    for (const ps of Object.keys(e.pseudo || {})) {
      for (const prop of Object.keys(e.pseudo[ps])) {
        const ev = e.pseudo[ps][prop]
        const av = a.pseudo && a.pseudo[ps] ? a.pseudo[ps][prop] : undefined
        if (ev !== av) diffs.push({ path: e.path, prop: `pseudo:${ps}.${prop}`, expected: ev, actual: av })
      }
    }
    for (let i = 0; i < 4; i++) {
      if (Math.abs(e.rect[i] - a.rect[i]) > tol) {
        diffs.push({ path: e.path, prop: 'rect', expected: e.rect.join(','), actual: a.rect.join(',') })
        break
      }
    }
    if (e.canvas !== a.canvas) diffs.push({ path: e.path, prop: 'canvas', expected: e.canvas, actual: a.canvas })
  }
  for (const a of actual.nodes) if (!seen.has(a.path)) diffs.push({ path: a.path, prop: 'node', expected: 'ausente', actual: 'sobra' })
  return diffs
}

/** Resumen corto de una lista de diferencias para mostrar en tablas. */
export function summarizeDiffs(diffs, max = 6) {
  return diffs.slice(0, max).map((d) => `${d.path} ${d.prop}: esperado "${d.expected}" obtenido "${d.actual}"`)
}

function checkOutcome(base, id, applies, diffs, detailOk, detailBad) {
  if (!applies) return { id, ok: true, detail: 'no aplica a esta pagina' }
  if (diffs === null) return { id, ok: null, detail: 'pendiente: la comparacion contra clean.html la hace el runner' }
  return { id, ok: diffs.length === 0, detail: diffs.length === 0 ? detailOk : `${diffs.length} diferencia(s): ${detailBad(diffs)}` }
}

/** Ids de comparacion (huella vs clean.html), segun la pagina. Sirve a la pagina y al runner (que los recalcula con `compare.js`). */
export function comparisonChecks(pageName, hostile, diffs, fpMeta) {
  const detailOk = `huella identica a clean.html (${fpMeta.nodes} nodos del widget, zoom efectivo ${fpMeta.zoom})`
  const bad = (d) => summarizeDiffs(d, 3).join(' | ')
  const cssOn = pageName === 'hostile' && (CSS_VARIANTS.includes(hostile))
  const varsOn = pageName === 'hostile' && (hostile === 'all' || hostile === 'vars')
  return [
    checkOutcome(null, 'host-css-no-effect', cssOn, diffs, detailOk, bad),
    checkOutcome(null, 'host-vars-no-effect', varsOn, diffs, detailOk, bad),
    checkOutcome(null, 'works-with-tailwind-host', pageName === 'host-tailwind', diffs, detailOk, bad),
    checkOutcome(null, 'works-with-plain-host', pageName === 'host-plain', diffs, detailOk, bad),
  ]
}

