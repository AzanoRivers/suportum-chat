import { useState, useRef, useEffect, useLayoutEffect, useMemo, useId } from 'react'
import { Paperclip, Send, X, Smile } from 'lucide-react'
import { Spinner } from '../atoms/Spinner'
import { useI18n } from '../i18n'
import { EmojiPicker } from './EmojiPicker'
import { CommandSuggestions, type SuggestionItem } from './CommandSuggestions'
import { AssigneeSuggestions, assigneeOptionId, type AssigneeItem } from './AssigneeSuggestions'
import type { Assignee } from '../lib/assignees'
import { activeElementOf, isEditableElement, pageActiveElementOf } from '../lib/domScope'
import type { AssigneesStatus } from '../hooks/useAssignees'
import { useComposerMachine } from '../hooks/useComposerMachine'
import type { AssigneeEnv } from '../lib/machines/composerMachine'
import { commandArgParts, type ChatCommandDef } from '../lib/chatCommands'

interface MessageInputProps {
  /** Clave del borrador: el texto escrito se conserva por sala (o por borrador de chat) mientras dure la sesion. */
  roomId: string
  /** Devolver false (o una promesa que resuelva false) conserva el texto escrito. */
  onSend: (content: string) => void | boolean | Promise<void | boolean>
  /** Devolver false conserva la imagen pendiente y el texto escrito. */
  onSendImage: (file: File, caption?: string) => Promise<void | boolean>
  onTyping: () => void
  disabled?: boolean
  /** Comandos "/" disponibles para quien escribe. Vacio: sin sugerencias ni comandos. */
  commands?: ChatCommandDef[]
  /** Lista de asignables para /assign (solo admin en un chat de Soporte). Sin ella no hay lista de usuarios. */
  assignee?: AssigneeSource
  /** Chat directo: username de la otra persona, se sugiere como primer argumento de /ban y /unban. */
  peer?: string | null
}

export interface AssigneeSource {
  list: Assignee[]
  status: AssigneesStatus
  /** Agente que ya tiene el ticket (se marca en la lista). */
  assignedId: string | null
  /** Pide la lista si no hay una vigente: se llama al mostrar /assign. */
  onRequest: () => void
  onRetry: () => void
}

const NO_COMMANDS: ChatCommandDef[] = []

const normalizeSearch = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const MAX_TEXTAREA_PX = 90

const isMobile = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0

