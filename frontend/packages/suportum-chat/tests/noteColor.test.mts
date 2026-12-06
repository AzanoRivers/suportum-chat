// Color de las notas (f30): hex, HSL, contraste AA y geometria del selector. Funciones puras.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  COLOR_FAMILIES,
  FAMILY_SWATCH,
  INK_DARK,
  INK_LIGHT,
  LIGHTNESS_MAX,
  LIGHTNESS_MIN,
  QUICK_COLORS,
  WCAG_AA_NORMAL,
  blendHex,
  clampHue,
  contrastRatio,
  hexToHsl,
  hslToHex,
  hueToPoint,
  isValidHex,
  lightnessToRatio,
  noteBackground,
  noteColorFamily,
  noteColorVars,
  noteInk,
  noteSurface,
  normalizeHex,
  pickerFromHex,
  pickerKey,
  pickerToHex,
  pointerToHue,
  ratioToLightness,
  relativeLuminance,
  textOnColor,
} from '../src/lib/noteColor.ts'
import { THEMES } from '../src/lib/themes.ts'

test('isValidHex y normalizeHex: solo #rrggbb', () => {
  assert.equal(isValidHex('#ffaa00'), true)
  assert.equal(isValidHex('#FFAA00'), true)
  for (const bad of ['red', '#fff', '#ffaa0', '#ffaa000', '#ffaa00ff', 'ffaa00', 'javascript:alert(1)', 'rgb(1,2,3)', '#gggggg', '', null, undefined, 5]) {
    assert.equal(isValidHex(bad), false, String(bad))
    assert.equal(normalizeHex(bad), null, String(bad))
  }
})

test('normalizeHex pasa a minusculas y tolera espacios de los bordes', () => {
  assert.equal(normalizeHex('#FFAA00'), '#ffaa00')
  assert.equal(normalizeHex('  #AbCdEf '), '#abcdef')
})

test('hslToHex: colores conocidos', () => {
  assert.equal(hslToHex(0, 100, 50), '#ff0000')
  assert.equal(hslToHex(120, 100, 50), '#00ff00')
  assert.equal(hslToHex(240, 100, 50), '#0000ff')
  assert.equal(hslToHex(60, 100, 50), '#ffff00')
  assert.equal(hslToHex(0, 0, 100), '#ffffff')
  assert.equal(hslToHex(0, 0, 0), '#000000')
  assert.equal(hslToHex(0, 0, 50), '#808080')
  // Un tono fuera de rango o no finito se normaliza
  assert.equal(hslToHex(360, 100, 50), '#ff0000')
  assert.equal(hslToHex(-120, 100, 50), '#0000ff')
  assert.equal(hslToHex(Number.NaN, 100, 50), '#ff0000')
})

