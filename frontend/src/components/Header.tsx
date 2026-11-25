import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, NavLink } from 'react-router-dom'
import {
  Search,
  LogOut,
  Command,
  Menu,
  X,
  FlaskConical,
  Palette,
  LayoutDashboard,
  Receipt,
  Kanban,
  FileCheck2,
  Banknote,
  FileText,
  History,
  BarChart3,
  ScrollText,
  Upload,
  Mail,
  Crosshair,
  Settings,
  Users,
} from 'lucide-react'
import ThemePanel from './ThemePanel'
import CommandPalette, { type CommandItem } from './ui/CommandPalette'
import Notifications from './ui/Notifications'
import { useAuth, isAdmin, canImportData, hasAnyPermission } from '../lib/auth'
import { initials } from '../lib/format'
import BrandLogo from './BrandLogo'
import { SidebarNav } from './Sidebar'
import { MasterAccessButton } from '../lib/masterAccess'
import LivePill from './ui/LivePill'

const TITLES: Record<string, string> = {
  '/': 'Overview',
  '/control-tower': 'Control Tower',
  '/invoices': 'Invoices',
  '/workflow': 'Workflow Board',
  '/approvals': 'Approvals',
  '/payment-orders': 'Payment Orders',
  '/po-history': 'PO History',
  '/contracts': 'Contracts',
  '/reports': 'Reports',
  '/audit-log': 'Audit Log',
  '/import': 'Data Import',
  '/followups': 'Follow-ups',
  '/delta': 'Delta Analyst',
  '/admin': 'Administration',
  '/users': 'Users & Roles',
}

const COMMAND_ITEMS: CommandItem[] = [
  { id: 'tower', label: 'Open Control Tower', icon: <LayoutDashboard size={16} />, path: '/control-tower' },
  { id: 'invoices', label: 'Browse Invoices', icon: <Receipt size={16} />, path: '/invoices' },
  { id: 'workflow', label: 'Workflow Board', icon: <Kanban size={16} />, path: '/workflow' },
  { id: 'approvals', label: 'Approve Invoices', icon: <FileCheck2 size={16} />, path: '/approvals' },
  { id: 'pos', label: 'Payment Orders', icon: <Banknote size={16} />, path: '/payment-orders' },
  { id: 'po-history', label: 'PO History', icon: <History size={16} />, path: '/po-history' },
  { id: 'contracts', label: 'Manage Contracts', icon: <FileText size={16} />, path: '/contracts' },
  { id: 'reports', label: 'View Reports', icon: <BarChart3 size={16} />, path: '/reports' },
  { id: 'audit-log', label: 'Audit Log', icon: <ScrollText size={16} />, path: '/audit-log' },
  { id: 'import', label: 'Import Data', icon: <Upload size={16} />, path: '/import' },
  { id: 'followups', label: 'Follow-up Emails', icon: <Mail size={16} />, path: '/followups' },
  { id: 'delta', label: 'Delta Analyst', icon: <Crosshair size={16} />, path: '/delta' },
  { id: 'admin', label: 'Administration', icon: <Settings size={16} />, path: '/admin' },
  { id: 'users', label: 'Users & Roles', icon: <Users size={16} />, path: '/users' },
]

function LiveClock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="hidden items-baseline gap-1.5 md:flex">
      <span className="text-sm font-bold tabular-nums">
        {now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      </span>
      <span className="text-[0.65rem] uppercase tracking-wider text-[var(--text-muted)]">
        {now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}
      </span>
    </div>
  )
}

