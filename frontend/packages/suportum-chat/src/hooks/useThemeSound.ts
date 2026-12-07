import { useCallback } from 'react'
import themeSoundUrl from '../assets/st_c1.mp3'
import { isChatSoundEnabled } from '../lib/chatAlert'
import { createThemeSoundPlayer } from '../lib/themeSound'
import type { ThemeId } from '../lib/themes'

// Un solo reproductor por modulo: el admin y la pantalla personal comparten el "un sonido a la vez". No crea ningun `Audio` hasta
// que alguien elige Stranger Things (sin precarga, sin tocar el DOM de la pagina anfitriona).
const player = createThemeSoundPlayer({
  createAudio: () => (typeof Audio === 'undefined' ? null : new Audio(themeSoundUrl)),
  isEnabled: isChatSoundEnabled,
})

/** Funcion estable para avisar un cambio de tema hecho por el usuario: `playThemeSound(temaActivo, temaElegido)`. */
export function useThemeSound(): (previous: ThemeId, next: ThemeId) => void {
  return useCallback((previous: ThemeId, next: ThemeId) => { void player.play(previous, next) }, [])
}
