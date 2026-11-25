import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Users } from 'lucide-react'
import { ConnectionGate } from './ConnectionGate'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { Spinner } from '../atoms/Spinner'
import { UserCard } from '../molecules/UserCard'
import { Pagination } from '../molecules/Pagination'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { clampPage, sliceAt } from '../lib/pagination'
import { UserFilters } from './UserFilters'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ApiError } from '../lib/api'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { activeElementOf, eventPath, pathFindMatch } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'
import { UserCreateForm } from './UserCreateForm'
import { UserEditForm } from './UserEditForm'
import { UserBanForm } from './UserBanForm'
import { UserBanHistory } from './UserBanHistory'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { useUsers } from '../hooks/useUsers'
import { useUserStore } from '../store/userStore'
import type { User } from '../store/userStore'
import { useUserViewStore } from '../store/userViewStore'
import { getUserActions, type UserAction } from '../lib/userActions'
import { buildUserSearchIndex, countBanned, filterUsers, searchUsers } from '../lib/userView'
import { canSeeApp } from '../lib/machines/directMachine'
import { fillName, runConfirmAction, type ConfirmOutcome } from '../lib/confirmDialog'

interface AdminUsersProps {
  apiUrl: string
  apiKey: string
}

// Duracion de la entrada escalonada completa: pasado ese tiempo las tarjetas ya no se animan.
const INTRO_MS = 900
// Se recuerda entre montajes (abrir un chat y volver) para que la entrada solo ocurra en la primera carga.
// A proposito no se reinicia entre sesiones: la entrada es solo para el primer vistazo del modulo.
let introPlayed = false

