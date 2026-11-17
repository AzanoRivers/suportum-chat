import { Lock } from 'lucide-react'

interface ComposerNoticeProps {
  text: string
}

/** Aviso que reemplaza al campo de texto cuando no se puede escribir (chat finalizado, usuario bloqueado). */
export function ComposerNotice({ text }: ComposerNoticeProps) {
  return (
    <div className="chat-composer-notice" role="status">
      <Lock size={15} className="chat-composer-notice__icon" />
      <span>{text}</span>
    </div>
  )
}