test('hexToHsl y hslToHex hacen ida y vuelta', () => {
  assert.deepEqual(hexToHsl('#ff0000'), { h: 0, s: 100, l: 50 })
  assert.deepEqual(hexToHsl('#ffffff'), { h: 0, s: 0, l: 100 })
  assert.equal(hexToHsl('rojo'), null)
  for (const hex of ['#ef4444', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899', '#123456']) {
    const hsl = hexToHsl(hex)
    assert.ok(hsl)
    assert.equal(hslToHex(hsl.h, hsl.s, hsl.l), hex)
  }
})

test('luminancia y contraste WCAG en los extremos', () => {
  assert.equal(relativeLuminance('#ffffff'), 1)
  assert.equal(relativeLuminance('#000000'), 0)
  assert.equal(contrastRatio('#ffffff', '#000000'), 21)
  assert.equal(contrastRatio('#000000', '#ffffff'), 21)
  assert.equal(contrastRatio('#777777', '#777777'), 1)
})

test('textOnColor: oscuro sobre claros, claro sobre oscuros (blanco, negro, amarillo, azul)', () => {
  assert.equal(textOnColor('#ffffff'), INK_DARK)
  assert.equal(textOnColor('#000000'), INK_LIGHT)
  assert.equal(textOnColor('#ffff00'), INK_DARK)
  assert.equal(textOnColor('#0000ff'), INK_LIGHT)
  assert.equal(textOnColor('invalido'), INK_LIGHT)
})

test('textOnColor cumple AA (4.5) sobre cualquier color de una muestra completa', () => {
  let worst = Infinity
  for (let r = 0; r <= 255; r += 15) {
    for (let g = 0; g <= 255; g += 15) {
      for (let b = 0; b <= 255; b += 15) {
        const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
        const ratio = contrastRatio(hex, textOnColor(hex))
        worst = Math.min(worst, ratio)
        assert.ok(ratio >= WCAG_AA_NORMAL, `${hex} ${ratio}`)
      }
    }
  }
  assert.ok(worst >= WCAG_AA_NORMAL)
})

test('noteInk cumple AA sobre el fondo suave de cada tema para los colores rapidos y los extremos', () => {
  const colors = [...QUICK_COLORS.map((c) => c.hex), '#ffffff', '#000000', '#ffff00', '#0000ff']
  for (const theme of ['crew-dragon', 'dark-dragon', 'light-clean'] as const) {
    for (const hex of colors) {
      const bg = noteBackground(hex, theme)
      assert.ok(contrastRatio(bg, noteInk(hex, theme)) >= WCAG_AA_NORMAL, `${theme} ${hex}`)
    }
  }
})

test('blendHex mezcla como color-mix en srgb', () => {
  assert.equal(blendHex('#ff0000', '#000000', 0.5), '#800000')
  assert.equal(blendHex('#ff0000', '#0000ff', 0), '#0000ff')
  assert.equal(blendHex('#ff0000', '#0000ff', 1), '#ff0000')
  assert.equal(blendHex('malo', '#123456', 0.3), '#123456')
})

test('noteColorVars: solo con un hex valido; sin color conserva el estilo actual', () => {
  assert.equal(noteColorVars(null, 'crew-dragon'), null)
  assert.equal(noteColorVars('red', 'crew-dragon'), null)
  assert.equal(noteColorVars('url(javascript:1)', 'light-clean'), null)
  const vars = noteColorVars('#FFFF00', 'light-clean')
  assert.deepEqual(vars, { '--note-color': '#ffff00', '--note-ink': INK_DARK, '--note-tint': '30%' })
})

test('noteSurface lee la superficie del registro de temas (el id viejo equivale a crew-dragon)', () => {
  assert.equal(noteSurface('crew-dragon'), THEMES['crew-dragon'].noteSurface)
  assert.equal(noteSurface('dark-dragon'), THEMES['crew-dragon'].noteSurface)
  assert.equal(noteSurface('light-clean'), THEMES['light-clean'].noteSurface)
  assert.equal(noteSurface('crew-dragon'), '#0a1e72')
  assert.equal(noteSurface('light-clean'), '#ffffff')
})

test('noteColorVars con el id viejo da lo mismo que con crew-dragon', () => {
  assert.deepEqual(noteColorVars('#3b82f6', 'dark-dragon'), noteColorVars('#3b82f6', 'crew-dragon'))
})

test('pointerToHue: 0 arriba y crece en sentido horario', () => {
  assert.equal(pointerToHue(0, -10), 0)
  assert.equal(pointerToHue(10, 0), 90)
  assert.equal(pointerToHue(0, 10), 180)
  assert.equal(pointerToHue(-10, 0), 270)
  assert.equal(Math.round(pointerToHue(10, -10)), 45)
  assert.equal(pointerToHue(0, 0), 0)
  assert.equal(pointerToHue(Number.NaN, 4), 0)
})

test('hueToPoint e inversa del puntero coinciden', () => {
  for (const h of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const p = hueToPoint(h, 40)
    assert.equal(Math.round(pointerToHue(p.x - 50, p.y - 50)), h)
  }
  assert.deepEqual(hueToPoint(0, 40), { x: 50, y: 10 })
})

test('luminosidad: la barra va de LIGHTNESS_MIN a LIGHTNESS_MAX y se acota', () => {
  assert.equal(ratioToLightness(0), LIGHTNESS_MIN)
  assert.equal(ratioToLightness(1), LIGHTNESS_MAX)
  assert.equal(ratioToLightness(-3), LIGHTNESS_MIN)
  assert.equal(ratioToLightness(9), LIGHTNESS_MAX)
  assert.equal(ratioToLightness(0.5), (LIGHTNESS_MIN + LIGHTNESS_MAX) / 2)
  assert.equal(lightnessToRatio(LIGHTNESS_MIN), 0)
  assert.equal(lightnessToRatio(LIGHTNESS_MAX), 1)
  assert.equal(lightnessToRatio(999), 1)
})

test('pickerKey: flechas ajustan tono y luminosidad, Mayus acelera, otras teclas no aplican', () => {
  const s = { h: 100, l: 50 }
  assert.deepEqual(pickerKey(s, 'hue', 'ArrowRight', false), { h: 105, l: 50 })
  assert.deepEqual(pickerKey(s, 'hue', 'ArrowLeft', false), { h: 95, l: 50 })
  assert.deepEqual(pickerKey(s, 'hue', 'ArrowUp', true), { h: 130, l: 50 })
  assert.deepEqual(pickerKey({ h: 0, l: 50 }, 'hue', 'ArrowLeft', false), { h: 355, l: 50 })
  assert.deepEqual(pickerKey({ h: 358, l: 50 }, 'hue', 'ArrowRight', false), { h: 3, l: 50 })
  assert.deepEqual(pickerKey(s, 'lightness', 'ArrowUp', false), { h: 100, l: 52 })
  assert.deepEqual(pickerKey(s, 'lightness', 'ArrowDown', true), { h: 100, l: 38 })
  assert.deepEqual(pickerKey({ h: 1, l: LIGHTNESS_MAX }, 'lightness', 'ArrowRight', false), { h: 1, l: LIGHTNESS_MAX })
  assert.deepEqual(pickerKey(s, 'lightness', 'End', false), { h: 100, l: LIGHTNESS_MAX })
  assert.equal(pickerKey(s, 'hue', 'a', false), null)
  assert.equal(pickerKey(s, 'lightness', 'Tab', false), null)
})

test('pickerFromHex y pickerToHex: el selector arranca en el color actual', () => {
  const state = pickerFromHex('#ef4444')
  assert.ok(Math.abs(state.h - 0) < 1 || Math.abs(state.h - 360) < 1)
  assert.equal(pickerFromHex(null).h, 210)
  // Un gris no tiene tono: no salta a rojo
  assert.equal(pickerFromHex('#808080').h, 210)
  // La rueda produce hex validos
  for (let h = 0; h < 360; h += 7) assert.equal(isValidHex(pickerToHex({ h, l: 55 })), true)
})

test('i18n: textos del selector de color y de sus errores en es y en', async () => {
  const { en } = await import('../src/i18n/en.ts')
  const { es } = await import('../src/i18n/es.ts')
  for (const loc of [en, es]) {
    const l = loc as unknown as { notes: { color: Record<string, unknown> }; errors: Record<string, string> }
    for (const key of ['title', 'open', 'done', 'hue', 'lightness', 'quick', 'none']) assert.equal(typeof l.notes.color[key], 'string', key)
    const names = l.notes.color.names as Record<string, string>
    for (const c of QUICK_COLORS) assert.equal(typeof names[c.id], 'string', c.id)
    assert.equal(typeof l.errors.NOTE_COLOR_INVALID, 'string')
  }
})

test('los colores rapidos son hex validos y distintos', () => {
  assert.equal(QUICK_COLORS.length, 8)
  assert.equal(new Set(QUICK_COLORS.map((c) => c.hex)).size, 8)
  for (const c of QUICK_COLORS) assert.equal(isValidHex(c.hex), true, c.id)
})

// ── Familias de color (f33) ────────────────────────────────────────

const FAMILY_TABLE: Record<string, string[]> = {
  yellow: ['#facc15', '#ffff00', '#fff59d', '#fde047', '#eab308', '#ffeb3b'],
  white: ['#fffde7', '#f5f5f5'],
  orange: ['#f59e0b', '#f97316'],
  red: ['#ef4444', '#b91c1c'],
  lime: ['#84cc16'],
  green: ['#22c55e', '#166534'],
  teal: ['#14b8a6'],
  cyan: ['#06b6d4'],
  blue: ['#3b82f6', '#1e3a8a', '#6366f1'],
  purple: ['#a855f7', '#d946ef'],
  pink: ['#ec4899', '#fbcfe8'],
  brown: ['#92400e', '#7f1d1d'],
  gray: ['#6b7280', '#64748b'],
  black: ['#111111'],
}

test('familia de color: tabla de verificacion', () => {
  for (const [family, hexes] of Object.entries(FAMILY_TABLE)) {
    for (const hex of hexes) assert.equal(noteColorFamily(hex), family, `${hex} debe ser ${family}`)
  }
})

test('familia de color: mayusculas, hex invalido y resultado estable', () => {
  assert.equal(noteColorFamily('#FACC15'), 'yellow')
  assert.equal(noteColorFamily(' #FACC15 '), 'yellow')
  assert.equal(noteColorFamily('facc15'), null)
  assert.equal(noteColorFamily('#fff'), null)
  assert.equal(noteColorFamily('#gggggg'), null)
  assert.equal(noteColorFamily(''), null)
  assert.equal(noteColorFamily('#000000'), 'black')
  assert.equal(noteColorFamily('#ffffff'), 'white')
  assert.equal(noteColorFamily('#808080'), 'gray')
  assert.equal(noteColorFamily('#ef4444'), noteColorFamily('#ef4444'))
})

test('familias: 14 ids unicos, cada uno con muestra que cae en su propia familia', () => {
  assert.equal(COLOR_FAMILIES.length, 14)
  assert.equal(new Set(COLOR_FAMILIES).size, 14)
  for (const family of COLOR_FAMILIES) assert.equal(noteColorFamily(FAMILY_SWATCH[family]), family)
})
