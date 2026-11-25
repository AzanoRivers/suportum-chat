import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer } from 'react'
import type { ChatCommandDef } from '../lib/chatCommands'
import { getDraft } from '../lib/drafts'
import { useDraftStore } from '../store/draftStore'
import {
  composerReduce, composerView, createComposerState, sendBlock, sendButtonDisabled,
  type AssigneeEnv,
} from '../lib/machines/composerMachine'

// Capa delgada que conecta la maquina del compositor (lib/machines/composerMachine.ts) con React: es la unica que
// guarda su estado (useReducer). El texto se conserva por sala en draftStore (memoria): al cambiar de sala o de rol
// la maquina recibe el borrador de esa sala y recalcula su modo desde ese texto; enviar (o cerrar sesion) lo descarta.
// Si cambia la lista de asignables se le avisa. Toda la logica vive en la maquina.
export function useComposerMachine(
  roomId: string,
  commands: readonly ChatCommandDef[],
  assignees: AssigneeEnv | null,
  peer: string | null = null,
) {
  const [state, dispatch] = useReducer(
    composerReduce,
    undefined,
    () => createComposerState(commands, assignees, roomId, getDraft(useDraftStore.getState().drafts, roomId), peer),
  )

  // Antes de pintar, para que nunca se vea un cuadro con la sala o la lista anteriores.
  useLayoutEffect(() => {
    if (state.commands !== commands || state.roomId !== roomId || state.peer !== peer) {
      dispatch({
        type: 'context_changed', commands, roomId, peer, value: getDraft(useDraftStore.getState().drafts, roomId),
      })
    }
  }, [commands, roomId, peer, state.commands, state.roomId, state.peer])

  // Cada cambio del texto se guarda como borrador de su sala (vacio lo descarta). Mientras la maquina aun tiene la
  // sala anterior no se escribe: el texto de la sala vieja nunca se copia a la nueva.
  useEffect(() => {
    if (state.roomId === roomId) useDraftStore.getState().setDraft(roomId, state.value)
  }, [state.value, state.roomId, roomId])
  useLayoutEffect(() => {
    if (state.assignees !== assignees) dispatch({ type: 'assignees_changed', assignees })
  }, [assignees, state.assignees])

  const view = useMemo(() => composerView(state), [state])

  const actions = useMemo(() => ({
    changeText: (value: string) => dispatch({ type: 'text_changed', value }),
    appendText: (text: string) => dispatch({ type: 'text_appended', text }),
    selectSuggestion: (value: string) => dispatch({ type: 'suggestion_selected', value }),
    dismissTooltip: () => dispatch({ type: 'tooltip_dismissed' }),
    setHasFile: (hasFile: boolean) => dispatch({ type: 'attachment_changed', hasFile }),
    setEmojiOpen: (open: boolean) => dispatch({ type: 'emoji_toggled', open }),
    reportSend: (accepted: boolean) => {
      // Enviado: el borrador se descarta ya, aunque el campo se desmonte antes (p. ej. el chat recien creado).
      if (accepted) useDraftStore.getState().clearDraft(roomId)
      dispatch({ type: 'send_result', accepted })
    },
  }), [roomId])

  const block = useCallback((disabled: boolean) => sendBlock(state, disabled), [state])
  const buttonDisabled = useCallback((disabled: boolean) => sendButtonDisabled(state, disabled), [state])

  return { state, value: state.value, view, ...actions, sendBlock: block, sendButtonDisabled: buttonDisabled }
}
