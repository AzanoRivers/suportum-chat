import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Ban } from 'lucide-react'
import { useI18n } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import {
  LIGHTNESS_MAX,
  LIGHTNESS_MIN,
  QUICK_COLORS,
  WHEEL_SATURATION,
  hueToPoint,
  lightnessToRatio,
  noteColorVars,
  pickerFromHex,
  pickerKey,
  pickerToHex,
  pointerToHue,
  ratioToLightness,
  type PickerState,
  type PickerTarget,
} from '../lib/noteColor'

interface NoteColorPickerProps {
  /** Color actual (`#rrggbb`) o null si la nota no tiene. */
  value: string | null
  onChange: (color: string | null) => void
  disabled?: boolean
}

// Radio (en % del lado) donde el indicador recorre el anillo de la rueda: el anillo va del 55% al 100% del radio.
const THUMB_RADIUS = 38.75
// Dentro del hueco del anillo (donde va la vista previa) un toque no cambia el tono.
const HOLE_RATIO = 0.5

// Selector de color de una nota: circulo cromatico (rueda de tono con saturacion fija alta), barra de luminosidad, ~8 colores
// rapidos y "Sin color". Pointer Events propios (puntero capturado: un arrastre sigue aunque el dedo salga de la rueda), sin
// librerias y sin retardo en iOS (touch-action: none solo en la rueda y la barra). Teclado: las flechas ajustan el tono en la rueda
// y la luminosidad en la barra (Mayus acelera). La vista previa en vivo es el circulo del centro y la propia nota.
export function NoteColorPicker({ value, onChange, disabled = false }: NoteColorPickerProps) {
  const { t } = useI18n()
  const { theme } = useTheme()
  const [state, setState] = useState<PickerState>(() => pickerFromHex(value))
  // Ultimo estado aplicado: los eventos de puntero llegan mas rapido que los renders.
  const latest = useRef<PickerState>(state)
  const dragging = useRef<PickerTarget | null>(null)
  const wheelRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)

  // Un color que llega de fuera (colores rapidos, Sin color) mueve la rueda. El propio arrastre no entra aqui: su hex ya coincide.
  useEffect(() => {
    if (value === null) return
    if (value === pickerToHex(latest.current)) return
    const next = pickerFromHex(value)
    latest.current = next
    setState(next)
  }, [value])

  const apply = (next: PickerState) => {
    latest.current = next
    setState(next)
    onChange(pickerToHex(next))
  }

  const setHueFromPointer = (e: ReactPointerEvent<HTMLElement>, requireRing: boolean) => {
    const el = wheelRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width === 0) return
    const dx = e.clientX - (rect.left + rect.width / 2)
    const dy = e.clientY - (rect.top + rect.height / 2)
    if (requireRing && Math.hypot(dx, dy) < (rect.width / 2) * HOLE_RATIO) return
    apply({ ...latest.current, h: pointerToHue(dx, dy) })
  }

  const setLightnessFromPointer = (e: ReactPointerEvent<HTMLElement>) => {
    const el = barRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width === 0) return
    apply({ ...latest.current, l: ratioToLightness((e.clientX - rect.left) / rect.width) })
  }

  const capture = (e: ReactPointerEvent<HTMLElement>, target: PickerTarget) => {
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return false
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Sin captura el arrastre solo sigue dentro del elemento: no es un fallo.
    }
    dragging.current = target
    e.currentTarget.focus({ preventScroll: true })
    return true
  }

  const release = (e: ReactPointerEvent<HTMLElement>) => {
    dragging.current = null
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Ya liberado
    }
  }

  const onKey = (target: PickerTarget) => (e: KeyboardEvent<HTMLElement>) => {
    if (disabled) return
    const next = pickerKey(latest.current, target, e.key, e.shiftKey)
    if (next === null) return
    e.preventDefault()
    apply(next)
  }

  const hex = value === null ? null : pickerToHex(state)
  const thumb = hueToPoint(state.h, THUMB_RADIUS)
  const preview = value === null ? null : noteColorVars(value, theme)
  // Todo el estado visual del selector viaja como custom properties (nada de estilos directos).
  const vars = {
    '--picker-hue': String(Math.round(state.h * 100) / 100),
    '--picker-sat': `${WHEEL_SATURATION}%`,
    '--picker-light': `${Math.round(state.l)}%`,
    '--picker-lmin': `${LIGHTNESS_MIN}%`,
    '--picker-lmax': `${LIGHTNESS_MAX}%`,
    '--thumb-x': `${thumb.x}%`,
    '--thumb-y': `${thumb.y}%`,
    '--bar-pos': `${lightnessToRatio(state.l) * 100}%`,
    ...(preview ?? {}),
  } as CSSProperties

  const quickName = (id: string) => t(`notes.color.names.${id}`)

  return (
    <div className="color-picker" style={vars} role="group" aria-label={t('notes.color.title')}>
      <div
        ref={wheelRef}
        className={['color-wheel', disabled ? 'color-wheel--disabled' : '', value === null ? 'color-wheel--empty' : ''].filter(Boolean).join(' ')}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={t('notes.color.hue')}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(state.h) % 360}
        aria-valuetext={`${Math.round(state.h) % 360}°`}
        aria-disabled={disabled || undefined}
        onPointerDown={(e) => { if (capture(e, 'hue')) setHueFromPointer(e, true) }}
        onPointerMove={(e) => { if (dragging.current === 'hue') setHueFromPointer(e, false) }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={() => { dragging.current = null }}
        onKeyDown={onKey('hue')}
      >
        <span className="color-wheel__thumb" aria-hidden="true" />
        <span className="color-wheel__preview" aria-hidden="true">
          {value === null ? <Ban size={18} strokeWidth={1.75} /> : <span className="color-wheel__sample">Aa</span>}
        </span>
      </div>

      <div
        ref={barRef}
        className={['color-bar', disabled ? 'color-bar--disabled' : ''].filter(Boolean).join(' ')}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={t('notes.color.lightness')}
        aria-valuemin={LIGHTNESS_MIN}
        aria-valuemax={LIGHTNESS_MAX}
        aria-valuenow={Math.round(state.l)}
        aria-valuetext={`${Math.round(state.l)}%`}
        aria-disabled={disabled || undefined}
        onPointerDown={(e) => { if (capture(e, 'lightness')) setLightnessFromPointer(e) }}
        onPointerMove={(e) => { if (dragging.current === 'lightness') setLightnessFromPointer(e) }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={() => { dragging.current = null }}
        onKeyDown={onKey('lightness')}
      >
        <span className="color-bar__thumb" aria-hidden="true" />
      </div>

      <div className="color-quick" role="group" aria-label={t('notes.color.quick')}>
        {QUICK_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="color-quick__swatch"
            style={{ '--swatch': c.hex } as CSSProperties}
            aria-label={quickName(c.id)}
            title={quickName(c.id)}
            aria-pressed={hex !== null && value === c.hex}
            disabled={disabled}
            onClick={() => onChange(c.hex)}
          />
        ))}
        <button
          type="button"
          className="notes-btn color-quick__none"
          aria-pressed={value === null}
          disabled={disabled || value === null}
          onClick={() => onChange(null)}
        >
          <Ban size={16} aria-hidden="true" />
          <span>{t('notes.color.none')}</span>
        </button>
      </div>
    </div>
  )
}