export function MessageInput({ roomId, onSend, onSendImage, onTyping, disabled, commands = NO_COMMANDS, assignee, peer = null }: MessageInputProps) {
  const { t } = useI18n()
  const focusedRef = useRef(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [activeCommand, setActiveCommand] = useState(0)
  const [search, setSearch] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLDivElement>(null)
  const assignListId = useId()

  // La maquina del compositor decide el modo del texto, el tooltip, los colores y cuando se bloquea el envio.
  const assignEnv = useMemo<AssigneeEnv | null>(
    () => (assignee ? { status: assignee.status, list: assignee.list } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assignee?.status, assignee?.list],
  )
  const composer = useComposerMachine(roomId, commands, assignEnv, peer)
  const { value, view } = composer
  const showEmoji = composer.state.emojiOpen

  // Ajusta el alto al texto que hay (sin animar). Se usa al montar y al cambiar de sala: un borrador multilinea
  // restaurado abre con su alto, y uno vacio lo devuelve a una linea (si no, el campo quedaba alto).
  const fitTextarea = () => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = 'auto'
    const content = ta.scrollHeight
    ta.style.overflowY = content > MAX_TEXTAREA_PX ? 'auto' : 'hidden'
    ta.style.height = `${Math.min(content, MAX_TEXTAREA_PX)}px`
  }
  useLayoutEffect(fitTextarea, [composer.state.roomId])

  // Cursor listo para escribir al abrir el chat, una sola vez. Se espera a que termine la
  // animacion de entrada (si no, el navegador desplaza el panel para mostrar el campo), no se
  // roba el foco si el usuario ya esta en otro campo y se omite en tactiles (abriria el teclado).
  useEffect(() => {
    if (disabled || focusedRef.current) return
    if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) return
    const timer = setTimeout(() => {
      const ta = textareaRef.current
      if (!ta || focusedRef.current) return
      // Otro campo del widget (activeElement del shadow) o un campo de la PAGINA (document.activeElement, que el shadow no ve).
      const active = activeElementOf(ta)
      const typingInWidget = active !== null && active !== ta && isEditableElement(active)
      const typingInPage = isEditableElement(pageActiveElementOf(ta))
      if (typingInWidget || typingInPage) return
      focusedRef.current = true
      ta.focus({ preventScroll: true })
    }, 350)
    return () => clearTimeout(timer)
  }, [disabled])

  // Sugerencias: que tooltip se muestra (comandos, valores validos de /changestatus o asignables de /assign) lo
  // decide la maquina; aqui solo se convierte en filas con sus textos.
  const { items: suggestions, title: suggestionsTitle } = useMemo(() => {
    if (view.tooltip === 'commands') {
      const items: SuggestionItem[] = view.commandMatches.map((c) => ({
        key: c.name,
        name: `/${c.name}`,
        arg: commandArgParts(c, t).map((p) => p.text).join(' '),
        argParts: commandArgParts(c, t),
        description: t(c.descriptionKey),
        value: `/${c.name} `,
      }))
      return { items, title: t('chat.commandsTitle') }
    }
    if (view.tooltip === 'choices' && view.choiceCommand) {
      const commandName = view.choiceCommand.name
      const items: SuggestionItem[] = view.choiceMatches.map((s) => ({
        key: s,
        name: s,
        description: t(`tickets.status.${s}`),
        value: `/${commandName} ${s}`,
      }))
      return { items, title: t('chat.statusesTitle') }
    }
    if (view.tooltip === 'participant' && view.participant) {
      const { command, username } = view.participant
      // /ban sigue con los dias y el motivo (queda el espacio); /unban ya esta completo.
      const items: SuggestionItem[] = [{
        key: username,
        name: username,
        description: t('chat.participantDesc'),
        value: command.args.length > 1 ? `/${command.name} ${username} ` : `/${command.name} ${username}`,
      }]
      return { items, title: t('chat.participantTitle') }
    }
    return { items: [] as SuggestionItem[], title: '' }
  }, [view.tooltip, view.commandMatches, view.choiceCommand, view.choiceMatches, view.participant, t])

  // /assign: al escribir el usuario la lista pasa a ser la de admins y agentes (en lugar de las sugerencias de comandos).
  const showAssign = view.tooltip === 'assignees'
  const assignReady = view.assignReady
  const assignedId = assignee?.assignedId
  const assignItems = useMemo<AssigneeItem[]>(
    () => view.assignMatches.map((a) => ({
      key: a.id,
      name: a.username,
      role: a.role,
      assigned: a.id === assignedId,
      value: `/assign ${a.username}`,
    })),
    [view.assignMatches, assignedId],
  )

  // Al mostrar la lista de /assign se pide (o se reutiliza la vigente) la de asignables.
  const requestAssignees = assignee?.onRequest
  const assignRequest = view.assignRequest
  useEffect(() => {
    if (assignRequest) requestAssignees?.()
  }, [assignRequest, requestAssignees])

  // Colores del comando: solo si lo escrito es un comando conocido que esta persona puede ejecutar y el servidor lo
  // trataria como tal (lo decide la maquina). Con imagen adjunta no hay comandos. Fuera de eso el campo es el de
  // siempre, sin capa de colores.
  const commandTokens = view.tokens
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
  // Lo navegable con teclado: las filas de /assign (solo con la lista lista) o las sugerencias de comandos.
  const navItems: { value: string }[] = showAssign ? (assignReady ? assignItems : []) : visibleSuggestions
  const activeIndex = Math.min(activeCommand, Math.max(navItems.length - 1, 0))

  const selectSuggestion = (item: { value: string }) => {
    composer.selectSuggestion(item.value)
    setSearch('')
    setActiveCommand(0)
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
    // Sin texto, deshabilitado o un comando conocido sin texto (se deja escribir el resto): nada que enviar.
    if (composer.sendBlock(!!disabled)) return
    const accepted = await onSend(value.trim())
    if (accepted === false) return
    composer.reportSend(true)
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
    composer.reportSend(true)
    setPendingFile(null)
    composer.setHasFile(false)
    if (previewUrl) { URL.revokeObjectURL(previewUrl); setPreviewUrl(null) }
    collapseTextarea()
  }

  // Navegacion del popup (flechas, Enter/Tab, Escape), valida desde el textarea y desde el campo de
  // busqueda. Devuelve true si la tecla se consumio.
  const handleSuggestionKey = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>,
    fromSearch: boolean,
  ): boolean => {
    const count = navItems.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (count > 0) setActiveCommand((activeIndex + (e.key === 'ArrowDown' ? 1 : count - 1)) % count)
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault()
      if (count > 0) selectSuggestion(navItems[activeIndex])
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      // En la busqueda, Escape primero borra el texto; despues cierra y devuelve el cursor al mensaje.
      if (fromSearch && search) {
        setSearch('')
        return true
      }
      composer.dismissTooltip()
      setSearch('')
      textareaRef.current?.focus()
      return true
    }
    return false
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // /assign sin filas (cargando, error, nadie coincide): solo Escape se consume, Enter envia el comando escrito.
    const keysActive = showAssign ? (navItems.length > 0 || e.key === 'Escape') : view.tooltip !== 'none'
    if (keysActive && handleSuggestionKey(e, false)) return
    if (e.key === 'Enter' && !e.shiftKey && !isMobile) {
      e.preventDefault()
      if (pendingFile) void handleSendImage()
      else void handleSendText()
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    composer.changeText(e.target.value)
    setSearch('')
    setActiveCommand(0)
    onTyping()
    const ta = e.target
    const prev = ta.offsetHeight        // altura actual antes de medir
    ta.style.height = 'auto'           // medir contenido real
    const content = ta.scrollHeight
    const target = Math.min(content, MAX_TEXTAREA_PX)
    ta.style.height = `${prev}px`      // restaurar altura previa
    void ta.offsetHeight               // forzar reflow (browser registra prev)
    ta.style.overflowY = content > MAX_TEXTAREA_PX ? 'auto' : 'hidden'
    ta.style.height = `${target}px`    // animar de prev → target
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPendingFile(file)
    composer.setHasFile(true)
    setPreviewUrl(URL.createObjectURL(file))
    if (fileRef.current) fileRef.current.value = ''
  }

  const cancelFile = () => {
    setPendingFile(null)
    composer.setHasFile(false)
    if (previewUrl) { URL.revokeObjectURL(previewUrl); setPreviewUrl(null) }
  }

  const handleEmojiSelect = (emoji: string) => {
    composer.appendText(emoji)
    textareaRef.current?.focus()
  }

  return (
    <div className="msg-input-wrap">
      {showEmoji && (
        <EmojiPicker
          onSelect={handleEmojiSelect}
          onClose={() => composer.setEmojiOpen(false)}
        />
      )}

      {showAssign && assignee && (
        <AssigneeSuggestions
          items={assignItems}
          status={assignee.status === 'idle' ? 'loading' : assignee.status}
          activeIndex={activeIndex}
          listId={assignListId}
          onSelect={selectSuggestion}
          onHover={setActiveCommand}
          onRetry={assignee.onRetry}
        />
      )}

      {(view.tooltip === 'commands' || view.tooltip === 'choices' || view.tooltip === 'participant') && (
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
            onClick={() => composer.setEmojiOpen(!showEmoji)}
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
            aria-controls={showAssign && assignReady && assignItems.length > 0 ? assignListId : undefined}
            aria-activedescendant={
              showAssign && assignReady && assignItems.length > 0 ? assigneeOptionId(assignListId, activeIndex) : undefined
            }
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
          disabled={composer.sendButtonDisabled(!!disabled || isUploading)}
          className="msg-send-btn"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  )
}
