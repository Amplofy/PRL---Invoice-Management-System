import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { ThemeProvider } from './theme'
import { ToastProvider } from './components/ui/Toast'
import { AuthProvider } from './lib/auth'
import { FyLockProvider } from './lib/FyLockProvider'
import { MasterAccessProvider } from './lib/masterAccess'
import BootScreen from './components/ui/BootScreen'
import AppShell from './components/AppShell'
import AuthGuard from './components/AuthGuard'
import LoginPage from './pages/LoginPage'
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const InvoicesPage = lazy(() => import('./pages/InvoicesPage'))
const InvoiceWorkspacePage = lazy(() => import('./pages/InvoiceWorkspacePage'))
const WorkflowPage = lazy(() => import('./pages/WorkflowPage'))
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'))
const PaymentOrdersPage = lazy(() => import('./pages/PaymentOrdersPage'))
const PoHistoryPage = lazy(() => import('./pages/PoHistoryPage'))
const ContractsPage = lazy(() => import('./pages/ContractsPage'))
const ReportsPage = lazy(() => import('./pages/ReportsPage'))
const AuditLogPage = lazy(() => import('./pages/AuditLogPage'))
const ImportPage = lazy(() => import('./pages/ImportPage'))
const FollowupsPage = lazy(() => import('./pages/FollowupsPage'))
const DataStudioPage = lazy(() => import('./pages/DataStudioPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const UsersPage = lazy(() => import('./pages/UsersPage'))

function ProtectedLayout() {
  return (
    <AuthGuard>
      <AppShell>
        <Outlet />
      </AppShell>
    </AuthGuard>
  )
}

function ProtectedAdminLayout() {
  return (
    <AuthGuard adminOnly>
      <AppShell>
        <Outlet />
      </AppShell>
    </AuthGuard>
  )
}

function ProtectedUsersLayout() {
  return (
    <AuthGuard anyPermission={['users.manage', 'roles.manage']}>
      <AppShell>
        <Outlet />
      </AppShell>
    </AuthGuard>
  )
}

function PermissionLayout({ anyPermission, children }: { anyPermission: string[]; children: ReactNode }) {
  return (
    <AuthGuard anyPermission={anyPermission}>{children}</AuthGuard>
  )
}

function ProtectedImportLayout() {
  return (
    <AuthGuard anyPermission={['import.data']}>
      <AppShell>
        <Outlet />
      </AppShell>
    </AuthGuard>
  )
}

export default function App() {
  const [booting, setBooting] = useState(() => {
    try {
      return sessionStorage.getItem('prl-eoms-booted') !== '1'
    } catch {
      return true
    }
  })

  useEffect(() => {
    try {
      sessionStorage.setItem('prl-eoms-booted', '1')
    } catch {
      // ignore
    }
  }, [])

  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <FyLockProvider>
          <MasterAccessProvider>
            {booting && <BootScreen onDone={() => setBooting(false)} />}
            <BrowserRouter>
            <Suspense fallback={<div className="flex h-screen items-center justify-center text-sm text-[var(--text-muted)]">Loading…</div>}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/" element={<ProtectedLayout />}>
                <Route index element={<DashboardPage />} />
                <Route path="control-tower" element={<DashboardPage />} />
                <Route path="invoices" element={<PermissionLayout anyPermission={['invoice.view']}><InvoicesPage /></PermissionLayout>} />
                <Route path="invoices/:id" element={<PermissionLayout anyPermission={['invoice.view']}><InvoiceWorkspacePage /></PermissionLayout>} />
                <Route path="workflow" element={<PermissionLayout anyPermission={['invoice.view']}><WorkflowPage /></PermissionLayout>} />
                <Route path="approvals" element={<PermissionLayout anyPermission={['invoice.approve']}><ApprovalsPage /></PermissionLayout>} />
                <Route path="payment-orders" element={<PermissionLayout anyPermission={['po.approve', 'po.generate']}><PaymentOrdersPage /></PermissionLayout>} />
                <Route path="po-history" element={<PermissionLayout anyPermission={['po.approve', 'po.generate', 'reports.view']}><PoHistoryPage /></PermissionLayout>} />
                <Route path="contracts" element={<PermissionLayout anyPermission={['contract.view']}><ContractsPage /></PermissionLayout>} />
                <Route path="reports" element={<PermissionLayout anyPermission={['reports.view']}><ReportsPage /></PermissionLayout>} />
                <Route path="audit-log" element={<PermissionLayout anyPermission={['audit.view']}><AuditLogPage /></PermissionLayout>} />
                <Route path="followups" element={<PermissionLayout anyPermission={['followup.send']}><FollowupsPage /></PermissionLayout>} />
                <Route path="delta" element={<Navigate to="/studio" replace />} />
                <Route path="studio" element={<PermissionLayout anyPermission={['compare.data', 'reports.view']}><DataStudioPage /></PermissionLayout>} />
                <Route path="power-graph" element={<Navigate to="/studio" replace />} />
              </Route>
              <Route path="/admin" element={<ProtectedAdminLayout />}>
                <Route index element={<AdminPage />} />
              </Route>
              <Route path="/users" element={<ProtectedUsersLayout />}>
                <Route index element={<UsersPage />} />
              </Route>
              <Route path="/import" element={<ProtectedImportLayout />}>
                <Route index element={<ImportPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/control-tower" replace />} />
            </Routes>
            </Suspense>
          </BrowserRouter>
          </MasterAccessProvider>
          </FyLockProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}
