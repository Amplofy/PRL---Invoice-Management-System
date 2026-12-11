import { NavLink } from 'react-router-dom'
import {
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
  TableProperties,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import BrandLogo from './BrandLogo'
import { useAuth, isAdmin, hasAnyPermission } from '../lib/auth'
import { CURRENT_YEAR } from '../lib/format'

interface NavEntry {
  to: string
  label: string
  icon: LucideIcon
  adminOnly?: boolean
  anyPermission?: string[]
}

interface NavGroup {
  title: string
  entries: NavEntry[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Main',
    entries: [{ to: '/control-tower', label: 'Control Tower', icon: LayoutDashboard }],
  },
  {
    title: 'Operations',
    entries: [
      { to: '/invoices', label: 'Invoices', icon: Receipt, anyPermission: ['invoice.view'] },
      { to: '/workflow', label: 'Workflow Board', icon: Kanban, anyPermission: ['invoice.view'] },
      { to: '/contracts', label: 'Contracts', icon: FileText, anyPermission: ['contract.view'] },
      { to: '/approvals', label: 'Approvals', icon: FileCheck2, anyPermission: ['invoice.approve'] },
      { to: '/payment-orders', label: 'Payment Orders', icon: Banknote, anyPermission: ['po.approve', 'po.generate'] },
      { to: '/po-history', label: 'PO History', icon: History, anyPermission: ['po.approve', 'po.generate', 'reports.view'] },
    ],
  },
  {
    title: 'Insights',
    entries: [
      { to: '/reports', label: 'Reports', icon: BarChart3, anyPermission: ['reports.view'] },
      { to: '/audit-log', label: 'Audit Log', icon: ScrollText, anyPermission: ['audit.view'] },
      { to: '/studio', label: 'Data Studio', icon: TableProperties, anyPermission: ['compare.data', 'reports.view'] },
      { to: '/followups', label: 'Follow-ups', icon: Mail, anyPermission: ['followup.send'] },
    ],
  },
  {
    title: 'Administration',
    entries: [
      { to: '/import', label: 'Data Import', icon: Upload, anyPermission: ['import.data'] },
      { to: '/admin', label: 'Administration', icon: Settings, adminOnly: true },
      { to: '/users', label: 'Users & Roles', icon: Users, anyPermission: ['users.manage', 'roles.manage'] },
    ],
  },
]

export function SidebarNav() {
  const { user } = useAuth()
  const admin = isAdmin(user?.role)

  return (
    <nav className="scroll-y flex-1 space-y-5 px-3 pb-4">
      {NAV_GROUPS.map((group) => {
        const visible = group.entries.filter((e) => {
          if (e.adminOnly && !admin) return false
          if (e.anyPermission && !hasAnyPermission(user, e.anyPermission)) return false
          return true
        })
        if (visible.length === 0) return null
        return (
          <div key={group.title}>
            <div className="section-title px-2">{group.title}</div>
            <div className="space-y-0.5">
              {visible.map((entry) => {
                const Icon = entry.icon
                return (
                  <NavLink
                    key={entry.to}
                    to={entry.to}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                  >
                    <Icon size={18} className="nav-icon" />
                    <span>{entry.label}</span>
                  </NavLink>
                )
              })}
            </div>
          </div>
        )
      })}
    </nav>
  )
}

export default function Sidebar() {
  const { demo } = useAuth()

  return (
    <aside className="glass-strong fixed inset-y-0 left-0 z-40 hidden w-64 flex-col rounded-none! lg:flex">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <BrandLogo />
        <div>
          <div className="text-[0.95rem] font-extrabold tracking-tight leading-none gradient-text">
            PRL-EOMS
          </div>
          <div className="mt-1 text-[0.65rem] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Pakistan Refinery Ltd
          </div>
        </div>
      </div>

      <SidebarNav />

      <div className="border-t border-[var(--border)] px-5 py-4">
        <div className="sidebar-status">
          <span className="sidebar-status-dot" />
          {demo ? 'Demo workspace' : 'Secure session'}
        </div>
        <div className="mt-2 text-[0.7rem] font-medium text-[var(--text-muted)]">
          Built by <span className="font-semibold text-[var(--text-dim)]">Abdul Moiz</span>
        </div>
        <div className="mt-0.5 text-[0.65rem] text-[var(--text-muted)]">© {CURRENT_YEAR} PRL</div>
      </div>
    </aside>
  )
}
