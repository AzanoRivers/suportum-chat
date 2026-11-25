import { useState, useRef, useEffect } from 'react'
import { EMOJI_CATEGORIES, EMOJIS } from '../lib/emojis'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { eventPath, getScopeRoot, isEventFromScope, pathIncludes } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'

interface EmojiPickerProps {
  onSelect: (emoji: string) => void
  onClose: () => void
}

export function EmojiPicker({ onSelect, onClose }: EmojiPickerProps) {
  const [activeCategory, setActiveCategory] = useState(EMOJI_CATEGORIES[0].id)
  const ref = useRef<HTMLDivElement>(null)
  const scope = useScopeRoot()

  useEffect(() => {
    const handler = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !pathIncludes(eventPath(e), ref.current)) {
        onClose()
      }
    }
    // Clic fuera: dentro del widget (shadow root) y en la pagina (document). El host detiene estos eventos al salir del widget.
    let off: Array<() => void> = []
    const timer = setTimeout(() => {
      off = [
        addScopedListener(scope, 'mousedown', handler, { page: true }),
        addScopedListener(scope, 'touchstart', handler, { page: true }),
      ]
    }, 0)
    return () => {
      clearTimeout(timer)
      for (const f of off) f()
    }
  }, [onClose, scope])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isEventFromScope(e, getScopeRoot(ref.current))) onClose()
    }
    return addScopedListener(scope, 'keydown', handler)
  }, [onClose, scope])

  const emojis = EMOJIS[activeCategory] ?? []

  return (
    <div ref={ref} className="emoji-picker">
      <div className="emoji-picker__tabs">
        {EMOJI_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            title={cat.label}
            className={['emoji-picker__tab', activeCategory === cat.id ? 'emoji-picker__tab--active' : ''].filter(Boolean).join(' ')}
            onClick={() => setActiveCategory(cat.id)}
          >
            {cat.icon}
          </button>
        ))}
      </div>

      <div className="emoji-picker__grid">
        {emojis.map((emoji, i) => (
          <button
            key={`${emoji}-${i}`}
            type="button"
            className="emoji-picker__btn"
            onClick={() => { onSelect(emoji); onClose() }}
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  )
}
