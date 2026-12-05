import { useCallback, useEffect, useState } from 'react'
import { StickyNote } from 'lucide-react'
import { SlideStack } from '../organisms/SlideStack'
import { NotesList } from '../organisms/NotesList'
import { NoteEditor } from '../organisms/NoteEditor'
import { useBackHandler } from '../hooks/useBackHandler'
import { useNoteStore } from '../store/noteStore'
import type { AppDef, AppRenderProps } from '../organisms/AppLauncher'

// Estado del editor: null = lista visible; { id: null } = nota nueva; { id } = editar esa nota.
type Editing = { id: string | null } | null

// App "Notas" (client, agent y admin): notas personales y privadas, reordenables. La lista y el editor se deslizan como en
// Buzon y Tickets. Atras del escritorio: del editor vuelve a la lista y de la lista al home.
function NotesApp({ setBackHandler, apiUrl }: AppRenderProps) {
  const [editing, setEditing] = useState<Editing>(null)
  const hasLoaded = useNoteStore((s) => s.hasLoaded)
  const exists = useNoteStore((s) => (editing?.id ? s.notes.some((n) => n.id === editing.id) : true))

  const backToList = useCallback(() => setEditing(null), [])
  useBackHandler(setBackHandler, editing ? backToList : null)

  // Si la nota abierta desaparece (se actualizo la lista) se vuelve a la lista.
  useEffect(() => {
    if (editing?.id && hasLoaded && !exists) setEditing(null)
  }, [editing, hasLoaded, exists])

  return (
    <SlideStack
      detailKey={editing ? (editing.id ?? 'new') : undefined}
      list={<NotesList apiUrl={apiUrl} onOpen={(id) => setEditing({ id })} onCreate={() => setEditing({ id: null })} />}
      detail={editing ? <NoteEditor noteId={editing.id} onDone={backToList} /> : null}
    />
  )
}

/** Registro de la app Notas en el launcher: el mismo para los tres roles (la politica de acceso la fija el contrato de apps). */
export const NOTES_APP: AppDef = {
  id: 'notes',
  icon: StickyNote,
  labelKey: 'notes.title',
  color: '#FBBF24',
  render: (p) => <NotesApp {...p} />,
}
