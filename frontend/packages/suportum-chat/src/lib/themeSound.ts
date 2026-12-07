// Sonido de Stranger Things (f43): suena una vez cuando el USUARIO elige ese tema en el selector. Logica pura y sin assets,
// para probarla con un Audio falso. El archivo y la preferencia de sonido los inyecta `hooks/useThemeSound.ts`. Nunca lanza.
import { THEME_STRANGER_THINGS, type ThemeId } from './themes.ts'

/** Lo minimo que se usa de un `HTMLAudioElement`. */
export interface ThemeAudio {
  play(): Promise<unknown> | unknown
  addEventListener(type: 'ended' | 'error', listener: () => void, options?: { once?: boolean }): void
}

export interface ThemeSoundDeps {
  /** Crea el elemento de audio justo antes de sonar (nunca antes). Null si no hay `Audio` en este entorno. */
  createAudio: () => ThemeAudio | null
  /** Preferencia personal de sonido (`isChatSoundEnabled`). */
  isEnabled: () => boolean
}

export interface ThemeSoundPlayer {
  /** Suena solo si `next` es Stranger Things y cambio respecto de `previous`. Devuelve true si inicio la reproduccion. */
  play(previous: ThemeId, next: ThemeId): Promise<boolean>
  /** Hay un sonido en curso. */
  isPlaying(): boolean
}

/** Elegir `next` estando `previous` activo debe sonar: solo Stranger Things, y no al volver a elegir el tema que ya esta activo. */
export function shouldPlayThemeSound(previous: ThemeId, next: ThemeId): boolean {
  return next === THEME_STRANGER_THINGS && previous !== next
}

export function createThemeSoundPlayer(deps: ThemeSoundDeps): ThemeSoundPlayer {
  let playing = false

  const play = async (previous: ThemeId, next: ThemeId): Promise<boolean> => {
    if (!shouldPlayThemeSound(previous, next)) return false
    // Un solo sonido a la vez: mientras suena no se reinicia ni se apila.
    if (playing || !deps.isEnabled()) return false
    playing = true
    try {
      const audio = deps.createAudio()
      if (!audio) {
        playing = false
        return false
      }
      const done = () => { playing = false }
      audio.addEventListener('ended', done, { once: true })
      audio.addEventListener('error', done, { once: true })
      await audio.play()
      return true
    } catch {
      // El navegador bloqueo la reproduccion o fallo el elemento: no pasa nada.
      playing = false
      return false
    }
  }

  return { play, isPlaying: () => playing }
}
