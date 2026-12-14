import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Folder, HardDrive, Save, ShieldCheck, Users as UsersIcon } from 'lucide-react'
import { apiGet, apiPut } from '../../lib/api'
import GlassCard from '../ui/GlassCard'
import Button from '../ui/Button'
import { Field, Select } from '../ui/Field'
import Toggle from '../ui/Toggle'
import { useToast } from '../ui/Toast'
import { isDemoMode } from '../../lib/supabase'

type ArchiveAccess = 'none' | 'view' | 'save'

interface ArchiveSettings {
  rootPath: string
  rootLabel: string
  defaultAccess: ArchiveAccess
  roles: Record<string, ArchiveAccess>
  users: Record<string, ArchiveAccess>
  allowLocalSave: boolean
}

interface Role {
  id: string
  name: string
  description: string | null
}

interface User {
  id: string
  username: string
  full_name: string | null
  email: string | null
  auth_id?: string | null
  status: string | null
  roles: { name: string } | null
}

const ACCESS_LABELS: Record<ArchiveAccess, string> = {
  none: 'No access',
  view: 'View only',
  save: 'View and save',
}

function userKey(user: User): string {
  return String(user.auth_id || user.email || user.id).toLowerCase()
}

function AccessSelect({
  value,
  onChange,
  inheritLabel,
  disabled,
}: {
  value: ArchiveAccess | ''
  onChange: (value: ArchiveAccess | '') => void
  inheritLabel: string
  disabled?: boolean
}) {
  return (
    <Select
      className="input text-xs"
      value={value}
      onChange={(event) => onChange(event.target.value as ArchiveAccess | '')}
      disabled={disabled}
    >
      <option value="">{inheritLabel}</option>
      <option value="none">{ACCESS_LABELS.none}</option>
      <option value="view">{ACCESS_LABELS.view}</option>
      <option value="save">{ACCESS_LABELS.save}</option>
    </Select>
  )
}

