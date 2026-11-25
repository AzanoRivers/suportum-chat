// HUELLA del widget (feature 19 fase 4): recorre TODOS los elementos del shadow root del widget y, con getComputedStyle, registra
// un conjunto fijo de propiedades mas la geometria. Es la unica fuente de verdad de "el widget se ve igual": la pagina limpia
// produce la huella de referencia y cada pagina hostil / host debe producir la misma.
//
// NORMALIZACION de la geometria (documentada tambien en el spec):
//   - Los rectangulos se expresan RELATIVOS al ancla del widget: el primer elemento `position: fixed` del shadow (el panel o el
//     boton). La posicion absoluta en la pagina no cuenta: una pagina hostil puede mover el host en el flujo.
//   - Se dividen por el factor de zoom efectivo (`html { zoom: 1.5 }` escala todo el contenido, tambien el del shadow; el factor
//     se mide como ancho del ancla dividido por su `width` calculado). Sin zoom el factor es 1 y no se altera nada.
//   - Solo los descendientes del ancla llevan posicion: los ancestros (raiz del widget, contenedor del tema, <style>) viven en el
//     flujo de la pagina host y pueden moverse, de ellos solo se compara el tamano. Un cuadro de tamano 0x0 se normaliza a [0,0,0,0].
//   - Se redondea a 1 decimal. `compare.js` tolera 1 px de diferencia solo cuando el factor de zoom es distinto de 1 (el
//     ajuste de pixeles fisicos del navegador introduce medio pixel de ruido).
// Los valores de getComputedStyle NO se normalizan: un valor distinto es una fuga real.

export const PROPS = [
  'display', 'position', 'width', 'height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing',
  'text-align', 'direction', 'text-transform', 'text-indent', 'white-space',
  'color', 'background-color', 'background-image', 'opacity', 'visibility', 'z-index', 'box-sizing', 'overflow-x', 'overflow-y',
  'transform', 'box-shadow', 'filter', 'backdrop-filter', 'animation-name', 'transition-property', 'cursor', 'outline-width',
  'outline-style', 'outline-color', 'border-top-left-radius', 'pointer-events', 'zoom', 'content',
]

/** Pseudo-elementos que tambien se miden (el reset del widget y los de la pagina hostil apuntan a ellos). */
const PSEUDOS = ['::before', '::after']
const PSEUDO_PROPS = ['content', 'display', 'color', 'width', 'height', 'position']

/** cyrb53: hash de 53 bits, suficiente para identificar una huella. Devuelve 14 hex. */
export function hashString(str) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}

const round = (n) => Math.round(n * 10) / 10

function classOf(el) {
  const c = el.getAttribute('class')
  return c ? '.' + c.trim().split(/\s+/).slice(0, 4).join('.').slice(0, 70) : ''
}

/** Todos los elementos del arbol (shadow roots anidados incluidos), en orden de documento, con su ruta estable. */
function walk(root, prefix, out) {
  let i = 0
  for (const el of root.children) {
    const path = `${prefix}/${el.tagName.toLowerCase()}[${i}]${classOf(el)}`
    out.push({ el, path })
    walk(el, path, out)
    if (el.shadowRoot) walk(el.shadowRoot, path + '#shadow', out)
    i++
  }
}

export function collectElements(shadow) {
  const out = []
  walk(shadow, '', out)
  return out
}

function readProps(cs, names) {
  const o = {}
  for (const p of names) o[p] = cs.getPropertyValue(p)
  return o
}

/** Hash del contenido de un canvas (el desafio del captcha). Si el canvas esta contaminado o no se puede leer, 'unreadable'. */
function canvasHash(canvas) {
  try {
    return hashString(canvas.toDataURL('image/png'))
  } catch {
    return 'unreadable'
  }
}

/**
 * Huella del shadow root `shadow`. Devuelve { zoom, anchor, nodes: [{ path, props, pseudo, rect, canvas? }], hash }.
 * `rect` = [x, y, w, h] normalizado (ver el comentario de cabecera).
 */
export function fingerprintShadow(shadow) {
  const items = collectElements(shadow)
  const measured = items.map(({ el, path }) => ({ el, path, cs: getComputedStyle(el), r: el.getBoundingClientRect() }))
  const anchor = measured.find((m) => m.cs.position === 'fixed') || null
  let zoom = 1
  if (anchor) {
    const w = parseFloat(anchor.cs.width)
    if (Number.isFinite(w) && w > 20 && anchor.r.width > 0) zoom = round(anchor.r.width / w)
  }
  const ax = anchor ? anchor.r.left : 0
  const ay = anchor ? anchor.r.top : 0
  const nodes = measured.map(({ el, path, cs, r }) => {
    // Solo los descendientes del ancla tienen una posicion con sentido relativa a ella. Los ancestros (la raiz del widget, el
    // contenedor del tema, el <style>) viven en el flujo de la pagina host y pueden moverse: de ellos solo cuenta el tamano.
    // Un cuadro sin tamano (defs, stop, elementos no renderizados) tampoco tiene posicion util.
    const inAnchor = anchor !== null && (path === anchor.path || path.startsWith(anchor.path + '/'))
    const empty = r.width === 0 && r.height === 0
    const rect = empty
      ? [0, 0, 0, 0]
      : [inAnchor ? round((r.left - ax) / zoom) : 0, inAnchor ? round((r.top - ay) / zoom) : 0, round(r.width / zoom), round(r.height / zoom)]
    const node = {
      path,
      props: readProps(cs, PROPS),
      rect,
    }
    const pseudo = {}
    for (const ps of PSEUDOS) pseudo[ps] = readProps(getComputedStyle(el, ps), PSEUDO_PROPS)
    node.pseudo = pseudo
    if (el.tagName === 'CANVAS') node.canvas = canvasHash(el)
    return node
  })
  const body = JSON.stringify({ zoom, nodes })
  return { zoom, anchor: anchor ? anchor.path : null, nodes, hash: hashString(body) }
}

const HOST_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'NOSCRIPT', 'SUPORTUM-CHAT-HOST'])
const HOST_SKIP_IDS = new Set(['isolation-report', 'isolation-baseline'])

/**
 * Huella de la PAGINA host (todo lo que no es el widget ni el informe): estilos calculados y geometria absoluta de html, body y
 * cada elemento. Se toma antes de montar y despues de interactuar: si el widget altera la pagina, alguna cambia.
 */
export function fingerprintHostPage() {
  const nodes = []
  const visit = (el, path) => {
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    nodes.push({ path, id: el.id || '', props: readProps(cs, PROPS), rect: [round(r.left), round(r.top + 0), round(r.width), round(r.height)] })
    let i = 0
    for (const child of el.children) {
      if (HOST_SKIP_TAGS.has(child.tagName) || HOST_SKIP_IDS.has(child.id)) continue
      visit(child, `${path}/${child.tagName.toLowerCase()}[${i}]${classOf(child)}`)
      i++
    }
  }
  visit(document.documentElement, 'html')
  const body = JSON.stringify(nodes)
  return { nodes, hash: hashString(body) }
}