function AdminUsersContent({ apiUrl, apiKey: _apiKey }: AdminUsersProps) {
  const { t } = useI18n()
  const userId = useAuthStore((s) => s.userId)
  const role = useAuthStore((s) => s.role)
  const selectUser = useUserStore((s) => s.selectUser)
  const { users, isLoading, updateUser, deactivateUser, banUser, unbanUser } = useUsers(apiUrl)
  const roleFilter = useUserViewStore((s) => s.roleFilter)
  const statusFilter = useUserViewStore((s) => s.statusFilter)
  const onlyBanned = useUserViewStore((s) => s.onlyBanned)
  const resetFilters = useUserViewStore((s) => s.resetFilters)
  const page = useUserViewStore((s) => s.page)
  const pageSize = useUserViewStore((s) => s.pageSize)
  const setPage = useUserViewStore((s) => s.setPage)
  const changePage = useUserViewStore((s) => s.changePage)
  const viewChange = useUserViewStore((s) => s.viewChange)
  const search = useUserViewStore((s) => s.search)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [editingUser, setEditingUser] = useState<User | null>(null)
  const [banningUser, setBanningUser] = useState<User | null>(null)
  const [historyUser, setHistoryUser] = useState<User | null>(null)
  // Aviso de un fallo al desbloquear o desactivar (por ejemplo, otro admin ya lo habia hecho)
  const [listFeedback, setListFeedback] = useState<Feedback | null>(null)
  const [intro, setIntro] = useState(!introPlayed)
  const bannedCount = useMemo(() => countBanned(users), [users])
  const hasUsers = users.length > 0

  // Texto buscable por persona: depende de la lista, no de la busqueda (cada tecla solo hace includes).
  const searchIndex = useMemo(() => buildUserSearchIndex(users), [users])
  const filtered = useMemo(
    () => filterUsers(searchUsers(users, searchIndex, search), { role: roleFilter, status: statusFilter, onlyBanned }),
    [users, searchIndex, search, roleFilter, statusFilter, onlyBanned],
  )

  // La pagina se re-acota si la lista se achica (filtrar, desactivar, cambios en vivo): se pinta la valida y el
  // store se sincroniza despues.
  const safePage = clampPage(page, filtered.length, pageSize)
  useEffect(() => {
    if (safePage !== page) setPage(safePage)
  }, [safePage, page, setPage])
  const pageItems = useMemo(() => sliceAt(filtered, safePage, pageSize), [filtered, safePage, pageSize])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(pageItems, viewChange, !intro)

  useEffect(() => {
    if (!intro || isLoading || !hasUsers) return
    const timer = setTimeout(() => {
      introPlayed = true
      setIntro(false)
    }, INTRO_MS)
    return () => clearTimeout(timer)
  }, [intro, isLoading, hasUsers])

  // Tarjeta seleccionada (tactil): una a la vez. Tocar fuera de ella la deselecciona.
  const scope = useScopeRoot()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const toggleSelect = useCallback((id: string) => {
    setSelectedId((cur) => (cur === id ? null : id))
  }, [])
  useEffect(() => {
    if (selectedId === null) return
    const onPointerDown = (e: PointerEvent) => {
      const card = pathFindMatch(eventPath(e), '[data-user-id]') as Element | null
      if (card?.getAttribute('data-user-id') !== selectedId) setSelectedId(null)
    }
    return addScopedListener(scope, 'pointerdown', onPointerDown, { page: true })
  }, [selectedId, scope])

  // Las funciones de useUsers cambian en cada render: el callback de las tarjetas lee la ultima por ref y
  // asi sigue estable (las tarjetas son memo y no se redibujan al seleccionar otra).
  const actionsRef = useRef({ deactivateUser, unbanUser })
  actionsRef.current = { deactivateUser, unbanUser }

  // Desactivar pide confirmacion en un dialogo (uno a la vez). Se recuerda el elemento con foco para devolverlo al cerrar
  // (el menu de la tarjeta se cierra al elegir, asi que el respaldo es la tarjeta o, si no, el area de la lista).
  const [pendingDeactivate, setPendingDeactivate] = useState<{ user: User; opener: HTMLElement | null } | null>(null)
  const requestDeactivate = useCallback((target: User) => {
    setListFeedback(null)
    setPendingDeactivate((cur) => {
      if (cur) return cur
      const active = activeElementOf(scrollRef.current)
      return { user: target, opener: active instanceof HTMLElement ? active : null }
    })
  }, [])
  const closeDeactivate = useCallback(() => setPendingDeactivate(null), [])
  const confirmDeactivate = useCallback((): Promise<ConfirmOutcome> => {
    if (!pendingDeactivate) return Promise.resolve({ ok: true })
    return runConfirmAction(() => actionsRef.current.deactivateUser(pendingDeactivate.user.id))
  }, [pendingDeactivate])
  const deactivateFallbackFocus = useCallback((): HTMLElement | null => {
    const id = pendingDeactivate?.user.id
    const card = id ? scrollRef.current?.querySelector<HTMLElement>(`[data-user-id="${CSS.escape(id)}"]`) : null
    return card ?? scrollRef.current
  }, [pendingDeactivate])

  const handleAction = useCallback((action: UserAction, target: User) => {
    if (action === 'edit') { setEditingUser(target); return }
    if (action === 'ban') { setBanningUser(target); return }
    if (action === 'deactivate') { requestDeactivate(target); return }
    setListFeedback(null)
    actionsRef.current.unbanUser(target.id).catch((err: unknown) => {
      const code = err instanceof ApiError ? err.code : 'INTERNAL_ERROR'
      setListFeedback({ type: 'error', message: t(`errors.${code}`) })
    })
  }, [t, requestDeactivate])

  const openHistory = useCallback((target: User) => setHistoryUser(target), [])

  return (
    <div className="users-view" data-menu-bounds>
      <UserFilters
        shown={filtered.length}
        total={users.length}
        bannedCount={bannedCount}
        onInvite={() => setShowCreate(true)}
      />

      {listFeedback && (
        <div className="px-3 pt-2 flex-none">
          <FeedbackBanner feedback={listFeedback} />
        </div>
      )}

      <div ref={scrollRef} className="users-scroll smooth-scroll" data-menu-bounds>
        {isLoading && !hasUsers && (
          <div className="tickets-state">
            <Spinner size="md" />
          </div>
        )}

        {!isLoading && !hasUsers && (
          <div className="tickets-state">
            <Users size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('users.empty')}</span>
          </div>
        )}

        {hasUsers && grid.shown.length === 0 && (
          <div className="tickets-state tx-fade-in">
            <Users size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{onlyBanned && search.trim() === '' ? t('users.banned.empty') : t('users.noMatch')}</span>
            <button type="button" className="tickets-link tickets-link--solid" onClick={resetFilters}>
              {t('users.filters.clearAll')}
            </button>
          </div>
        )}

        {grid.shown.length > 0 && (
          <div className={`users-grid ${grid.className}`} style={{ '--tx-step': grid.step } as CSSProperties}>
            {grid.shown.map((u, index) => (
              <UserCard
                key={u.id}
                user={u}
                index={index}
                animate={intro && safePage === 1}
                actions={getUserActions({
                  viewerRole: role,
                  targetRole: u.role,
                  targetActive: u.is_active,
                  targetBanned: u.banned === true,
                  isSelf: u.id === userId,
                })}
                selected={selectedId === u.id}
                onOpen={selectUser}
                onToggleSelect={toggleSelect}
                onAction={handleAction}
                onHistory={openHistory}
              />
            ))}
          </div>
        )}
      </div>

      <Pagination page={safePage} total={filtered.length} pageSize={pageSize} onPage={changePage} />

      {pendingDeactivate && (
        <ConfirmDialog
          title={t('users.deactivate.title')}
          description={fillName(t('users.deactivate.body'), pendingDeactivate.user.username, t('users.deactivate.someone'))}
          confirmLabel={t('users.deactivate.confirm')}
          cancelLabel={t('users.deactivate.cancel')}
          busyLabel={t('users.deactivate.busy')}
          errorText={t('users.deactivate.error')}
          tone="warning"
          onConfirm={confirmDeactivate}
          onClosed={closeDeactivate}
          returnFocusTo={pendingDeactivate.opener}
          fallbackFocus={deactivateFallbackFocus}
        />
      )}

      {/* Modal crear usuario */}
      {showCreate && (
        <div className="absolute inset-0 z-50 flex items-end bg-(--color-overlay)">
          <div
            className="w-full bg-(--color-bg-surface) rounded-t-lg overflow-hidden smooth-scroll"
          >
            <UserCreateForm
              apiUrl={apiUrl}
              onSuccess={() => { setShowCreate(false) }}
              onCancel={() => setShowCreate(false)}
            />
          </div>
        </div>
      )}

      {/* Modal bloquear usuario */}
      {banningUser && (
        <div className="absolute inset-0 z-50 flex items-end bg-(--color-overlay)">
          <div className="w-full bg-(--color-bg-surface) rounded-t-lg overflow-hidden">
            <UserBanForm
              user={banningUser}
              onBan={(days, reason) => banUser(banningUser.id, days, reason)}
              onDone={() => setBanningUser(null)}
              onCancel={() => setBanningUser(null)}
            />
          </div>
        </div>
      )}

      {/* Modal historial de bloqueos */}
      {historyUser && (
        <div className="absolute inset-0 z-50 flex items-end bg-(--color-overlay)">
          <div className="w-full bg-(--color-bg-surface) rounded-t-lg overflow-hidden">
            <UserBanHistory user={historyUser} onClose={() => setHistoryUser(null)} />
          </div>
        </div>
      )}

      {/* Modal editar usuario */}
      {editingUser && (
        <div className="absolute inset-0 z-50 flex items-end bg-(--color-overlay)">
          <div className="w-full bg-(--color-bg-surface) rounded-t-lg overflow-hidden">
            <UserEditForm
              user={editingUser}
              apiUrl={apiUrl}
              onSuccess={(updated) => {
                void updateUser(editingUser.id, { role: updated.role, is_active: updated.is_active })
                setEditingUser(null)
              }}
              onCancel={() => setEditingUser(null)}
            />
          </div>
        </div>
      )}
    </div>
  )
}

export function AdminUsers(props: AdminUsersProps) {
  const role = useAuthStore((s) => s.role)
  const hasLoaded = useUserStore((s) => s.hasLoaded)
  const failed = useUserStore((s) => s.failed)
  const isLoading = useUserStore((s) => s.isLoading)
  const reload = useUserStore((s) => s.fetchUsers)
  // Defensa en profundidad: Usuarios es solo del admin (maquina de acceso por rol). Otro rol no monta nada ni pide datos.
  if (!canSeeApp(role, 'users')) return null
  return (
    <ConnectionGate
      hasLoaded={hasLoaded}
      failed={failed}
      isLoading={isLoading}
      onRetry={() => void reload()}
    >
      <AdminUsersContent {...props} />
    </ConnectionGate>
  )
}
