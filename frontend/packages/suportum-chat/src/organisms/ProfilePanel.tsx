import { useState, useEffect } from 'react'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { apiClient, ApiError } from '../lib/api'
import { UserRound } from 'lucide-react'
import { Avatar } from '../atoms/Avatar'
import { Input } from '../atoms/Input'
import { Spinner } from '../atoms/Spinner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsField } from '../molecules/SettingsField'
import { RoleBadge } from '../molecules/RoleBadge'
import type { User } from '../store/userStore'

// Texto del codigo de error; un codigo sin traduccion cae en el error generico.
function errorText(t: (key: string) => string, code: string): string {
  const key = `errors.${code}`
  const text = t(key)
  return text === key ? t('errors.INTERNAL_ERROR') : text
}

interface ProfilePanelProps {
  apiUrl: string
}

export function ProfilePanel({ apiUrl: _apiUrl }: ProfilePanelProps) {
  const { t } = useI18n()
  const { userId } = useAuthStore()

  const [profile, setProfile] = useState<User | null>(null)
  const [isLoadingProfile, setIsLoadingProfile] = useState(true)

  // Username change state
  const [newUsername, setNewUsername] = useState('')
  const [usernameError, setUsernameError] = useState<string | null>(null)
  const [isSavingUsername, setIsSavingUsername] = useState(false)
  const [usernameSaved, setUsernameSaved] = useState(false)

  // Password change state
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [isSavingPassword, setIsSavingPassword] = useState(false)
  const [passwordSaved, setPasswordSaved] = useState(false)

  useEffect(() => {
    if (!userId) return
    setIsLoadingProfile(true)
    apiClient
      .get<{ user: User }>(`/api/v1/users/${userId}`)
      .then((res) => {
        setProfile(res.user)
        setNewUsername(res.user.username)
      })
      .catch(() => {
        // silently ignore; show empty state
      })
      .finally(() => {
        setIsLoadingProfile(false)
      })
  }, [userId])

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!profile) return
    setUsernameError(null)
    setUsernameSaved(false)
    setIsSavingUsername(true)
    try {
      const res = await apiClient.patch<{ user: User }>(`/api/v1/users/${profile.id}`, {
        username: newUsername,
      })
      setProfile(res.user)
      setNewUsername(res.user.username)
      setUsernameSaved(true)
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'INTERNAL_ERROR'
      setUsernameError(errorText(t, code))
    } finally {
      setIsSavingUsername(false)
    }
  }

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!profile) return
    setPasswordError(null)
    setPasswordSaved(false)

    if (newPassword !== confirmPassword) {
      setPasswordError(t('errors.VALIDATION_ERROR'))
      return
    }

    if (newPassword.length < 8) {
      setPasswordError(t('errors.VALIDATION_ERROR'))
      return
    }

    setIsSavingPassword(true)
    try {
      await apiClient.patch<{ user: User }>(`/api/v1/users/${profile.id}`, {
        password: newPassword,
      })
      setNewPassword('')
      setConfirmPassword('')
      setPasswordSaved(true)
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'INTERNAL_ERROR'
      setPasswordError(errorText(t, code))
    } finally {
      setIsSavingPassword(false)
    }
  }

  if (isLoadingProfile) {
    return (
      <div className="settings__loading">
        <Spinner size="md" label={t('common.loading')} />
      </div>
    )
  }

  if (!profile) {
    return (
      <div className="settings__loading">
        <p className="settings-field__hint">{t('errors.USER_NOT_FOUND')}</p>
      </div>
    )
  }

  const usernameFeedback: Feedback | null = usernameError
    ? { type: 'error', message: usernameError }
    : usernameSaved ? { type: 'success', message: t('settings.saved') } : null
  const passwordFeedback: Feedback | null = passwordError
    ? { type: 'error', message: passwordError }
    : passwordSaved ? { type: 'success', message: t('settings.saved') } : null

  return (
    <SettingsFrame title={t('users.profile.title')}>
        <SettingsSection title={t('settings.personal.account.title')} description={t('settings.personal.account.description')} icon={UserRound}>
          <div className="settings__center">
            <Avatar username={profile.username} size="lg" />
            <p className="settings__username">{profile.username}</p>
            <p className="settings__email">{profile.email}</p>
            <RoleBadge role={profile.role} />
          </div>

          <form className="settings-section__body" onSubmit={(e) => { void handleSaveUsername(e) }}>
            <SettingsField label={t('users.profile.changeUsername')} htmlFor="profile-username">
              <Input
                id="profile-username"
                value={newUsername}
                onChange={(e) => { setNewUsername(e.target.value); setUsernameSaved(false) }}
                minLength={3}
                maxLength={30}
                required
                autoComplete="username"
              />
            </SettingsField>
            <FeedbackBanner feedback={usernameFeedback} effect="none" />
            <button type="submit" className="settings__save" disabled={isSavingUsername || newUsername === profile.username}>
              {isSavingUsername ? <Spinner size="sm" label={t('common.loading')} /> : t('common.save')}
            </button>
          </form>

          <form className="settings-section__body" onSubmit={(e) => { void handleSavePassword(e) }}>
            <SettingsField label={t('users.profile.changePassword')} htmlFor="profile-new-password">
              <Input
                id="profile-new-password"
                type="password"
                value={newPassword}
                onChange={(e) => { setNewPassword(e.target.value); setPasswordSaved(false) }}
                placeholder={t('users.profile.newPassword')}
                required
                minLength={8}
                autoComplete="new-password"
              />
              <Input
                id="profile-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => { setConfirmPassword(e.target.value); setPasswordSaved(false) }}
                placeholder={t('users.profile.confirmPassword')}
                ariaLabel={t('users.profile.confirmPassword')}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </SettingsField>
            <FeedbackBanner feedback={passwordFeedback} effect="none" />
            <button type="submit" className="settings__save" disabled={isSavingPassword}>
              {isSavingPassword ? <Spinner size="sm" label={t('common.loading')} /> : t('users.profile.changePassword')}
            </button>
          </form>
        </SettingsSection>
    </SettingsFrame>
  )
}
