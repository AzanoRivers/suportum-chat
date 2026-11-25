// Prueba de mutacion de la sonda del host (feature 19, ronda de revision, M1). La usa `isolation-run.mjs --mutation-test`.
//
// Un verificador solo vale si FALLA cuando algo esta roto. Aqui se rompe a proposito, en una COPIA temporal de la demo ya construida, lo que
// las paginas del host deben aplicar (el CSS hostil, el CSS puro, el CSS de Tailwind) y se exige que el runner falle por pagina con un check
// `host-probe-active` claro. Sin esto, una pagina cuyo CSS no se aplica daba "huella identica" por vacuidad (hallazgo M1).
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MUTATED_CSS = '/* mutado: este CSS se vacio a proposito (prueba de mutacion de la sonda del host) */\n'

/** Todos los archivos `.css` bajo `dir` (recursivo). */
function cssFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) cssFiles(p, out)
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

/**
 * Vacia el CSS del host de cada pagina en la copia `dir` (la demo construida). Devuelve la lista de mutaciones aplicadas:
 * `{ page, what, applied }` (`applied: false` si no se encontro lo que vaciar: la mutacion no se aplico y la prueba no es valida).
 */
export function applyMutations(dir) {
  const applied = []
  const iso = join(dir, 'isolation')

  // hostile.html: el <style id="hostile-css"> inline.
  const hostileFile = join(iso, 'hostile.html')
  const html = readFileSync(hostileFile, 'utf8')
  const emptied = html.replace(/(<style id="hostile-css">)[\s\S]*?(<\/style>)/, '$1$2')
  if (emptied !== html) writeFileSync(hostileFile, emptied)
  applied.push({ page: 'hostile', what: 'CSS hostil (<style id="hostile-css">) vaciado', applied: emptied !== html })

  // host-plain y host-tailwind: sus hojas CSS emitidas por el build.
  let plain = false
  let tailwind = false
  for (const file of cssFiles(dir)) {
    const css = readFileSync(file, 'utf8')
    if (css.includes('Trebuchet MS') && css.includes('#7a1f1f')) { writeFileSync(file, MUTATED_CSS); plain = true }
    else if (/tailwindcss v\d/.test(css) && css.includes('--color-slate-900')) { writeFileSync(file, MUTATED_CSS); tailwind = true }
  }
  applied.push({ page: 'host-plain', what: 'hoja host-plain.css vaciada', applied: plain })
  applied.push({ page: 'host-tailwind', what: 'hoja de Tailwind del host vaciada', applied: tailwind })
  return applied
}

/**
 * Evalua el resultado de la prueba: para cada mutacion debe existir una fila de esa pagina con `host-probe-active` en FAIL, y la pagina
 * limpia (control, sin mutar) debe seguir en PASS. Devuelve `{ ok, lines }`.
 */
export function evaluateMutations(applied, rows) {
  const lines = []
  let ok = true
  const probeOf = (page) => {
    const r = rows.find((row) => row.job.page === page && !row.job.hostile && !row.job.repeat)
    return r ? r.checks.find((c) => c.id === 'host-probe-active') : null
  }
  for (const m of applied) {
    if (!m.applied) { ok = false; lines.push(`NO VALIDA: ${m.page}: ${m.what}: no se encontro el CSS que vaciar en la copia construida`); continue }
    const c = probeOf(m.page)
    if (c && c.ok === false) lines.push(`MUERDE: ${m.page}: ${m.what}: host-probe-active FALLA (${String(c.detail).slice(0, 150)})`)
    else { ok = false; lines.push(`NO MUERDE: ${m.page}: ${m.what}: host-probe-active ${c ? 'PASA' : 'no existe'}, el runner daria PASS con el CSS vacio`) }
  }
  const control = probeOf('clean')
  if (control && control.ok) lines.push('CONTROL: clean (sin mutar): host-probe-active PASA')
  else { ok = false; lines.push('CONTROL ROTO: la pagina limpia sin mutar no pasa host-probe-active') }
  return { ok, lines }
}