export default function ArchiveAccessPanel() {
  const toast = useToast()
  const [settings, setSettings] = useState<ArchiveSettings | null>(null)
  const [roles, setRoles] = useState<Role[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([
      apiGet<{ settings: ArchiveSettings }>('/api/archive/admin/settings'),
      apiGet<{ roles: Role[] }>('/api/roles'),
      apiGet<{ users: User[] }>('/api/users'),
    ])
      .then(([s, r, u]) => {
        if (!active) return
        setSettings(s.settings)
        setRoles(r.roles)
        setUsers(u.users)
      })
      .catch((e: Error) => {
        if (active) toast.error('Failed to load archive settings', e.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [toast])

  const activeUsers = useMemo(
    () => users.filter((user) => user.status !== 'inactive').sort((a, b) => a.username.localeCompare(b.username)),
    [users],
  )

  const update = (patch: Partial<ArchiveSettings>) => {
    setSettings((current) => (current ? { ...current, ...patch } : current))
  }

  const updateRole = (name: string, level: ArchiveAccess | '') => {
    setSettings((current) => {
      if (!current) return current
      const roles = { ...current.roles }
      if (level) roles[name] = level
      else delete roles[name]
      return { ...current, roles }
    })
  }

  const updateUser = (key: string, level: ArchiveAccess | '') => {
    setSettings((current) => {
      if (!current) return current
      const users = { ...current.users }
      if (level) users[key] = level
      else delete users[key]
      return { ...current, users }
    })
  }

  const save = async () => {
    if (!settings) return
    setSaving(true)
    try {
      const result = await apiPut<{ settings: ArchiveSettings }>('/api/archive/admin/settings', settings)
      setSettings(result.settings)
      toast.success('Archive settings saved', result.settings.rootPath)
    } catch (e) {
      toast.error('Could not save archive settings', (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  if (loading || !settings) {
    return <GlassCard className="p-5 text-sm text-[var(--text-muted)]">Loading archive settings…</GlassCard>
  }

  return (
    <div className="space-y-4">
      {isDemoMode() && (
        <GlassCard className="border-[color-mix(in_srgb,var(--warn)_35%,var(--border))] p-4">
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[var(--warn)]" />
            <div>
              <div className="font-bold text-[var(--warn)]">Demo mode: the archive root is simulated</div>
              <p className="mt-1 text-[var(--text-muted)]">
                The path and access rules below are stored in this browser only. Server-archive saves stay in mock memory and disappear when the page reloads; nothing is written to the path above. To write to a real server folder, run live mode with the Express backend, Supabase, and a path writable by the backend process.
              </p>
            </div>
          </div>
        </GlassCard>
      )}
      <GlassCard className="p-5">
        <div className="section-title">
          <Folder size={15} className="mr-1.5 inline text-[var(--accent)]" />
          Archive root
        </div>
        <p className="mt-1 max-w-3xl text-xs text-[var(--text-muted)]">
          This is the server folder where source files are stored. Use an absolute path or a mounted network share that the backend can write to.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field label="Root directory">
            <input
              className="input font-mono text-xs"
              value={settings.rootPath}
              onChange={(event) => update({ rootPath: event.target.value })}
              placeholder="/mnt/prl-records"
            />
          </Field>
          <Field label="Display label">
            <input
              className="input"
              value={settings.rootLabel}
              onChange={(event) => update({ rootLabel: event.target.value })}
              placeholder="PRL Records Server"
              maxLength={80}
            />
          </Field>
          <Field label="Default access for everyone">
            <Select
              className="input"
              value={settings.defaultAccess}
              onChange={(event) => update({ defaultAccess: event.target.value as ArchiveAccess })}
            >
              <option value="none">{ACCESS_LABELS.none}</option>
              <option value="view">{ACCESS_LABELS.view}</option>
              <option value="save">{ACCESS_LABELS.save}</option>
            </Select>
          </Field>
          <div className="flex flex-col justify-end rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
            <span className="flex items-center gap-1.5 text-[0.62rem] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              <HardDrive size={11} /> Local downloads
            </span>
            <div className="mt-1">
              <Toggle
                checked={settings.allowLocalSave}
                onChange={(checked) => update({ allowLocalSave: checked })}
                label={settings.allowLocalSave ? 'Users may save a copy to their device' : 'Device downloads are disabled'}
              />
            </div>
          </div>
        </div>
      </GlassCard>

      <GlassCard className="p-5">
        <div className="section-title">
          <ShieldCheck size={15} className="mr-1.5 inline text-[var(--accent)]" />
          Role access
        </div>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Role access applies to every user in that role unless a user override is set below. Administrators always have full save access.
        </p>
        <div className="mt-3 space-y-2">
          {roles.map((role) => (
            <div key={role.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-bold capitalize">{role.name}</div>
                <div className="text-xs text-[var(--text-muted)]">{role.description || 'No description'}</div>
              </div>
              {role.name === 'admin' ? (
                <span className="badge badge-ok">Always save</span>
              ) : (
                <div className="w-full sm:w-52">
                  <AccessSelect
                    value={settings.roles[role.name] ?? ''}
                    onChange={(level) => updateRole(role.name, level)}
                    inheritLabel={`Default (${ACCESS_LABELS[settings.defaultAccess]})`}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </GlassCard>

      <GlassCard className="p-5">
        <div className="section-title">
          <UsersIcon size={15} className="mr-1.5 inline text-[var(--accent)]" />
          User overrides
        </div>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Override an individual user when they need different access from their role. Leave on “Inherit role” to use the role setting.
        </p>
        <div className="mt-3 space-y-2">
          {activeUsers.map((user) => {
            const key = userKey(user)
            const roleName = user.roles?.name ?? ''
            const roleAccess = settings.roles[roleName] ?? settings.defaultAccess
            const override = settings.users[key] ?? ''
            const effective = override || roleAccess
            return (
              <div key={user.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold">{user.full_name || user.username}</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {user.username} · {roleName || 'no role'} · effective: {ACCESS_LABELS[effective]}
                  </div>
                </div>
                {roleName === 'admin' ? (
                  <span className="badge badge-ok">Always save</span>
                ) : (
                  <div className="w-full sm:w-52">
                    <AccessSelect
                      value={override}
                      onChange={(level) => updateUser(key, level)}
                      inheritLabel={`Inherit role (${ACCESS_LABELS[roleAccess]})`}
                    />
                  </div>
                )}
              </div>
            )
          })}
          {activeUsers.length === 0 && <div className="text-xs text-[var(--text-muted)]">No active users found.</div>}
        </div>
      </GlassCard>

      <div className="flex justify-end">
        <Button type="button" variant="primary" onClick={save} disabled={saving}>
          <Save size={14} /> {saving ? 'Saving…' : 'Save archive settings'}
        </Button>
      </div>
    </div>
  )
}
