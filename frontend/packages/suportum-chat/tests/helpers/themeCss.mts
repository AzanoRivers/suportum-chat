// Lectura de los archivos de tema para las pruebas: tokens declarados, resolucion de var() y color en Lab (distancia entre tonos).
import { join } from 'node:path'
import { STYLES_DIR, readCss, stripComments } from './css.mts'

/** Custom properties declaradas (nombre a ultimo valor) en el archivo del tema, con espacios normalizados. */
export function themeTokens(id: string): Map<string, string> {
  const out = new Map<string, string>()
  const src = stripComments(readCss(join(STYLES_DIR, 'themes', `${id}.css`)))
  const re = /(--[a-z0-9-]+)\s*:\s*([^;{}]+);/gi
  for (let m = re.exec(src); m; m = re.exec(src)) out.set(m[1], m[2].replace(/\s+/g, ' ').trim())
  return out
}

/** Valor de un token con los `var(--x)` resueltos dentro del mismo archivo de tema. Null si no existe o hay un ciclo. */
export function resolveToken(tokens: Map<string, string>, name: string, depth = 0): string | null {
  const raw = tokens.get(name)
  if (raw === undefined || depth > 8) return null
  const whole = /^var\((--[a-z0-9-]+)\)$/.exec(raw)
  if (whole) return resolveToken(tokens, whole[1], depth + 1)
  return raw
}

/** Hex en minusculas de 6 digitos, o null si el valor no es un hex simple. */
export function asHex(value: string | null): string | null {
  return value !== null && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : null
}

function channel(v: number): number {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** Color CIE Lab (D65) de un hex de 6 digitos. */
export function toLab(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  const r = channel((n >> 16) & 255)
  const g = channel((n >> 8) & 255)
  const b = channel(n & 255)
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** Distancia entre dos tonos (CIE76). Alrededor de 2 apenas se nota, desde 15 se ven como colores distintos a simple vista. */
export function deltaE(a: string, b: string): number {
  const p = toLab(a)
  const q = toLab(b)
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

/** HSL de un hex de 6 digitos: matiz en grados, saturacion y luminosidad en porcentaje (0 a 100). */
export function toHsl(hex: string): { h: number; s: number; l: number } {
  const n = parseInt(hex.slice(1), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l: l * 100 }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h *= 60
  return { h, s: s * 100, l: l * 100 }
}

/** Distancia angular entre dos matices, en grados (0 a 180). */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/** Hex del `rgba(r, g, b, a)` de un token compuesto sobre un fondo opaco. Null si el valor no es un rgba simple. */
export function compositeOver(rgba: string | null, backdrop: string): string | null {
  const m = rgba === null ? null : /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\s*\)$/.exec(rgba)
  if (!m) return null
  const a = Number(m[4])
  const bd = parseInt(backdrop.slice(1), 16)
  const mixed = [Number(m[1]), Number(m[2]), Number(m[3])].map((v, i) => Math.round(v * a + (((bd >> (16 - 8 * i)) & 255) * (1 - a))))
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}
