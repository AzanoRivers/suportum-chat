import { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { Paperclip, Send, X, Smile } from 'lucide-react'
import { Spinner } from '../atoms/Spinner'
import { useI18n } from '../i18n'
import { EmojiPicker } from './EmojiPicker'
import { CommandSuggestions, type SuggestionItem } from './CommandSuggestions'
import {
  commandArgParts, filterCommands, getArgQuery, getCommandQuery, isBareCommand, tokenizeCommandInput,
  type ChatCommandDef,
} from '../lib/chatCommands'

interface MessageInputProps {
  /** Devolver false (o una promesa que resuelva false) conserva el texto escrito. */
  onSend: (content: string) => void | boolean | Promise<void | boolean>
  /** Devolver false conserva la imagen pendiente y el texto escrito. */
  onSendImage: (file: File, caption?: string) => Promise<void | boolean>
  onTyping: () => void
  disabled?: boolean
  /** Comandos "/" disponibles para quien escribe. Vacio: sin sugerencias ni comandos. */
  commands?: ChatCommandDef[]
}

const NO_COMMANDS: ChatCommandDef[] = []

const normalizeSearch = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const isMobile = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0

export function MessageInput({ onSend, onSendImage, onTyping, disabled, commands = NO_COMMANDS }: MessageInputProps) {
  const { t } = useI18n()
  const focusedRef = useRef(false)
  const [value, setValue] = useState('')
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [showEmoji, setShowEmoji] = useState(false)
  const [activeCommand, setActiveCommand] = useState(0)
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false)
  const [search, setSearch] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`
    }
  }, [])

  // Cursor listo para escribir al abrir el chat, una sola vez. Se espera a que termine la
  // animacion de entrada (si no, el navegador desplaza el panel para mostrar el campo), no se
  // roba el foco si el usuario ya esta en otro campo y se omite en tactiles (abriria el teclado).
  useEffect(() => {
    if (disabled || focusedRef.current) return
    if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) return
    const timer = setTimeout(() => {
      const ta = textareaRef.current
      if (!ta || focusedRef.current) return
      const active = document.activeElement
      const typingElsewhere = active instanceof HTMLElement && active !== ta
        && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      if (typingElsewhere) return
      focusedRef.current = true
      ta.focus({ preventScroll: true })
    }, 350)
    return () => clearTimeout(timer)
  }, [disabled])

  // Sugerencias: primero el nombre ("/nombre", antes del primer espacio) y, si el comando tiene
  // valores validos (p. ej. los estados de /changestatus), esos valores al escribir el argumento.
  const suggestionsEnabled = commands.length > 0 && !pendingFile && !showEmoji
  const commandQuery = suggestionsEnabled ? getCommandQuery(value) : null
  const argContext = suggestionsEnabled ? getArgQuery(value) : null
  const argCommand = argContext ? commands.find((c) => c.name === argContext.name && c.argChoices) : undefined

  const { items: suggestions, title: suggestionsTitle } = useMemo(() => {
    if (commandQuery !== null) {
      const items: SuggestionItem[] = filterCommands(commands, commandQuery).map((c) => ({
        key: c.name,
        name: `/${c.name}`,
        arg: commandArgParts(c, t).map((p) => p.text).join(' '),
        argParts: commandArgParts(c, t),
        description: t(c.descriptionKey),
        value: `/${c.name} `,
      }))
      return { items, title: t('chat.commandsTitle') }
    }
    if (argContext && argCommand?.argChoices) {
      const matches = argCommand.argChoices.filter((s) => s.startsWith(argContext.query))
      // Con el valor ya completo no se sugiere nada: Enter envia el comando.
      const exact = matches.length === 1 && matches[0] === argContext.query
      const items: SuggestionItem[] = exact ? [] : matches.map((s) => ({
        key: s,
        name: s,
        description: t(`tickets.status.${s}`),
        value: `/${argCommand.name} ${s}`,
      }))
      return { items, title: t('chat.statusesTitle') }
    }
    return { items: [] as SuggestionItem[], title: '' }
  }, [commands, commandQuery, argContext, argCommand, t])
  const showSuggestions = suggestions.length > 0 && !suggestionsDismissed

  // Colores del comando: solo si lo escrito es un comando conocido que esta persona puede ejecutar (`commands` ya viene
  // filtrado por rol y sala) y el servidor lo trataria como tal. Con imagen adjunta no hay comandos. Fuera de eso el
  // campo es el de siempre, sin capa de colores.
  const commandTokens = useMemo(
    () => (pendingFile ? null : tokenizeCommandInput(value, commands)),
    [value, commands, pendingFile],
  )
  const highlight = commandTokens !== null

  // La capa de colores se desplaza igual que el texto cuando el campo supera su alto maximo.
  const syncMirrorScroll = () => {
    if (mirrorRef.current && textareaRef.current) mirrorRef.current.scrollTop = textareaRef.current.scrollTop
  }
  useLayoutEffect(syncMirrorScroll, [value, highlight])

  // Busqueda por coincidencias (sin acentos ni mayusculas) en nombre, pista y descripcion.
  const visibleSuggestions = useMemo(() => {
    const needle = normalizeSearch(search.trim())
    if (!needle) return suggestions
    return suggestions.filter((s) => normalizeSearch(`${s.name} ${s.arg ?? ''} ${s.description}`).includes(needle))
  }, [suggestions, search])
  const activeIndex = Math.min(activeCommand, Math.max(visibleSuggestions.length - 1, 0))

  const selectSuggestion = (item: SuggestionItem) => {
    setValue(item.value)
    setSearch('')
    setActiveCommand(0)
    setSuggestionsDismissed(false)
    textareaRef.current?.focus()
  }

  const collapseTextarea = () => {
    requestAnimationFrame(() => {
      if (!textareaRef.current) return
      const ta = textareaRef.current
      ta.style.overflowY = 'hidden'
      // height:auto mide el contenido real (ya vacío por React); el browser anima
      // desde el frame anterior (90px) al nuevo valor explícito (43px)
      ta.style.height = 'auto'
      ta.style.height = `${ta.scrollHeight}px`
    })
  }

  const handleSendText = async () => {
    const trimmed = value.trim()
    if (!trimmed || disabled) return
    // Comando conocido sin texto: no hay nada que enviar, se deja escribir el resto.
    if (isBareCommand(commands, trimmed)) return
    const accepted = await onSend(trimmed)
    if (accepted === false) return
    setValue('')
    collapseTextarea()
  }

  const handleSendImage = async () => {
    if (!pendingFile || disabled) return
    const caption = value.trim()
    setIsUploading(true)
    const accepted = await onSendImage(pendingFile, caption || undefined)
    setIsUploading(false)
    // El envio fallo (p. ej. no se pudo crear el chat): la imagen y el texto se conservan.
    if (accepted === false) return
    setValue('')
    setPendingFile(null)
    if (previewUrl) { URL.revokeObjectURL(previewUrl); setPreviewUrl(null) }
    collapseTextarea()
  }

  // Navegacion del popup (flechas, Enter/Tab, Escape), valida desde el textarea y desde el campo de
  // busqueda. Devuelve true si la tecla se consumio.
  const handleSuggestionKey = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>,
    fromSearch: boolean,
  ): boolean => {
    const count = visibleSuggestions.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (count > 0) setActiveCommand((activeIndex + (e.key === 'ArrowDown' ? 1 : count - 1)) % count)
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault()
      if (count > 0) selectSuggestion(visibleSuggestions[activeIndex])
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      // En la busqueda, Escape primero borra el texto; despues cierra y devuelve el cursor al mensaje.
      if (fromSearch && search) {
        setSearch('')
        return true
      }
      setSuggestionsDismissed(true)
      setSearch('')
      textareaRef.current?.focus()
      return true
    }
    return false
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showSuggestions && handleSuggestionKey(e, false)) return
    if (e.key === 'Enter' && !e.shiftKey && !isMobile) {
      e.preventDefault()
      if (pendingFile) void handleSendImage()
      else void handleSendText()
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value)
    setSearch('')
    setActiveCommand(0)
    setSuggestionsDismissed(false)
    onTyping()
    const ta = e.target
    const prev = ta.offsetHeight        // altura actual antes de medir
    ta.style.height = 'auto'           // medir contenido real
    const content = ta.scrollHeight
    const target = Math.min(content, 90)
    ta.style.height = `${prev}px`      // restaurar altura previa
    void ta.offsetHeight               // forzar reflow (browser registra prev)
    ta.style.overflowY = content > 90 ? 'auto' : 'hidden'
    ta.style.height = `${target}px`    // animar de prev → target
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPendingFile(file)
    setPreviewUrl(URL.createObjectURL(file))
    if (fileRef.current) fileRef.current.value = ''
  }

  const cancelFile = () => {
    setPendingFile(null)
    if (previewUrl) { URL.revokeObjectURL(previewUrl); setPreviewUrl(null) }
  }

  const handleEmojiSelect = (emoji: string) => {
    setValue((prev) => prev + emoji)
    textareaRef.current?.focus()
  }

  return (
    <div className="msg-input-wrap">
      {showEmoji && (
        <EmojiPicker
          onSelect={handleEmojiSelect}
          onClose={() => setShowEmoji(false)}
        />
      )}

      {showSuggestions && (
        <CommandSuggestions
          items={visibleSuggestions}
          title={suggestionsTitle}
          activeIndex={activeIndex}
          onSelect={selectSuggestion}
          onHover={setActiveCommand}
          search={search}
          onSearchChange={(v) => { setSearch(v); setActiveCommand(0) }}
          onSearchKeyDown={(e) => { handleSuggestionKey(e, true) }}
        />
      )}

      {(pendingFile || isUploading) && previewUrl && (
        <div className="msg-input-preview">
          {isUploading ? (
            <div className="msg-input-preview__uploading">
              <Spinner size="sm" label={t('common.loading')} />
            </div>
          ) : (
            <div className="msg-input-preview__thumb-wrap">
              <img src={previewUrl} alt="" className="msg-input-preview__thumb" />
              <button
                type="button"
                onClick={cancelFile}
                aria-label={t('common.cancel')}
                className="msg-input-preview__cancel"
              >
                <X size={10} />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="msg-input-row">
        <div className="msg-input-actions">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label={t('chat.attach')}
            disabled={disabled || isUploading}
            className="msg-input-btn"
          >
            <Paperclip size={16} />
          </button>

          <button
            type="button"
            onClick={() => setShowEmoji((v) => !v)}
            aria-label={t('accessibility.emojis')}
            disabled={disabled}
            className={['msg-input-btn', showEmoji ? 'msg-input-btn--active' : ''].filter(Boolean).join(' ')}
          >
            <Smile size={16} />
          </button>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleFileChange}
        />

        <div className="msg-input-field">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onScroll={syncMirrorScroll}
            disabled={disabled || isUploading}
            placeholder={t('chat.placeholder')}
            className={`msg-textarea${highlight ? ' msg-textarea--highlight' : ''}`}
          />
          {commandTokens && (
            // Misma tipografia y medidas que el textarea, encima y sin captar clics: repite el texto con colores.
            // Los lectores de pantalla leen el textarea, esta capa es solo visual.
            <div
              ref={mirrorRef}
              className={`msg-input-mirror${disabled || isUploading ? ' msg-input-mirror--disabled' : ''}`}
              aria-hidden="true"
            >
              <div className="msg-input-mirror__text">
                {commandTokens.map((token, i) => (
                  <span key={i} className={`cmd-kind--${token.kind}`}>{token.text}</span>
                ))}
                {/* Un salto de linea al final no ocupa alto en el espejo sin un caracter detras */}
                {'\u200b'}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => { if (pendingFile) void handleSendImage(); else void handleSendText() }}
          aria-label={t('chat.send')}
          disabled={disabled || isUploading || (!value.trim() && !pendingFile)}
          className="msg-send-btn"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  )
}
