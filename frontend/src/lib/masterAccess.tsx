import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { isDemoMode } from './supabase'
import { isAdmin, useAuth } from './auth'
import { apiPost, MASTER_TOKEN_KEY } from './api'
import Modal from '../components/ui/Modal'
import Button from '../components/ui/Button'
import { Field } from '../components/ui/Field'

const DEMO_TOKEN = 'demo'
const DEMO_PASSWORD = 'admin'

interface MasterAccessContextValue {
  unlocked: boolean
  canUnlock: boolean
  requestUnlock: () => void
  lock: () => void
}

const MasterAccessContext = createContext<MasterAccessContextValue | null>(null)

function tokenExpired(token: string): boolean {
  if (token === DEMO_TOKEN) return false
  try {
    const encoded = (token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(encoded)) as { exp?: number }
    return !payload.exp || payload.exp * 1000 <= Date.now()
  } catch {
    return true
  }
}

function sessionToken(): string | null {
  try {
    const token = sessionStorage.getItem(MASTER_TOKEN_KEY)
    if (!token) return null
    if (tokenExpired(token)) {
      sessionStorage.removeItem(MASTER_TOKEN_KEY)
      return null
    }
    return token
  } catch {
    return null
  }
}

function writeSession(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(MASTER_TOKEN_KEY, token)
    else sessionStorage.removeItem(MASTER_TOKEN_KEY)
  } catch {
    /* ignore */
  }
}

export function MasterAccessProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const canUnlock = isAdmin(user?.role)
  const [unlocked, setUnlocked] = useState(() => Boolean(sessionToken()))
  const [promptOpen, setPromptOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const demo = isDemoMode()

  useEffect(() => {
    if (!canUnlock && unlocked) {
      setUnlocked(false)
      writeSession(null)
    }
  }, [canUnlock, unlocked])

  useEffect(() => {
    if (!unlocked) return
    const id = window.setInterval(() => {
      if (!sessionToken()) {
        setUnlocked(false)
        writeSession(null)
      }
    }, 30_000)
    return () => window.clearInterval(id)
  }, [unlocked])

  const lock = useCallback(() => {
    setUnlocked(false)
    writeSession(null)
    setPromptOpen(false)
    setPassword('')
    setError('')
  }, [])

  const requestUnlock = useCallback(() => {
    if (!canUnlock) return
    if (unlocked) {
      lock()
      return
    }
    setError('')
    setPassword('')
    setPromptOpen(true)
  }, [canUnlock, unlocked, lock])

  const submit = async () => {
    if (!password.trim()) {
      setError('Enter your password')
      return
    }
    setBusy(true)
    setError('')
    try {
      let token = DEMO_TOKEN
      if (demo) {
        if (password !== DEMO_PASSWORD) {
          setError('Password incorrect')
          return
        }
      } else {
        if (!user?.email) {
          setError('Sign-in is not available')
          return
        }
        const grant = await apiPost<{ token: string }>('/api/master-access/unlock', { password })
        token = grant.token
      }
      writeSession(token)
      setUnlocked(true)
      setPromptOpen(false)
      setPassword('')
    } catch (err) {
      setError((err as Error).message || 'Password incorrect')
    } finally {
      setBusy(false)
    }
  }

  const value = useMemo<MasterAccessContextValue>(
    () => ({ unlocked: canUnlock && unlocked, canUnlock, requestUnlock, lock }),
    [canUnlock, unlocked, requestUnlock, lock],
  )

  return (
    <MasterAccessContext.Provider value={value}>
      {children}
      <Modal
        open={promptOpen}
        onClose={() => { if (!busy) setPromptOpen(false) }}
        title="Enable master access"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPromptOpen(false)} disabled={busy}>Cancel</Button>
            <Button variant="primary" onClick={() => void submit()} disabled={busy}>
              <ShieldCheck size={15} /> {busy ? 'Checking…' : 'Unlock'}
            </Button>
          </>
        }
      >
        <p className="mb-3 text-sm text-[var(--text-dim)]">
          Master access lets you override auto-generated fields and select closed or expired contracts. Confirm with your password.
        </p>
        <Field label="Password" error={error || undefined}>
          <input
            className={`input ${error ? 'invalid' : ''}`}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
          />
        </Field>
        {demo && (
          <p className="mt-2 text-xs text-[var(--text-muted)]">Demo password: {DEMO_PASSWORD}</p>
        )}
      </Modal>
    </MasterAccessContext.Provider>
  )
}

export function useMasterAccess(): MasterAccessContextValue {
  const ctx = useContext(MasterAccessContext)
  if (!ctx) throw new Error('useMasterAccess must be used within MasterAccessProvider')
  return ctx
}

export function MasterAccessButton() {
  const { canUnlock, unlocked, requestUnlock } = useMasterAccess()
  if (!canUnlock) return null
  return (
    <button
      type="button"
      className={`btn btn-sm ${unlocked ? 'btn-warn' : 'btn-ghost'}`}
      onClick={requestUnlock}
      title={unlocked ? 'Turn off master access' : 'Enable master access'}
      aria-pressed={unlocked}
    >
      <KeyRound size={14} />
      <span className="hidden sm:inline">{unlocked ? 'Master on' : 'Master access'}</span>
    </button>
  )
}
