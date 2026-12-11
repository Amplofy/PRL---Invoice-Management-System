import { useState, type FormEvent, type ComponentType } from 'react'
import { CURRENT_YEAR } from '../lib/format'
import { useNavigate } from 'react-router-dom'
import {
  LogIn,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ShieldCheck,
  FlaskConical,
  ArrowRight,
  FileCheck2,
  Banknote,
  ScrollText,
  Workflow,
  Crosshair,
} from 'lucide-react'
import { supabase, isDemoMode, enterDemo, exitDemo } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { apiPost, ApiError } from '../lib/api'
import { useToast } from '../components/ui/Toast'
import BrandLogo from '../components/BrandLogo'
import PRLFlame from '../components/ui/PRLFlame'
import { assetUrl } from '../lib/assets'

const CAPABILITIES: Array<{ icon: ComponentType<{ size?: number }>; title: string; text: string }> = [
  {
    icon: FileCheck2,
    title: 'Invoice lifecycle',
    text: 'Draft, validate, approve and reject with a live contract stamp on every entry.',
  },
  {
    icon: Workflow,
    title: 'Three-tier approval',
    text: 'A cascade workflow board that keeps every tier and value visible at a glance.',
  },
  {
    icon: Banknote,
    title: 'Payment orders',
    text: 'Generate, version and archive POs the moment an invoice is approved.',
  },
  {
    icon: ScrollText,
    title: 'Immutable audit',
    text: 'Every action is stamped with actor, entity and time — fully traceable.',
  },
  {
    icon: Crosshair,
    title: 'Data Studio',
    text: 'Drop two files and compare them in the browser — a demo session never uploads your files.',
  },
]

