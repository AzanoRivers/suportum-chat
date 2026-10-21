import chatAlertUrl from '../assets/chatalert.wav'

let audio: HTMLAudioElement | null = null

/**
 * Reproduce el sonido de mensaje nuevo. Devuelve false si el navegador lo bloquea
 * (politica de autoplay sin interaccion previa con la pagina) o no hay Audio.
 */
export async function playChatAlert(): Promise<boolean> {
  if (typeof Audio === 'undefined') return false
  try {
    if (!audio) audio = new Audio(chatAlertUrl)
    audio.currentTime = 0
    await audio.play()
    return true
  } catch {
    return false
  }
}
