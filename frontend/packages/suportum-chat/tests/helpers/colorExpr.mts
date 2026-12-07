// Resuelve expresiones de color simples de un tema para las pruebas de contraste de los estilos del boton (f47): `var(--token)`
// encadenado, hex y `color-mix(in srgb, A p%, B)` anidado (con colores opacos). Nada mas: lo que no entiende devuelve null y la prueba falla
// en vez de pasar en silencio.
import { rgbToHex, hexToRgb } from '../../src/lib/noteColor.ts'
import { asHex, resolveToken } from './themeCss.mts'

type Tokens = Map<string, string>

/** Parte `texto` por las comas de nivel 0 (respeta parentesis). */
function splitTop(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of text) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

/** Cierra el parentesis que abre en `open` y devuelve su contenido. */
function inner(expr: string, open: number): string | null {
  let depth = 0
  for (let i = open; i < expr.length; i++) {
    if (expr[i] === '(') depth++
    else if (expr[i] === ')' && --depth === 0) return expr.slice(open + 1, i)
  }
  return null
}

/** Valor del color como hex de 6 digitos, o null si la expresion no es de las soportadas. */
export function resolveColor(expr: string, tokens: Tokens, depth = 0): string | null {
  const text = expr.trim()
  if (depth > 10) return null
  const hex = asHex(text)
  if (hex) return hex
  const v = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(text)
  if (v) {
    const raw = resolveToken(tokens, v[1])
    return raw === null ? null : resolveColor(raw, tokens, depth + 1)
  }
  if (text.startsWith('color-mix(') && text.endsWith(')')) {
    const body = inner(text, 'color-mix'.length)
    if (body === null) return null
    const args = splitTop(body)
    if (args.length !== 3 || args[0] !== 'in srgb') return null
    const parse = (arg: string): { color: string | null; pct: number | null } => {
      const m = /^(.*?)(?:\s+([0-9.]+)%)?$/.exec(arg.trim())
      return { color: m ? resolveColor(m[1], tokens, depth + 1) : null, pct: m && m[2] !== undefined ? Number(m[2]) : null }
    }
    const a = parse(args[1])
    const b = parse(args[2])
    if (!a.color || !b.color) return null
    const pa = a.pct ?? (b.pct === null ? 50 : 100 - b.pct)
    const ra = hexToRgb(a.color)
    const rb = hexToRgb(b.color)
    if (!ra || !rb) return null
    const mix = (x: number, y: number) => Math.round((x * pa + y * (100 - pa)) / 100)
    return rgbToHex({ r: mix(ra.r, rb.r), g: mix(ra.g, rb.g), b: mix(ra.b, rb.b) })
  }
  return null
}
