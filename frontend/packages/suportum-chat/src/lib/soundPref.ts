// Preferencia personal "Sonido de mensajes". Solo se guarda el valor apagado: cualquier otra cosa (sin valor, valor raro)
// es el defecto, activo. Logica pura, sin textos.

export const SOUND_OFF = 'off'
export const SOUND_ON = 'on'

/** Lee el valor guardado. Solo un 'off' explicito apaga el sonido. */
export function parseSoundPref(raw: string | null | undefined): boolean {
  return raw !== SOUND_OFF
}

export function serializeSoundPref(enabled: boolean): string {
  return enabled ? SOUND_ON : SOUND_OFF
}
