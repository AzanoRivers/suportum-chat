import chatAlertUrl from '../assets/chatalert.wav'

let audio: HTMLAudioElement | null = null
// Preferencia personal de sonido (por dispositivo). Se aplica al montar el widget (hydrateChatSound) y desde Ajustes.
let soundEnabled = true

export function setChatSoundEnabled(enabled: boolean): void {
  soundEnabled = enabled
}

export function isChatSoundEnabled(): boolean {
  return soundEnabled
}

/**
 * Reproduce el sonido de mensaje nuevo. Devuelve false si el navegador lo bloquea
 * (politica de autoplay sin interaccion previa con la pagina), no hay Audio o el usuario apago el sonido.
 */
export async function playChatAlert(): Promise<boolean> {
  if (!soundEnabled || typeof Audio === 'undefined') return false
  try {
    if (!audio) audio = new Audio(chatAlertUrl)
    audio.currentTime = 0
    await audio.play()
    return true
  } catch {
    return false
  }
}