export default function Header() {
  const { user, signOut, demo } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const paletteItems = COMMAND_ITEMS.filter((item) => {
    if (item.id === 'import') return canImportData(user)
    if (item.id === 'admin') return isAdmin(user?.role)
    if (item.id === 'users') return hasAnyPermission(user, ['users.manage', 'roles.manage'])
    return true
  })
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [themeOpen, setThemeOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    let current = false
    const onScroll = () => {
      const next = window.scrollY > 24
      if (next === current) return
      current = next
      setScrolled(next)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    const onPalette = () => setPaletteOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('prl:open-palette', onPalette)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('prl:open-palette', onPalette)
    }
  }, [])

  const title = location.pathname.startsWith('/invoices/')
    ? 'Invoice Workspace'
    : (TITLES[location.pathname] ?? 'PRL-EOMS')

  return (
    <>
      <header className="app-chrome">
      <div className={`app-header ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="flex min-w-0 items-center gap-3">
          <button
            onClick={() => setMobileOpen(true)}
            className="btn btn-ghost btn-icon lg:hidden"
            aria-label="Open navigation"
          >
            <Menu size={18} />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="app-header-title truncate font-extrabold tracking-tight leading-none">{title}</span>
              {demo && (
                <span className="badge badge-info px-2! py-0.5! text-[0.62rem]">
                  <FlaskConical size={10} /> Demo
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate text-[0.7rem] text-[var(--text-muted)]">
              Pakistan Refinery Ltd — Enterprise Operations
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 md:gap-2.5">
          <LivePill showAge={false} className="hidden xl:inline-flex" />
          <LiveClock />
          <button
            onClick={() => setPaletteOpen(true)}
            className="btn btn-ghost btn-sm hidden md:flex"
            title="Search (Ctrl+K)"
          >
            <Search size={16} />
            <span className="text-[var(--text-muted)]">Search…</span>
            <span className="ml-1 flex items-center gap-0.5 rounded border border-[var(--border)] px-1 text-[0.65rem] text-[var(--text-muted)]">
              <Command size={10} /> K
            </span>
          </button>
          <button onClick={() => setPaletteOpen(true)} className="btn btn-ghost btn-icon md:hidden" aria-label="Search">
            <Search size={16} />
          </button>
          <div className="btn-cluster">
            <button
              onClick={() => setThemeOpen((v) => !v)}
              className="btn btn-ghost btn-icon"
              title="Appearance"
              aria-label="Appearance settings"
            >
              <Palette size={16} />
            </button>
            <Notifications />
            <MasterAccessButton />
          </div>
          <div className="btn-cluster">
            <button
              onClick={() => navigate('/control-tower')}
              className="flex items-center gap-2 rounded-md py-0.5 pl-0.5 pr-1.5 transition hover:bg-[var(--surface-hover)]"
              title={user?.email ?? 'Account'}
            >
              <span
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[0.65rem] font-bold text-white"
                style={{ background: 'var(--gradient-primary)' }}
              >
                {initials(user?.name ?? user?.email)}
              </span>
              <span className="hidden max-w-[120px] truncate text-sm font-semibold sm:block">
                {user?.name ?? user?.email}
              </span>
              <span className="hidden rounded-md px-1.5 py-0.5 text-[0.6rem] font-bold uppercase tracking-wide text-[var(--text-dim)] sm:block">
                {user?.role ?? 'viewer'}
              </span>
            </button>
            <button onClick={() => signOut()} className="btn btn-ghost btn-icon" title="Sign out" aria-label="Sign out">
              <LogOut size={16} />
            </button>
          </div>
        </div>
        <span className="header-energy-line" aria-hidden />
      </div>
      </header>
      <div className="app-chrome-spacer" aria-hidden />

      {/* Mobile drawer — portal escapes the header's backdrop-filter containing block */}
      {createPortal(
        <div
          className={`fixed inset-0 z-50 transition lg:hidden ${
            mobileOpen ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div
            className={`absolute inset-0 bg-black/50 backdrop-blur-sm transition-opacity ${mobileOpen ? 'opacity-100' : 'opacity-0'}`}
            onClick={() => setMobileOpen(false)}
          />
          <div
            className={`glass-strong absolute inset-y-0 left-0 flex w-72 flex-col !rounded-none transition-transform duration-300 ease-out ${
              mobileOpen ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            <div className="flex items-center justify-between px-5 pb-4 pt-5">
              <div className="flex items-center gap-3">
                <BrandLogo />
                <div>
                  <div className="text-[0.9rem] font-extrabold leading-none gradient-text">PRL-EOMS</div>
                  <div className="mt-1 text-[0.62rem] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Pakistan Refinery Ltd
                  </div>
                </div>
              </div>
              <button onClick={() => setMobileOpen(false)} className="btn btn-ghost btn-icon" aria-label="Close navigation">
                <X size={18} />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <SidebarNav />
            </div>
            <div className="border-t border-[var(--border)] px-5 py-4">
              <NavLink
                to="/control-tower"
                className="flex items-center gap-2 text-[0.7rem] font-medium text-[var(--text-muted)]"
              >
                <span className="font-semibold text-[var(--text-dim)]">{user?.name ?? user?.email}</span>
                <span className="rounded-md px-1.5 py-0.5 text-[0.6rem] font-bold uppercase text-[var(--accent)]">
                  {user?.role}
                </span>
              </NavLink>
              <div className="mt-0.5 text-[0.65rem] text-[var(--text-muted)]">
                Built by Abdul Moiz · © {new Date().getFullYear()} PRL
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {themeOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-40"
            onMouseDown={(e) => {
              e.stopPropagation()
              setThemeOpen(false)
            }}
          >
            <div className="absolute right-4 top-[4.5rem] md:right-6" onMouseDown={(e) => e.stopPropagation()}>
              <ThemePanel onClose={() => setThemeOpen(false)} />
            </div>
          </div>,
          document.body,
        )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} />
    </>
  )
}