function AuthPanel() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [demoBusy, setDemoBusy] = useState(false)
  const navigate = useNavigate()
  const toast = useToast()
  const { refresh } = useAuth()

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!supabase) {
      toast.error('Supabase not configured', 'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY')
      return
    }
    setLoading(true)
    try {
      let signedIn = false
      try {
        const data = await apiPost<{
          session?: { access_token: string; refresh_token: string }
        }>('/api/auth/login', { email, password })
        if (data.session) {
          const { error } = await supabase.auth.setSession({
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
          })
          if (error) throw error
          signedIn = true
        }
      } catch (err) {
        if (err instanceof ApiError && (err.detail as { code?: string } | undefined)?.code === 'LOGIN_FALLBACK') {
          const { error } = await supabase.auth.signInWithPassword({ email, password })
          if (error) throw error
          signedIn = true
        } else {
          throw err
        }
      }
      if (!signedIn) {
        toast.error('Sign-in failed', 'No session was returned')
        return
      }
      const me = await refresh()
      if (!me) {
        toast.error('Sign-in failed', 'This account cannot access the application')
        return
      }
      toast.success('Welcome back')
      navigate('/control-tower', { replace: true })
    } catch (err) {
      const detail = err instanceof ApiError ? (err.detail as { remainingAttempts?: number } | undefined) : undefined
      const remaining = detail?.remainingAttempts
      const extra =
        typeof remaining === 'number' && remaining > 0
          ? `${remaining} attempt${remaining === 1 ? '' : 's'} remaining before a 15-minute lockout`
          : undefined
      toast.error('Sign-in failed', extra ? `${(err as Error).message}. ${extra}` : (err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const onEnterDemo = async () => {
    setDemoBusy(true)
    enterDemo()
    try {
      await refresh()
      toast.success('Demo session started', 'Simulated data plus a local Data Studio — your files stay in this browser')
      navigate('/control-tower', { replace: true })
    } catch (err) {
      exitDemo()
      toast.error('Demo failed', (err as Error).message)
    } finally {
      setDemoBusy(false)
    }
  }

  return (
    <div className="glass-strong reveal in-view w-full max-w-[420px]">
      <div className="px-7 pb-7 pt-8 sm:px-9">
        <div className="flex items-center gap-3">
          <BrandLogo size={46} />
          <div className="min-w-0">
            <div className="text-lg font-extrabold leading-none tracking-tight">PRL-EOMS</div>
            <div className="mt-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Enterprise Operations Suite
            </div>
          </div>
        </div>

        <h1 className="mt-7 text-2xl font-extrabold tracking-tight">Welcome back</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">Sign in to your workspace to continue.</p>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[var(--text-dim)]">Email</span>
            <div className="relative">
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@prl.com.pk"
                className="input pl-10"
                autoComplete="email"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-[var(--text-dim)]">Password</span>
            <div className="relative">
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type={show ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="input pl-10 pr-10"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShow((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--text-muted)] transition hover:text-[var(--text)]"
                aria-label="Toggle password visibility"
              >
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          <button type="submit" disabled={loading} className="btn btn-primary w-full justify-center py-3!">
            {loading ? (
              <span className="flex items-center gap-2">
                <PRLFlame size={18} />
                Signing in…
              </span>
            ) : (
              <>
                <LogIn size={16} />
                Sign in
              </>
            )}
          </button>
        </form>

        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-[var(--border)]" />
          <span className="text-[0.65rem] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">
            or explore
          </span>
          <div className="h-px flex-1 bg-[var(--border)]" />
        </div>

        <button
          type="button"
          onClick={onEnterDemo}
          disabled={demoBusy}
          className="btn btn-ghost w-full justify-between border! border-[var(--border)]! px-4! py-3!"
        >
          {demoBusy ? (
            <span className="flex items-center gap-2">
              <PRLFlame size={17} />
              Spinning up demo…
            </span>
          ) : (
            <>
              <span className="flex items-center gap-2.5">
                <FlaskConical size={17} className="text-[var(--accent)]" />
                <span className="font-semibold">Explore the live demo</span>
              </span>
              <ArrowRight size={15} className="text-[var(--text-muted)]" />
            </>
          )}
        </button>
        <p className="mt-3 text-center text-[0.7rem] leading-relaxed text-[var(--text-muted)]">
          Sample invoices with simulated actions. Data Studio extracts and analyses your own files locally — nothing is uploaded.
        </p>
      </div>

      <div className="flex items-center justify-center gap-2 border-t border-[var(--border)] px-7 py-3.5 text-[0.7rem] font-medium text-[var(--text-muted)] sm:px-9">
        <ShieldCheck size={13} className="text-[var(--accent-3)]" />
        Secure · Role-based · Audited
      </div>

      {isDemoMode() && (
        <div className="flex items-center justify-center gap-2 border-t border-dashed border-[var(--border)] bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] px-7 py-2.5 text-[0.7rem] font-semibold text-[var(--accent)]">
          <FlaskConical size={13} />
          Demo session active
        </div>
      )}
    </div>
  )
}

export default function LoginPage() {
  const [photoFailed, setPhotoFailed] = useState(false)
  const photoSrc = assetUrl('/brand/prl-refinery.jpg')

  return (
    <div className="login-shell relative z-10 flex min-h-dvh">
      {/* Brand panel — facility photo as the full background under a PRL-blue scrim */}
      <aside className="relative hidden w-[44%] flex-col overflow-hidden lg:flex">
        {photoFailed ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[linear-gradient(145deg,#101a42,#203070_55%,#0b3d2a)]">
            <PRLFlame size={128} className="opacity-80" />
          </div>
        ) : (
          <img
            src={photoSrc}
            alt="Pakistan Refinery Ltd facility"
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setPhotoFailed(true)}
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(165deg, rgba(11,20,52,0.93) 0%, rgba(22,35,84,0.84) 48%, rgba(7,24,17,0.94) 100%)',
          }}
        />

        <div className="relative z-10 flex flex-1 flex-col p-10 xl:p-14">
          <div className="flex flex-1 items-center">
            <div className="max-w-md">
              <h2 className="text-[2rem] font-extrabold leading-[1.15] tracking-tight text-white xl:text-[2.4rem]">
                Run refinery operations with{' '}
                <span
                  style={{
                    background: 'linear-gradient(120deg, #ffffff, #c7d6ff 60%, #9ee6bd)',
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                  }}
                >
                  total clarity
                </span>
              </h2>
              <p className="mt-4 text-[0.95rem] leading-relaxed text-white/65">
                One cockpit for invoices, contracts, approvals and payment orders — built for the
                pace and precision your finance team works at.
              </p>

              <div className="mt-9 grid grid-cols-2 gap-x-6 gap-y-5">
                {CAPABILITIES.map(({ icon: Icon, title, text }) => (
                  <div key={title} className="flex items-start gap-3">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
                      style={{ background: 'linear-gradient(135deg, rgba(59,91,214,0.92), rgba(32,48,112,0.92))' }}
                    >
                      <Icon size={15} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[0.8rem] font-bold text-white">{title}</span>
                      <span className="mt-0.5 block text-[0.72rem] leading-snug text-white/50">{text}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 text-[0.7rem] text-white/50">
            <span>
              Built by <span className="font-semibold text-white/80">Abdul Moiz</span>
            </span>
            <span>© {CURRENT_YEAR} Pakistan Refinery Ltd</span>
          </div>
        </div>
      </aside>

      {/* Auth panel */}
      <main className="relative flex flex-1 items-center justify-center px-4 py-10 sm:px-8">
        <AuthPanel />
      </main>
    </div>
  )
}
