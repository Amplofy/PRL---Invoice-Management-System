import { parseLocalGroups } from './importParser'
import { currentFiscalYear, fiscalOf, invoiceBudgetDate, invoiceBudgetFy, isClosedFiscalYear, nearbyFiscalYears } from './fiscal'
import { hashFyPassword, LOCKED_FY_MESSAGE, normalizeUnlockPassword, verifyFyPassword } from './fyCrypto'
import { vendorNameOf } from './relations'
import { accrualForFy, invoiceAccrualAmount, isBudgetIncrease, isUnpaidPriorYearInvoice, parseReleasedVia } from './accrual'
import { normalizeLocations, type InvoiceServiceLike } from './invoice'
import { buildArchiveFileName } from './archiveNaming'

const R_ADMIN = '00000000-0000-0000-0000-000000000001'
const R_APPROVER = '00000000-0000-0000-0000-000000000002'
const R_PROCESSOR = '00000000-0000-0000-0000-000000000003'
const R_VIEWER = '00000000-0000-0000-0000-000000000004'
const R_AUDITOR = '00000000-0000-0000-0000-000000000005'
const R_FINANCE = '00000000-0000-0000-0000-000000000006'

const V_ABDUL = '00000000-0000-0000-0000-000000000101'
const V_KARACHI = '00000000-0000-0000-0000-000000000102'
const V_DELTA = '00000000-0000-0000-0000-000000000103'

const C_BH = '00000000-0000-0000-0000-000000000201'
const C_TH = '00000000-0000-0000-0000-000000000202'
const C_SM = '00000000-0000-0000-0000-000000000203'
const C_OLD = '00000000-0000-0000-0000-000000000204'

const SM_IN_DRAFT = '00000000-0000-0000-0000-000000000401'
const SM_IN_QTY = '00000000-0000-0000-0000-000000000402'
const SM_OUT_LOAD = '00000000-0000-0000-0000-000000000403'
const SM_OUT_UNLOAD = '00000000-0000-0000-0000-000000000404'
const SM_ST_DIP = '00000000-0000-0000-0000-000000000405'
const SM_ST_LINE = '00000000-0000-0000-0000-000000000406'

const P_DRAFT = '00000000-0000-0000-0000-000000000501'
const P_QTY = '00000000-0000-0000-0000-000000000502'
const P_LOAD = '00000000-0000-0000-0000-000000000503'
const P_UNLOAD = '00000000-0000-0000-0000-000000000504'
const P_DIP = '00000000-0000-0000-0000-000000000505'
const P_LINE = '00000000-0000-0000-0000-000000000506'

const PERMISSION_IDS = [
  'invoice.view', 'invoice.create', 'invoice.update', 'invoice.delete', 'invoice.approve',
  'invoice.reject', 'po.generate', 'contract.view', 'contract.create', 'contract.update',
  'contract.delete', 'vendor.manage', 'import.data', 'delta.data', 'followup.send',
  'reports.view', 'users.manage', 'roles.manage', 'settings.manage',
  'po.approve',
]

interface Permission { id: string; name: string; category: string }
interface Role { id: string; name: string; description: string; color: string; role_permissions: { permission_id: string }[] }
interface UserRow {
  id: string
  username: string
  full_name: string
  email: string
  role_id: string | null
  status: string
  auth_id: string | null
  last_login: string | null
  can_sign_in?: boolean
  roles: { name: string; color: string } | null
}
interface Vendor { id: string; name: string; email: string | null; created_at: string; updated_at: string }
interface VendorEmail { id: string; vendor_id: string; email: string; label: string; is_primary: boolean }
interface ProductRow {
  id: string
  code: string
  name: string
  category: string
  unit: string
  description: string
  status: 'Active' | 'Inactive'
  created_at: string
  updated_at: string
}
interface ContractService {
  id: string
  contract_id: string
  service_matrix_id: string
  product_id: string | null
  t1: string
  t2: string | null
  t3: string | null
}
interface Contract {
  id: string
  contract_no: string
  vendor_id: string | null
  service: string | null
  start_date: string | null
  end_date: string | null
  value: number
  status: string
  vendors: { name: string; email: string | null }[] | null
  services?: Array<{
    id: string
    t1: string
    t2: string | null
    t3: string | null
    product_id: string | null
    product_name: string | null
    product_code: string | null
  }>
}
interface ServiceRow {
  id: string
  t1: string
  t2: string | null
  t3: string | null
  product_id: string | null
  cost_element: string | null
  tanker_required: boolean
  trips: boolean
  locations: string[]
}
interface CostRow { code: string; name: string | null }
interface Setting { key: string; value: string }
interface Invoice {
  id: string
  serial_no: string | null
  processing_date: string | null
  contract_id: string | null
  invoice_no: string
  invoice_date: string | null
  t1: string | null
  t2: string | null
  t3: string | null
  product_id: string | null
  product: string | null
  location: string | null
  tanker_name: string | null
  trips: number | null
  item_no: string | null
  cost_element: string | null
  service_from: string | null
  service_to: string | null
  amount: number
  status: string
  approved_by: string | null
  approved_date: string | null
  approved_amount: number | null
  remarks: string | null
  row_version: number
  created_at: string
  created_by: string | null
  updated_at: string
  updated_by: string | null
  services?: InvoiceServiceLike[] | null
  contracts: unknown
}
interface PoVersion {
  id: string
  invoice_id: string
  serial_no: string
  generated_at: string
  generated_by: string | null
  status: string
  amount: number
  finance_approved_by: string | null
  finance_approved_at: string | null
  finance_remarks: string | null
  released_amount: number | null
  released_by: string | null
  released_at: string | null
  released_via: string | null
  release_reference: string | null
}
interface PoHistoryRow {
  id: string
  po_id: string
  invoice_id: string | null
  action: string
  actor: string | null
  amount: number | null
  remarks: string | null
  created_at: string
}
interface AuditEntry { id: string; timestamp: string; user_email: string | null; action: string; entity_type: string | null; entity_id: string | null; summary: string | null; entity: string | null; description: string | null }
interface BudgetLine { id: string; fy: string; cost_element: string; amount: number; notes: string }

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `demo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function iso(d: string): string {
  return new Date(d).toISOString()
}

function nowIso(): string {
  return new Date().toISOString()
}

function daysFromNow(d: string): number {
  return Math.round((new Date(d).getTime() - Date.now()) / 86400000)
}

const permissions: Permission[] = PERMISSION_IDS.map((id) => {
  const names: Record<string, [string, string]> = {
    'invoice.view': ['View Invoices', 'Invoices'],
    'invoice.create': ['Create Invoices', 'Invoices'],
    'invoice.update': ['Update Invoices', 'Invoices'],
    'invoice.delete': ['Delete Invoices', 'Invoices'],
    'invoice.approve': ['Approve Invoices', 'Invoices'],
    'invoice.reject': ['Reject Invoices', 'Invoices'],
    'po.generate': ['Generate Payment Orders', 'Invoices'],
    'po.approve': ['Approve Payment Orders', 'Finance'],
    'contract.view': ['View Contracts', 'Contracts'],
    'contract.create': ['Create Contracts', 'Contracts'],
    'contract.update': ['Update Contracts', 'Contracts'],
    'contract.delete': ['Delete Contracts', 'Contracts'],
    'vendor.manage': ['Manage Vendors', 'Contracts'],
    'import.data': ['Import Data', 'Data'],
    'delta.data': ['Data Studio', 'Data'],
    'followup.send': ['Send Follow-up Emails', 'Data'],
    'reports.view': ['View Reports', 'Reports'],
    'users.manage': ['Manage Users', 'Administration'],
    'roles.manage': ['Manage Roles', 'Administration'],
    'settings.manage': ['Manage Settings', 'Administration'],
  }
  const [name, category] = names[id]
  return { id, name, category }
})

const rolePerms: Record<string, string[]> = {
  [R_ADMIN]: PERMISSION_IDS,
  [R_APPROVER]: ['invoice.view', 'invoice.approve', 'invoice.reject', 'contract.view', 'reports.view'],
  [R_PROCESSOR]: ['invoice.view', 'invoice.create', 'invoice.update', 'contract.view', 'reports.view'],
  [R_VIEWER]: ['invoice.view', 'contract.view'],
  [R_AUDITOR]: ['invoice.view', 'contract.view', 'reports.view'],
  [R_FINANCE]: ['invoice.view', 'contract.view', 'reports.view', 'po.approve'],
}

const roles: Role[] = [
  { id: R_ADMIN, name: 'admin', description: 'Full system access', color: '#60a5fa', role_permissions: rolePerms[R_ADMIN].map((permission_id) => ({ permission_id })) },
  { id: R_APPROVER, name: 'approver', description: 'Review and approve invoices', color: '#34d399', role_permissions: rolePerms[R_APPROVER].map((permission_id) => ({ permission_id })) },
  { id: R_PROCESSOR, name: 'processor', description: 'Create and process invoices', color: '#f472b6', role_permissions: rolePerms[R_PROCESSOR].map((permission_id) => ({ permission_id })) },
  { id: R_VIEWER, name: 'viewer', description: 'Read-only access', color: '#94a3b8', role_permissions: rolePerms[R_VIEWER].map((permission_id) => ({ permission_id })) },
  { id: R_AUDITOR, name: 'auditor', description: 'Reports and audit access', color: '#fbbf24', role_permissions: rolePerms[R_AUDITOR].map((permission_id) => ({ permission_id })) },
  { id: R_FINANCE, name: 'finance', description: 'Final pay-order approval and payment release', color: '#22d3ee', role_permissions: rolePerms[R_FINANCE].map((permission_id) => ({ permission_id })) },
]

const roleById = (id: string | null): { name: string; color: string } | null => {
  const r = roles.find((x) => x.id === id)
  return r ? { name: r.name, color: r.color } : null
}

const users: UserRow[] = [
  { id: '00000000-0000-0000-0000-000000000301', username: 'a.malik', full_name: 'Abdul Moiz', email: 'a.malik@prl.com.pk', role_id: R_ADMIN, status: 'active', auth_id: 'demo-admin-id', last_login: iso('2026-09-08T09:15:00Z'), can_sign_in: true, roles: roleById(R_ADMIN) },
  { id: '00000000-0000-0000-0000-000000000302', username: 'approver', full_name: 'S. Khan', email: 's.khan@prl.com.pk', role_id: R_APPROVER, status: 'active', auth_id: '00000000-0000-0000-0000-000000000302', last_login: iso('2026-09-07T14:02:00Z'), can_sign_in: true, roles: roleById(R_APPROVER) },
  { id: '00000000-0000-0000-0000-000000000303', username: 'processor', full_name: 'R. Ahmed', email: 'r.ahmed@prl.com.pk', role_id: R_PROCESSOR, status: 'active', auth_id: null, last_login: null, can_sign_in: false, roles: roleById(R_PROCESSOR) },
  { id: '00000000-0000-0000-0000-000000000304', username: 'finance', full_name: 'F. Hussain', email: 'f.hussain@prl.com.pk', role_id: R_FINANCE, status: 'active', auth_id: '00000000-0000-0000-0000-000000000304', last_login: iso('2026-09-08T08:40:00Z'), can_sign_in: true, roles: roleById(R_FINANCE) },
]

const vendors: Vendor[] = [
  { id: V_ABDUL, name: 'M/s Abdul Moiz Enterprises', email: 'surveyor1@example.com', created_at: iso('2026-01-05'), updated_at: iso('2026-01-05') },
  { id: V_KARACHI, name: 'M/s Karachi Surveyors', email: 'surveyor2@example.com', created_at: iso('2026-01-05'), updated_at: iso('2026-01-05') },
  { id: V_DELTA, name: 'M/s Delta Marine Services', email: 'surveyor3@example.com', created_at: iso('2026-01-05'), updated_at: iso('2026-01-05') },
]

const vendorEmails: VendorEmail[] = [
  { id: uid(), vendor_id: V_ABDUL, email: 'surveyor1@example.com', label: 'surveyor', is_primary: true },
  { id: uid(), vendor_id: V_ABDUL, email: 'billing@abdulmoiz.example', label: 'billing', is_primary: false },
  { id: uid(), vendor_id: V_KARACHI, email: 'surveyor2@example.com', label: 'surveyor', is_primary: true },
  { id: uid(), vendor_id: V_KARACHI, email: 'ops@karachisurveyors.example', label: 'ops', is_primary: false },
  { id: uid(), vendor_id: V_DELTA, email: 'surveyor3@example.com', label: 'surveyor', is_primary: true },
]

const contracts: Contract[] = [
  { id: C_BH, contract_no: 'BH-LD-26', vendor_id: V_ABDUL, service: 'Surveying', start_date: '2026-01-01', end_date: '2026-12-31', value: 5000000, status: 'Open', vendors: [{ name: 'M/s Abdul Moiz Enterprises', email: 'surveyor1@example.com' }] },
  { id: C_TH, contract_no: 'TH-14-26', vendor_id: V_KARACHI, service: 'Tanker Handling', start_date: '2026-01-01', end_date: '2026-12-31', value: 8000000, status: 'Open', vendors: [{ name: 'M/s Karachi Surveyors', email: 'surveyor2@example.com' }] },
  { id: C_SM, contract_no: 'SM-09-26', vendor_id: V_DELTA, service: 'Stock Measurement', start_date: '2026-01-01', end_date: '2026-12-31', value: 3500000, status: 'Open', vendors: [{ name: 'M/s Delta Marine Services', email: 'surveyor3@example.com' }] },
  { id: C_OLD, contract_no: 'OLD-21-22', vendor_id: V_ABDUL, service: 'Surveying', start_date: '2021-07-01', end_date: '2022-06-30', value: 1200000, status: 'Closed', vendors: [{ name: 'M/s Abdul Moiz Enterprises', email: 'surveyor1@example.com' }] },
]

const contractById = (id: string | null): Contract | null => contracts.find((c) => c.id === id) ?? null

function embedContract(c: Contract | null): { contract_no: string; service: string; vendors: { name: string; email: string | null }[] } | null {
  if (!c) return null
  const v = vendors.find((x) => x.id === c.vendor_id)
  return { contract_no: c.contract_no, service: c.service ?? '', vendors: v ? [{ name: v.name, email: v.email }] : [] }
}

function reassignContractVendor(contractId: string | null | undefined, vendorId: unknown, masterAccess: unknown): void {
  if (vendorId == null || vendorId === '') return
  if (!masterAccess) fail('Changing invoice vendor requires Master Access')
  if (!contractId) fail('Select a contract before changing vendor')
  const c = contractById(String(contractId))
  if (!c) fail('Contract not found')
  const v = vendors.find((x) => x.id === String(vendorId))
  if (!v) fail('Vendor not found')
  c.vendor_id = v.id
  c.vendors = [{ name: v.name, email: v.email }]
}

const products: ProductRow[] = [
  { id: P_DRAFT, code: 'SUR-DRAFT', name: 'Draft Survey', category: 'Surveying', unit: 'survey', description: 'Draft survey product used for inward marine surveys', status: 'Active', created_at: nowIso(), updated_at: nowIso() },
  { id: P_QTY, code: 'SUR-QTY', name: 'Quantity Survey', category: 'Surveying', unit: 'survey', description: 'Quantity survey product used for inward marine surveys', status: 'Active', created_at: nowIso(), updated_at: nowIso() },
  { id: P_LOAD, code: 'TH-LOAD', name: 'Tanker Loading', category: 'Tanker Handling', unit: 'trip', description: 'Tanker loading product used for outward handling', status: 'Active', created_at: nowIso(), updated_at: nowIso() },
  { id: P_UNLOAD, code: 'TH-UNLOAD', name: 'Tanker Unloading', category: 'Tanker Handling', unit: 'trip', description: 'Tanker unloading product used for outward handling', status: 'Active', created_at: nowIso(), updated_at: nowIso() },
  { id: P_DIP, code: 'SM-DIP', name: 'Tank Dipping', category: 'Stock Measurement', unit: 'survey', description: 'Tank dipping product used for storage measurement', status: 'Active', created_at: nowIso(), updated_at: nowIso() },
  { id: P_LINE, code: 'SM-LINE', name: 'Line Survey', category: 'Stock Measurement', unit: 'survey', description: 'Line survey product used for storage measurement', status: 'Active', created_at: nowIso(), updated_at: nowIso() },
]

const serviceMatrix: ServiceRow[] = [
  { id: SM_IN_DRAFT, t1: 'Inward', t2: 'Surveying', t3: 'Draft Survey', product_id: P_DRAFT, cost_element: 'SUR', tanker_required: true, trips: false, locations: ['Keamari', 'Port Qasim'] },
  { id: SM_IN_QTY, t1: 'Inward', t2: 'Surveying', t3: 'Quantity Survey', product_id: P_QTY, cost_element: 'SUR', tanker_required: false, trips: false, locations: [] },
  { id: SM_OUT_LOAD, t1: 'Outward', t2: 'Tanker Handling', t3: 'Loading', product_id: P_LOAD, cost_element: 'THL', tanker_required: true, trips: true, locations: ['Keamari', 'Port Qasim'] },
  { id: SM_OUT_UNLOAD, t1: 'Outward', t2: 'Tanker Handling', t3: 'Unloading', product_id: P_UNLOAD, cost_element: 'THL', tanker_required: true, trips: true, locations: ['Keamari'] },
  { id: SM_ST_DIP, t1: 'Storage', t2: 'Stock Measurement', t3: 'Tank Dipping', product_id: P_DIP, cost_element: 'SM', tanker_required: false, trips: false, locations: [] },
  { id: SM_ST_LINE, t1: 'Storage', t2: 'Stock Measurement', t3: 'Line Survey', product_id: P_LINE, cost_element: 'SM', tanker_required: false, trips: false, locations: [] },
]

const contractServices: ContractService[] = [
  { id: uid(), contract_id: C_BH, service_matrix_id: SM_IN_DRAFT, product_id: P_DRAFT, t1: 'Inward', t2: 'Surveying', t3: 'Draft Survey' },
  { id: uid(), contract_id: C_BH, service_matrix_id: SM_IN_QTY, product_id: P_QTY, t1: 'Inward', t2: 'Surveying', t3: 'Quantity Survey' },
  { id: uid(), contract_id: C_TH, service_matrix_id: SM_OUT_LOAD, product_id: P_LOAD, t1: 'Outward', t2: 'Tanker Handling', t3: 'Loading' },
  { id: uid(), contract_id: C_TH, service_matrix_id: SM_OUT_UNLOAD, product_id: P_UNLOAD, t1: 'Outward', t2: 'Tanker Handling', t3: 'Unloading' },
  { id: uid(), contract_id: C_SM, service_matrix_id: SM_ST_DIP, product_id: P_DIP, t1: 'Storage', t2: 'Stock Measurement', t3: 'Tank Dipping' },
  { id: uid(), contract_id: C_SM, service_matrix_id: SM_ST_LINE, product_id: P_LINE, t1: 'Storage', t2: 'Stock Measurement', t3: 'Line Survey' },
  { id: uid(), contract_id: C_OLD, service_matrix_id: SM_IN_DRAFT, product_id: P_DRAFT, t1: 'Inward', t2: 'Surveying', t3: 'Draft Survey' },
]

function servicesOf(contractId: string) {
  return contractServices
    .filter((s) => s.contract_id === contractId)
    .map((s) => {
      const p = products.find((x) => x.id === s.product_id)
      return {
        id: s.id,
        t1: s.t1,
        t2: s.t2,
        t3: s.t3,
        product_id: s.product_id,
        product_name: p?.name ?? null,
        product_code: p?.code ?? null,
      }
    })
}

function replaceContractServices(
  contractId: string,
  rows: Array<{ t1: string; t2?: string | null; t3?: string | null; service_matrix_id?: string; product_id?: string | null }>,
) {
  for (let i = contractServices.length - 1; i >= 0; i--) {
    if (contractServices[i].contract_id === contractId) contractServices.splice(i, 1)
  }
  for (const row of rows) {
    const matrixRow = row.service_matrix_id
      ? serviceMatrix.find((m) => m.id === row.service_matrix_id)
      : serviceMatrix.find(
          (m) =>
            m.t1 === row.t1 &&
            (m.t2 ?? '') === (row.t2 ?? '') &&
            (m.t3 ?? '') === (row.t3 ?? '') &&
            (row.product_id ? m.product_id === row.product_id : true),
        )
    if (!matrixRow) continue
    contractServices.push({
      id: uid(),
      contract_id: contractId,
      service_matrix_id: matrixRow.id,
      product_id: matrixRow.product_id,
      t1: matrixRow.t1,
      t2: matrixRow.t2,
      t3: matrixRow.t3,
    })
  }
}

function emailsOf(vendorId: string) {
  return vendorEmails.filter((e) => e.vendor_id === vendorId)
}

function replaceVendorEmails(vendorId: string, list: Array<string | { email: string; label?: string; is_primary?: boolean }>) {
  for (let i = vendorEmails.length - 1; i >= 0; i--) {
    if (vendorEmails[i].vendor_id === vendorId) vendorEmails.splice(i, 1)
  }
  list.forEach((item, idx) => {
    const email = typeof item === 'string' ? item : item.email
    if (!email?.trim()) return
    vendorEmails.push({
      id: uid(),
      vendor_id: vendorId,
      email: email.trim(),
      label: typeof item === 'string' ? (idx === 0 ? 'surveyor' : 'other') : (item.label || 'surveyor'),
      is_primary: typeof item === 'string' ? idx === 0 : Boolean(item.is_primary) || idx === 0,
    })
  })
  const primary = vendorEmails.find((e) => e.vendor_id === vendorId && e.is_primary)
  const v = vendors.find((x) => x.id === vendorId)
  if (v) v.email = primary?.email ?? vendorEmails.find((e) => e.vendor_id === vendorId)?.email ?? null
}

function decorateVendor(v: Vendor) {
  return { ...v, emails: emailsOf(v.id) }
}

function decorateContract(c: Contract): Contract {
  return { ...c, services: servicesOf(c.id) }
}

function decorateServiceRow(row: ServiceRow) {
  const p = products.find((x) => x.id === row.product_id)
  return { ...row, product_name: p?.name ?? null, product_code: p?.code ?? null, product_status: p?.status ?? null }
}

const costElements: CostRow[] = [
  { code: 'SUR', name: 'Surveying' },
  { code: 'THL', name: 'Tanker Handling' },
  { code: 'SM', name: 'Stock Measurement' },
  { code: 'MISC', name: 'Miscellaneous' },
]

const SETTINGS_STORAGE_KEY = 'prl-eoms-mock-settings'

const DEFAULT_SETTINGS: Setting[] = [
  { key: 'followup_template', value: 'Dear {{vendorName}},\n\nThis is a courteous reminder that the following invoice(s) against contract {{contractNo}} are currently pending with Pakistan Refinery Limited:\n\n{{invoiceList}}\n\nWe would appreciate your prompt attention so that processing may continue. Please do not hesitate to contact us should you require any clarification.\n\nKind regards,\nPRL Finance Department' },
  { key: 'discrepancy_template', value: 'Dear {{vendorName}},\n\nDuring reconciliation of {{baseFileName}} against {{compareFileName}}, the following discrepancy was identified for key {{keyValue}}:\n\n{{discrepancyList}}\n\nWe request you to review and confirm the correct figures at your earliest convenience.\n\nKind regards,\nPRL Finance Department' },
  { key: 'maximum_invoice_amount', value: '2500000' },
  { key: 'expiring_threshold_days', value: '60' },
  { key: 'financial_year', value: '2026-27' },
  { key: 'cost_center', value: '11369' },
  { key: 'duplicate_check', value: 'true' },
  { key: 'future_date_allowed', value: 'false' },
  { key: 'enable_audit', value: 'true' },
  { key: 'po_auto_generate', value: 'true' },
  { key: 'auto_approve_limit', value: '50000' },
  { key: 'require_second_approval', value: 'true' },
  { key: 'approval_sla_hours', value: '48' },
  { key: 'notify_on_submit', value: 'true' },
]

function loadSettings(): Setting[] {
  const merged = DEFAULT_SETTINGS.map((setting) => ({ ...setting }))
  if (typeof localStorage === 'undefined') return merged
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY)
    const stored = raw ? JSON.parse(raw) as unknown : null
    if (!Array.isArray(stored)) return merged
    for (const entry of stored) {
      if (!entry || typeof entry !== 'object') continue
      const row = entry as Setting
      if (typeof row.key !== 'string' || typeof row.value !== 'string') continue
      const existing = merged.find((setting) => setting.key === row.key)
      if (existing) existing.value = row.value
      else merged.push({ key: row.key, value: row.value })
    }
  } catch {
    // Ignore corrupt demo storage and fall back to defaults.
  }
  return merged
}

const settings: Setting[] = loadSettings()

function persistSettings(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Demo persistence is best-effort.
  }
}

function settingOf(key: string): string | undefined {
  return settings.find((s) => s.key === key)?.value
}

function mockPoSerial(): string {
  const now = new Date()
  const values: Record<string, string> = {
    prefix: settingOf('po_serial_prefix') ?? 'PO-',
    YYYY: String(now.getUTCFullYear()),
    YY: String(now.getUTCFullYear()).slice(-2),
    MM: String(now.getUTCMonth() + 1).padStart(2, '0'),
    DD: String(now.getUTCDate()).padStart(2, '0'),
    HH: String(now.getUTCHours()).padStart(2, '0'),
    mm: String(now.getUTCMinutes()).padStart(2, '0'),
    ss: String(now.getUTCSeconds()).padStart(2, '0'),
    timestamp: String(now.getTime()),
  }
  const pattern = (settingOf('po_serial_pattern') ?? '').trim() || '{prefix}{timestamp}'
  const serial = pattern.replace(/\{(prefix|YYYY|YY|MM|DD|HH|mm|ss|timestamp)\}/g, (_match, token: string) => values[token] ?? '').trim()
  return serial || `PO-${now.getTime()}`
}

function truthySetting(key: string, fallback = false): boolean {
  const raw = settingOf(key)
  if (raw == null || raw === '') return fallback
  const v = raw.trim().toLowerCase()
  return v === 'true' || v === '1' || v === 'yes' || v === 'on'
}

let fyPasswordHash = ''
let fyUnlockedUntil = 0
let fyUnlockFails = 0
let fyUnlockBlockedUntil = 0

const yearlyBudgets: BudgetLine[] = [
  { id: 'b-sur-25', fy: 'FY25', cost_element: 'SUR', amount: 3800000, notes: 'Prior year surveying' },
  { id: 'b-thl-25', fy: 'FY25', cost_element: 'THL', amount: 6100000, notes: '' },
  { id: 'b-sm-25', fy: 'FY25', cost_element: 'SM', amount: 2200000, notes: '' },
  { id: 'b-sur-26', fy: 'FY26', cost_element: 'SUR', amount: 4500000, notes: 'Marine surveying' },
  { id: 'b-thl-26', fy: 'FY26', cost_element: 'THL', amount: 7200000, notes: 'Tanker handling' },
  { id: 'b-sm-26', fy: 'FY26', cost_element: 'SM', amount: 2800000, notes: 'Stock measurement' },
  { id: 'b-sur-27', fy: 'FY27', cost_element: 'SUR', amount: 5200000, notes: '' },
  { id: 'b-thl-27', fy: 'FY27', cost_element: 'THL', amount: 8600000, notes: '' },
  { id: 'b-sm-27', fy: 'FY27', cost_element: 'SM', amount: 3100000, notes: '' },
  { id: 'b-misc-25', fy: 'FY25', cost_element: 'MISC', amount: 450000, notes: 'Admin miscellaneous' },
  { id: 'b-misc-26', fy: 'FY26', cost_element: 'MISC', amount: 520000, notes: 'Admin miscellaneous' },
  { id: 'b-misc-27', fy: 'FY27', cost_element: 'MISC', amount: 580000, notes: '' },
]

let accrualOverrides: Array<{ fy: string; amount: number }> = []

function invoiceServiceRows(inv: Invoice): InvoiceServiceLike[] {
  if (!inv.t1) return []
  return [
    {
      line_no: 1,
      t1: inv.t1,
      t2: inv.t2,
      t3: inv.t3,
      product_id: inv.product_id,
      product: inv.product,
      location: inv.location,
      tanker_name: inv.tanker_name,
      trips: inv.trips,
      cost_element: inv.cost_element,
      service_from: inv.service_from,
      service_to: inv.service_to,
      amount: inv.amount,
    },
  ]
}

function mockServiceRows(body: Record<string, unknown>, allowOutsideContract = false): InvoiceServiceLike[] | null {
  const raw = body.services
  if (!Array.isArray(raw) || !raw.length) return null
  const contractId = String(body.contract_id ?? '')
  const contract = contractById(contractId)
  if (!contract) fail('Contract not found')
  const allowed = servicesOf(contractId)
  return raw.map((entry, index) => {
    const row = (entry ?? {}) as Record<string, unknown>
    const line = index + 1
    const t1 = String(row.t1 ?? '').trim()
    const t2 = String(row.t2 ?? '').trim()
    const t3 = String(row.t3 ?? '').trim()
    if (!t1 || !t2 || !t3) fail(`Service ${line}: type, service and detail are required`)
    const covered = allowed.some(
      (s) =>
        s.t1 === t1 &&
        (s.t2 ?? '') === t2 &&
        (s.t3 ?? '') === t3 &&
        (!s.product_id || s.product_id === String(row.product_id ?? '')),
    )
    if (!covered) fail(`Service ${line} (${t1} / ${t2} / ${t3}) is not covered by the selected contract`)
    const candidates = serviceMatrix.filter((m) => m.t1 === t1 && (m.t2 ?? '') === t2 && (m.t3 ?? '') === t3)
    let matrix: ServiceRow | undefined
    if (row.product_id) {
      matrix = candidates.find((m) => m.product_id === row.product_id)
      if (!matrix) fail(`Service ${line} product is not valid for this service type`)
    } else if (candidates.length === 1) {
      matrix = candidates[0]
    } else if (candidates.some((m) => m.product_id)) {
      fail(`Service ${line}: product is required`)
    } else {
      matrix = candidates[0]
    }
    if (!matrix) fail(`Service ${line} is not valid for this contract`)
    const amount = Math.round(Number(row.amount ?? 0) * 100) / 100
    if (!Number.isFinite(amount) || amount <= 0) fail(`Service ${line}: amount must be greater than zero`)
    const trips = row.trips == null || row.trips === '' ? null : Number(row.trips)
    if (trips != null && (!Number.isInteger(trips) || trips < 0)) fail(`Service ${line}: trips must be a non-negative integer`)
    const serviceFrom = String(row.service_from ?? '').slice(0, 10)
    const serviceTo = String(row.service_to ?? '').slice(0, 10)
    if (!serviceFrom) fail(`Service ${line}: service from is required`)
    if (!serviceTo) fail(`Service ${line}: service to is required`)
    if (serviceFrom > serviceTo) fail(`Service ${line}: service from cannot be after service to`)
    if (!allowOutsideContract) {
      if (contract.start_date && serviceFrom < String(contract.start_date).slice(0, 10)) {
        fail(`Service ${line}: service from is before contract start`)
      }
      if (contract.end_date && serviceTo > String(contract.end_date).slice(0, 10)) {
        fail(`Service ${line}: service to is after contract end`)
      }
    }
    const catalog = matrix.locations ?? []
    let location = String(row.location ?? '').trim()
    if (catalog.length) {
      if (!location && catalog.length === 1) location = catalog[0]!
      if (!location) fail(`Service ${line}: location is required`)
      if (!catalog.some((value) => value.toLowerCase() === location.toLowerCase())) {
        fail(`Service ${line}: location is not valid for this service type`)
      }
    }
    const tankerName = String(row.tanker_name ?? '').trim()
    if (matrix.tanker_required && !tankerName) fail(`Service ${line}: tanker name is required`)
    return {
      line_no: line,
      t1,
      t2,
      t3,
      product_id: matrix.product_id,
      product: products.find((p) => p.id === matrix.product_id)?.name ?? null,
      location: location || null,
      tanker_name: tankerName || null,
      trips: matrix.trips ? trips : null,
      cost_element: matrix.cost_element ?? null,
      service_from: serviceFrom,
      service_to: serviceTo,
      amount,
    }
  })
}

function serviceTotal(rows: InvoiceServiceLike[]): number {
  return Math.round(rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) * 100) / 100
}

function makeInvoice(partial: Partial<Invoice>): Invoice {
  const base: Invoice = {
    id: uid(),
    serial_no: null,
    processing_date: null,
    contract_id: null,
    invoice_no: '',
    invoice_date: null,
    t1: null,
    t2: null,
    t3: null,
    product_id: null,
    product: null,
    location: null,
    tanker_name: null,
    trips: null,
    item_no: null,
    cost_element: null,
    service_from: null,
    service_to: null,
    amount: 0,
    status: 'Pending',
    approved_by: null,
    approved_date: null,
    approved_amount: null,
    remarks: null,
    row_version: 1,
    created_at: nowIso(),
    created_by: 'admin@prl.com.pk',
    updated_at: nowIso(),
    updated_by: 'admin@prl.com.pk',
    contracts: null,
  }
  return { ...base, ...partial }
}

const invoices: Invoice[] = [
  makeInvoice({ serial_no: 'S-1001', processing_date: '2026-06-10', contract_id: C_BH, invoice_no: 'INV-2026-0011', invoice_date: '2026-06-10', t1: 'Inward', t2: 'Surveying', t3: 'Draft Survey', location: 'Keamari', tanker_name: 'MT Dawn', trips: 1, item_no: 'IT-1', cost_element: 'SUR', service_from: '2026-06-01', service_to: '2026-06-10', amount: 850000, status: 'Pending' }),
  makeInvoice({ serial_no: 'S-1002', processing_date: '2026-06-18', contract_id: C_BH, invoice_no: 'INV-2026-0012', invoice_date: '2026-06-18', t1: 'Inward', t2: 'Surveying', t3: 'Quantity Survey', item_no: 'IT-2', cost_element: 'SUR', service_from: '2026-06-08', service_to: '2026-06-18', amount: 640000, status: 'Approved', approved_by: 'admin@prl.com.pk', approved_date: iso('2026-06-19'), approved_amount: 640000 }),
  makeInvoice({ serial_no: 'S-2001', processing_date: '2026-07-05', contract_id: C_TH, invoice_no: 'INV-2026-0021', invoice_date: '2026-07-05', t1: 'Outward', t2: 'Tanker Handling', t3: 'Loading', location: 'Port Qasim', tanker_name: 'MT Star', trips: 3, item_no: 'IT-3', cost_element: 'THL', service_from: '2026-06-28', service_to: '2026-07-05', amount: 1200000, status: 'Pending' }),
  makeInvoice({ serial_no: 'S-2002', processing_date: '2026-07-22', contract_id: C_TH, invoice_no: 'INV-2026-0022', invoice_date: '2026-07-22', t1: 'Outward', t2: 'Tanker Handling', t3: 'Unloading', location: 'Keamari', tanker_name: 'MT Star', trips: 3, item_no: 'IT-4', cost_element: 'THL', service_from: '2026-07-12', service_to: '2026-07-22', amount: 980000, status: 'Approved', approved_by: 'admin@prl.com.pk', approved_date: iso('2026-07-23'), approved_amount: 980000 }),
  makeInvoice({ serial_no: 'S-3001', processing_date: '2026-05-12', contract_id: C_SM, invoice_no: 'INV-2026-0031', invoice_date: '2026-05-12', t1: 'Storage', t2: 'Stock Measurement', t3: 'Tank Dipping', item_no: 'IT-5', cost_element: 'SM', service_from: '2026-05-01', service_to: '2026-05-12', amount: 410000, status: 'Paid', approved_by: 'admin@prl.com.pk', approved_date: iso('2026-05-14'), approved_amount: 410000 }),
  makeInvoice({ serial_no: 'S-1003', processing_date: '2026-04-20', contract_id: C_BH, invoice_no: 'INV-2026-0013', invoice_date: '2026-04-20', t1: 'Inward', t2: 'Surveying', t3: 'Draft Survey', location: 'Keamari', tanker_name: 'MT Dawn', trips: 1, item_no: 'IT-6', cost_element: 'SUR', service_from: '2026-04-10', service_to: '2026-04-20', amount: 520000, status: 'Rejected', approved_by: 'admin@prl.com.pk', approved_date: iso('2026-04-22'), remarks: 'Duplicate entry — same survey as INV-2026-0011' }),
  makeInvoice({ serial_no: 'S-2003', processing_date: '2026-08-02', contract_id: C_TH, invoice_no: 'INV-2026-0023', invoice_date: '2026-08-02', t1: 'Outward', t2: 'Tanker Handling', t3: 'Loading', location: 'Keamari', tanker_name: 'MT Moon', trips: 2, item_no: 'IT-7', cost_element: 'THL', service_from: '2026-07-25', service_to: '2026-08-02', amount: 1130000, status: 'Pending' }),
  makeInvoice({ serial_no: 'S-3002', processing_date: '2026-08-15', contract_id: C_SM, invoice_no: 'INV-2026-0032', invoice_date: '2026-08-15', t1: 'Storage', t2: 'Stock Measurement', t3: 'Line Survey', item_no: 'IT-8', cost_element: 'SM', service_from: '2026-08-05', service_to: '2026-08-15', amount: 275000, status: 'Pending' }),
  makeInvoice({ serial_no: 'S-1004', processing_date: '2026-06-25', contract_id: C_BH, invoice_no: 'INV-2026-0014', invoice_date: '2026-06-25', t1: 'Inward', t2: 'Surveying', t3: 'Draft Survey', location: 'Port Qasim', tanker_name: 'MT Dawn', trips: 1, item_no: 'IT-9', cost_element: 'SUR', service_from: '2026-06-15', service_to: '2026-06-25', amount: 300000, status: 'Approved', approved_by: 'admin@prl.com.pk', approved_date: iso('2026-06-26'), approved_amount: 300000 }),
]

for (const inv of invoices) {
  const rel = contractById(inv.contract_id)
  inv.contracts = embedContract(rel)
  const sm = serviceMatrix.find(
    (m) => m.t1 === inv.t1 && (m.t2 ?? '') === (inv.t2 ?? '') && (m.t3 ?? '') === (inv.t3 ?? ''),
  )
  if (sm?.product_id) {
    inv.product_id = sm.product_id
    inv.product = products.find((p) => p.id === sm.product_id)?.name ?? null
  }
  inv.services = invoiceServiceRows(inv)
}

const pos: PoVersion[] = [
  {
    id: uid(),
    invoice_id: invoices[3].id,
    serial_no: 'PO-20260723001',
    generated_at: iso('2026-07-23'),
    generated_by: 'admin@prl.com.pk',
    status: 'Generated',
    amount: 980000,
    finance_approved_by: null,
    finance_approved_at: null,
    finance_remarks: null,
    released_amount: null,
    released_by: null,
    released_at: null,
    released_via: null,
    release_reference: null,
  },
  {
    id: uid(),
    invoice_id: invoices[4].id,
    serial_no: 'PO-20260514001',
    generated_at: iso('2026-05-14'),
    generated_by: 'admin@prl.com.pk',
    status: 'Cleared',
    amount: 410000,
    finance_approved_by: 'f.hussain@prl.com.pk',
    finance_approved_at: iso('2026-05-16'),
    finance_remarks: 'Cleared against FY25 SM budget',
    released_amount: 410000,
    released_by: 'f.hussain@prl.com.pk',
    released_at: iso('2026-05-16'),
    released_via: 'cheque',
    release_reference: 'CHQ-2516',
  },
  {
    id: uid(),
    invoice_id: invoices[8].id,
    serial_no: 'PO-20260626001',
    generated_at: iso('2026-06-26'),
    generated_by: 'admin@prl.com.pk',
    status: 'Generated',
    amount: 300000,
    finance_approved_by: null,
    finance_approved_at: null,
    finance_remarks: null,
    released_amount: null,
    released_by: null,
    released_at: null,
    released_via: null,
    release_reference: null,
  },
]

const poHistory: PoHistoryRow[] = [
  { id: uid(), po_id: pos[0].id, invoice_id: invoices[3].id, action: 'Generated', actor: 'admin@prl.com.pk', amount: 980000, remarks: 'Payment order generated; awaiting finance approval', created_at: iso('2026-07-23') },
  { id: uid(), po_id: pos[1].id, invoice_id: invoices[4].id, action: 'Generated', actor: 'admin@prl.com.pk', amount: 410000, remarks: 'Payment order generated; awaiting finance approval', created_at: iso('2026-05-14') },
  { id: uid(), po_id: pos[1].id, invoice_id: invoices[4].id, action: 'FinanceApproved', actor: 'f.hussain@prl.com.pk', amount: 410000, remarks: 'Cleared against FY25 SM budget', created_at: iso('2026-05-16') },
  { id: uid(), po_id: pos[1].id, invoice_id: invoices[4].id, action: 'PaymentReleased', actor: 'f.hussain@prl.com.pk', amount: 410000, remarks: 'Payment released to surveyor; amount deducted from budget', created_at: iso('2026-05-16') },
  { id: uid(), po_id: pos[2].id, invoice_id: invoices[8].id, action: 'Generated', actor: 'admin@prl.com.pk', amount: 300000, remarks: 'Payment order generated; awaiting finance approval', created_at: iso('2026-06-26') },
]

const auditLog: AuditEntry[] = [
  { id: uid(), timestamp: iso('2026-08-20'), user_email: 'admin@prl.com.pk', action: 'Login', entity_type: 'Session', entity_id: null, summary: 'Admin signed in', entity: 'Session', description: 'Admin signed in' },
  { id: uid(), timestamp: iso('2026-07-23'), user_email: 'admin@prl.com.pk', action: 'GeneratePO', entity_type: 'PaymentOrder', entity_id: pos[0].id, summary: `PO ${pos[0].serial_no} generated for invoice INV-2026-0022`, entity: 'PaymentOrder', description: `PO ${pos[0].serial_no} generated for invoice INV-2026-0022` },
  { id: uid(), timestamp: iso('2026-07-23'), user_email: 'admin@prl.com.pk', action: 'Approve', entity_type: 'Invoice', entity_id: invoices[3].id, summary: 'Invoice INV-2026-0022 approved', entity: 'Invoice', description: 'Invoice INV-2026-0022 approved' },
  { id: uid(), timestamp: iso('2026-04-22'), user_email: 'admin@prl.com.pk', action: 'Reject', entity_type: 'Invoice', entity_id: invoices[5].id, summary: 'Invoice INV-2026-0013 rejected: Duplicate entry', entity: 'Invoice', description: 'Invoice INV-2026-0013 rejected: Duplicate entry' },
]


function audit(action: string, entity_type: string, entity_id: string | null, summary: string): void {
  auditLog.unshift({
    id: uid(),
    timestamp: nowIso(),
    user_email: 'admin@prl.com.pk',
    action,
    entity_type,
    entity_id,
    summary,
    entity: entity_type,
    description: summary,
  })
}

function fail(message: string): never {
  throw new Error(message)
}

function fyUnlocked(): boolean {
  return Date.now() < fyUnlockedUntil
}

function assertOpenDate(dateStr: string | null | undefined): void {
  const info = fiscalOf(dateStr)
  if (!info || !isClosedFiscalYear(info.fy)) return
  if (fyUnlocked()) return
  fail(LOCKED_FY_MESSAGE)
}

function assertOpenFy(fy: string): void {
  if (!fy || !isClosedFiscalYear(fy)) return
  if (fyUnlocked()) return
  fail(LOCKED_FY_MESSAGE)
}

function assertOpenPayment(
  inv: { invoice_date?: string | null; service_from?: string | null; service_to?: string | null; status?: string | null },
): void {
  if (isUnpaidPriorYearInvoice(inv)) return
  assertOpenDate(invoiceBudgetDate(inv))
}

function toMoney(v: unknown): number {
  return Number(v ?? 0) || 0
}

function listInvoice(partial: Invoice): Invoice {
  return { ...partial, contracts: embedContract(contractById(partial.contract_id)) }
}

function makePoForInvoice(inv: Invoice): PoVersion {
  const existing = pos.find((p) => p.invoice_id === inv.id)
  if (existing) return existing
  const amount = Number(inv.approved_amount ?? inv.amount ?? 0)
  const po: PoVersion = {
    id: uid(),
    invoice_id: inv.id,
    serial_no: mockPoSerial(),
    generated_at: nowIso(),
    generated_by: 'admin@prl.com.pk',
    status: 'Generated',
    amount,
    finance_approved_by: null,
    finance_approved_at: null,
    finance_remarks: null,
    released_amount: null,
    released_by: null,
    released_at: null,
    released_via: null,
    release_reference: null,
  }
  pos.unshift(po)
  poHistory.push({
    id: uid(),
    po_id: po.id,
    invoice_id: inv.id,
    action: 'Generated',
    actor: 'admin@prl.com.pk',
    amount,
    remarks: 'Payment order generated; awaiting finance approval',
    created_at: po.generated_at,
  })
  audit('GeneratePO', 'PaymentOrder', po.id, `PO ${po.serial_no} generated for invoice ${inv.invoice_no}`)
  return po
}

function shapePaymentOrder(p: PoVersion) {
  const inv = invoices.find((i) => i.id === p.invoice_id)
  const rel = embedContract(contractById(inv?.contract_id ?? null))
  return {
    ...p,
    invoice_id: p.invoice_id,
    approved_amount: Number(inv?.approved_amount ?? inv?.amount ?? 0),
    invoices: inv
      ? {
          id: inv.id,
          invoice_no: inv.invoice_no,
          invoice_date: inv.invoice_date,
          service_from: inv.service_from,
          service_to: inv.service_to,
          amount: inv.amount,
          approved_amount: inv.approved_amount,
          status: inv.status,
          cost_element: inv.cost_element,
          t1: inv.t1,
          t2: inv.t2,
          t3: inv.t3,
          product_id: inv.product_id,
          product: inv.product,
          location: inv.location,
          contracts: { contract_no: rel?.contract_no ?? null, vendors: rel?.vendors ?? null },
          processing_date: inv.processing_date,
          tanker_name: inv.tanker_name,
          trips: inv.trips,
          item_no: inv.item_no,
          remarks: inv.remarks,
          services: inv.services ?? invoiceServiceRows(inv),
        }
      : null,
    history: poHistory.filter((h) => h.po_id === p.id).sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }
}

function dashboardPayload(fyFilter?: string | null): unknown {
  const targetFy = !fyFilter || fyFilter === 'all' ? currentFiscalYear() : fyFilter
  const inv = invoices.filter((i) => invoiceBudgetFy(i) === targetFy)
  const totalInv = inv.length
  const totalVal = inv.reduce((s, i) => s + i.amount, 0)
  const approved = inv.filter((i) => i.status === 'Approved')
  const pending = inv.filter((i) => i.status === 'Pending')
  const rejected = inv.filter((i) => i.status === 'Rejected')
  const approvedVal = approved.reduce((s, i) => s + i.amount, 0)
  const pendingVal = pending.reduce((s, i) => s + i.amount, 0)
  const rejectedVal = rejected.reduce((s, i) => s + i.amount, 0)
  const paid = inv.filter((i) => i.status === 'Paid')
  const signedOff = inv.filter((i) => ['Approved', 'Paid', 'Accepted'].includes(i.status))
  const approvedInvoiceVal = signedOff.reduce((s, i) => s + Number(i.approved_amount ?? i.amount ?? 0), 0)
  const ofFyPos = pos.filter((p) => {
    const linked = invoices.find((i) => i.id === p.invoice_id)
    return invoiceBudgetFy(linked ?? {}) === targetFy
  })
  const poGeneratedVal = ofFyPos.reduce((s, p) => s + Number(p.amount ?? 0), 0)
  const cleared = ofFyPos.filter((p) => p.status === 'Cleared')
  const paymentReleasedVal = cleared.reduce((s, p) => s + Number(p.released_amount ?? p.amount ?? 0), 0)
  const financePending = ofFyPos.filter((p) => (p.status ?? 'Generated') === 'Generated')

  const today = new Date()
  const openContracts = contracts.filter((c) => !c.end_date || new Date(c.end_date) >= today).length
  const expiring = contracts.filter((c) => {
    if (!c.end_date) return false
    const d = daysFromNow(c.end_date)
    return d >= 0 && d <= 60
  }).length

  const monthly: Record<string, { month: string; total: number; count: number }> = {}
  for (const i of inv) {
    const billed = invoiceBudgetDate(i)
    if (!billed) continue
    const key = billed.slice(0, 7)
    monthly[key] ??= { month: key, total: 0, count: 0 }
    monthly[key].total += i.amount
    monthly[key].count += 1
  }
  const trend = Object.values(monthly).sort((a, b) => a.month.localeCompare(b.month))

  const utilization = contracts.map((c) => {
    const used = inv
      .filter((i) => i.contract_id === c.id && ['Approved', 'Accepted', 'Paid'].includes(i.status))
      .reduce((s, i) => s + i.amount, 0)
    const value = toMoney(c.value)
    return {
      contractId: c.id,
      contractNo: c.contract_no,
      value,
      used,
      remaining: Math.max(0, value - used),
      pct: value > 0 ? Math.min(100, (used / value) * 100) : 0,
    }
  })

  return {
    kpis: {
      totalInvoices: totalInv,
      totalValue: totalVal,
      approvedValue: approvedVal,
      approvedCount: approved.length,
      pendingValue: pendingVal,
      pendingCount: pending.length,
      rejectedValue: rejectedVal,
      rejectedCount: rejected.length,
      openContracts,
      activeUsers: users.filter((u) => u.status === 'active').length,
      expiringContracts: expiring,
      avgInvoice: totalInv ? totalVal / totalInv : 0,
      approvedInvoiceValue: approvedInvoiceVal,
      poGeneratedValue: poGeneratedVal,
      poGeneratedCount: ofFyPos.length,
      paymentReleasedValue: paymentReleasedVal,
      paymentReleasedCount: cleared.length,
      financePendingValue: financePending.reduce((s, p) => s + Number(p.amount ?? 0), 0),
      financePendingCount: financePending.length,
    },
    trend,
    statusBreakdown: { approved: approved.length, paid: paid.length, pending: pending.length, rejected: rejected.length },
    utilization,
  }
}

function summaryPayload(): unknown {
  const inv = invoices
  const byVendor: Record<string, { vendor: string; total: number; count: number; approved: number }> = {}
  const byService: Record<string, number> = {}
  for (const i of inv) {
    const rel = embedContract(contractById(i.contract_id))
    const vendorName = vendorNameOf(rel, 'Unknown')
    const service = rel?.service ?? 'Unknown'
    byVendor[vendorName] ??= { vendor: vendorName, total: 0, count: 0, approved: 0 }
    byVendor[vendorName].total += i.amount
    byVendor[vendorName].count += 1
    if (i.status === 'Approved') byVendor[vendorName].approved += i.amount
    byService[service] = (byService[service] ?? 0) + i.amount
  }
  return {
    byVendor: Object.values(byVendor).sort((a, b) => b.total - a.total),
    byService: Object.entries(byService).map(([service, total]) => ({ service, total })),
    approvalSummary: {
      total: inv.length,
      approved: inv.filter((i) => i.status === 'Approved').length,
      pending: inv.filter((i) => i.status === 'Pending').length,
      rejected: inv.filter((i) => i.status === 'Rejected').length,
      approvedValue: inv.filter((i) => i.status === 'Approved').reduce((s, i) => s + i.amount, 0),
      pendingValue: inv.filter((i) => i.status === 'Pending').reduce((s, i) => s + i.amount, 0),
      rejectedValue: inv.filter((i) => i.status === 'Rejected').reduce((s, i) => s + i.amount, 0),
    },
    financeSummary: {
      approvedInvoiceValue: inv.filter((i) => ['Approved', 'Paid', 'Accepted'].includes(i.status)).reduce((s, i) => s + Number(i.approved_amount ?? i.amount ?? 0), 0),
      poGeneratedValue: pos.reduce((s, p) => s + Number(p.amount ?? 0), 0),
      paymentReleasedValue: pos.filter((p) => p.status === 'Cleared').reduce((s, p) => s + Number(p.released_amount ?? p.amount ?? 0), 0),
      poCount: pos.length,
      clearedCount: pos.filter((p) => p.status === 'Cleared').length,
    },
  }
}

function pendingFollowups(): { pending: unknown[]; total: number } {
  const list = invoices
    .filter((i) => i.status === 'Pending')
    .map((inv) => {
      const rel = embedContract(contractById(inv.contract_id))
      const vendor = vendors.find((v) => v.id === contractById(inv.contract_id)?.vendor_id) ?? null
      return {
        invoiceId: inv.id,
        invoiceNo: inv.invoice_no,
        invoiceDate: inv.invoice_date,
        amount: Number(inv.amount || 0),
        contractNo: rel?.contract_no ?? '',
        vendorId: contractById(inv.contract_id)?.vendor_id ?? '',
        vendorName: vendor?.name ?? 'Unknown',
        email: vendor?.email ?? '',
      }
    })
    .filter((f) => f.email)
  return { pending: list, total: list.length }
}

/**
 * Rows arrive already mapped + normalized by the client wizard:
 * canonical schema keys (see lib/importMapping.ts IMPORT_SCHEMAS).
 */
interface DemoImportBatch {
  id: string
  import_type: string
  file_name: string
  total_rows: number
  duplicate_rows: number
  status: 'pending' | 'approved' | 'rejected'
  mode: 'append' | 'overwrite'
  rows: Record<string, unknown>[]
  conflicts: string[]
  submitted_by: string
  decided_by: string | null
  decided_at: string | null
  created_at: string
}
const importBatches: DemoImportBatch[] = []

interface DemoImportFolder {
  id: string
  name: string
  parent_id: string | null
  path: string
  created_by: string | null
  created_at: string
}
interface DemoImportFile {
  id: string
  folder_id: string | null
  name: string
  original_name: string
  import_type: string
  format: string
  mime_type: string
  size_bytes: number
  checksum_sha256: string
  row_count: number
  column_count: number
  status: 'validated'
  validation: { checks: Array<{ id: string; label: string; status: string; detail: string }>; warnings: string[]; groups: unknown[] }
  uploaded_by: string | null
  created_at: string
}
const importFolders: DemoImportFolder[] = []
const importFiles: DemoImportFile[] = []
const importFileBlobs = new Map<string, Blob>()

interface DemoArchiveFile {
  name: string
  path: string
  sizeBytes: number
  createdAt: string
}
const DEMO_ARCHIVE_LABEL = 'PRL Records Server (demo)'
type DemoArchiveAccess = 'none' | 'view' | 'save'
interface DemoArchiveSettings {
  rootPath: string
  rootLabel: string
  defaultAccess: DemoArchiveAccess
  roles: Record<string, DemoArchiveAccess>
  users: Record<string, DemoArchiveAccess>
  allowLocalSave: boolean
}
const ARCHIVE_SETTINGS_STORAGE_KEY = 'prl-eoms-mock-archive-settings'
const DEFAULT_ARCHIVE_SETTINGS: DemoArchiveSettings = {
  rootPath: '/srv/prl-records',
  rootLabel: DEMO_ARCHIVE_LABEL,
  defaultAccess: 'save',
  roles: { viewer: 'view', auditor: 'view' },
  users: {},
  allowLocalSave: true,
}
function loadDemoArchiveSettings(): DemoArchiveSettings {
  if (typeof localStorage === 'undefined') return DEFAULT_ARCHIVE_SETTINGS
  try {
    const raw = localStorage.getItem(ARCHIVE_SETTINGS_STORAGE_KEY)
    if (!raw) return DEFAULT_ARCHIVE_SETTINGS
    const parsed = JSON.parse(raw) as Partial<DemoArchiveSettings>
    return {
      ...DEFAULT_ARCHIVE_SETTINGS,
      ...parsed,
      roles: parsed.roles ?? DEFAULT_ARCHIVE_SETTINGS.roles,
      users: parsed.users ?? DEFAULT_ARCHIVE_SETTINGS.users,
    }
  } catch {
    return DEFAULT_ARCHIVE_SETTINGS
  }
}
let demoArchiveSettings: DemoArchiveSettings = loadDemoArchiveSettings()
const archiveFolders: Array<{ name: string; path: string }> = [
  { name: 'Invoices', path: 'Invoices' },
  { name: 'Reports', path: 'Reports' },
  { name: 'Summaries', path: 'Summaries' },
  { name: 'Other', path: 'Other' },
]
const archiveFiles: DemoArchiveFile[] = []
const archiveBlobs = new Map<string, Blob>()

function archiveParentPath(path: string): string | null {
  if (!path) return null
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

function archiveBrowse(path: string) {
  const clean = String(path ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (clean && !archiveFolders.some((folder) => folder.path === clean)) fail('Archive folder not found')
  return {
    rootLabel: demoArchiveSettings.rootLabel,
    path: clean,
    parentPath: archiveParentPath(clean),
    folders: archiveFolders
      .filter((folder) => archiveParentPath(folder.path) === clean)
      .sort((a, b) => a.name.localeCompare(b.name)),
    files: archiveFiles
      .filter((file) => archiveParentPath(file.path) === clean)
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
}

function uniqueArchiveName(folder: string, desired: string): string {
  const dot = desired.lastIndexOf('.')
  const stem = dot > 0 ? desired.slice(0, dot) : desired
  const ext = dot > 0 ? desired.slice(dot) : ''
  let name = desired
  let attempt = 1
  while (archiveFiles.some((file) => file.path === (folder ? `${folder}/${name}` : name))) {
    attempt += 1
    name = `${stem}-${attempt}${ext}`
  }
  return name
}

function demoFolderPath(parentId: string | null, name: string): string {
  const parent = parentId ? importFolders.find((folder) => folder.id === parentId) : null
  return parent ? `${parent.path}/${name}` : name
}

async function demoValidateImportFile(file: File): Promise<{ name: string; format: string; mime: string; rows: number; columns: number; checksum: string; checks: DemoImportFile['validation']['checks']; warnings: string[] }> {
  const name = file.name.replace(/[<>:"/\\|?*]/g, '-').replace(/^\..+/, '').slice(0, 120).trim()
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (!['csv', 'xlsx', 'pdf'].includes(ext)) fail(`Unsupported file format ".${ext}". Supported: .csv, .xlsx, .pdf`)
  if (file.size === 0) fail('The uploaded file is empty.')
  if (file.size > 20 * 1024 * 1024) fail('The file exceeds the 20 MB limit.')
  const buffer = new Uint8Array(await file.arrayBuffer())
  const text = new TextDecoder().decode(buffer)
  if (text.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) fail('The upload contains the EICAR antivirus test signature and was blocked.')
  const checks: DemoImportFile['validation']['checks'] = [
    { id: 'filename', label: 'File name safety', status: 'pass', detail: `Sanitised as "${name}".` },
    { id: 'size', label: 'File size', status: 'pass', detail: `${(file.size / 1024).toFixed(1)} KB is within the 20 MB limit.` },
  ]
  let rows = 0
  let columns = 0
  if (ext === 'csv') {
    const hasBinaryControl = Array.from(text).some((ch) => {
      const code = ch.charCodeAt(0)
      return code === 0 || (code >= 1 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31)
    })
    if (hasBinaryControl) fail('The file contains binary data and is not a valid CSV.')
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
    if (lines.length < 2) fail('The CSV contains no readable data rows.')
    rows = lines.length - 1
    columns = lines[0]!.split(',').length
    for (const [index, line] of lines.entries()) {
      for (const cell of line.split(',')) {
        if (/^\s*[=+@]/.test(cell) || /^\s*-[A-Za-z(]/.test(cell)) fail(`The file row ${index + 1} contains a formula-like value. Import plain values only.`)
      }
    }
    checks.push({ id: 'signature', label: 'Text file signature', status: 'pass', detail: 'Valid UTF-8 text with no binary or control characters.' })
  } else if (ext === 'xlsx') {
    if (!(buffer[0] === 0x50 && buffer[1] === 0x4b)) fail('The file is not a valid XLSX workbook (bad ZIP signature).')
    checks.push({ id: 'archive', label: 'Archive safety', status: 'pass', detail: 'ZIP workbook signature verified.' })
    checks.push({ id: 'macros', label: 'Macros and embedded objects', status: 'pass', detail: 'No macros, external links or embedded objects found.' })
  } else {
    if (!text.slice(0, 1024).includes('%PDF-')) fail('The file is not a valid PDF.')
    if (!text.trimEnd().endsWith('%%EOF')) fail('The PDF is truncated or corrupt.')
    for (const token of ['/JavaScript', '/JS', '/Launch', '/EmbeddedFile', '/OpenAction', '/AA', '/RichMedia', '/XFA', '/Encrypt']) {
      if (new RegExp(token.replace('/', '\\/') + '\\b', 'i').test(text)) fail(`The PDF contains ${token}. Only static, data-only PDFs can be imported.`)
    }
    checks.push({ id: 'pdf-active', label: 'PDF active content', status: 'pass', detail: 'No JavaScript, embedded files, launch actions or encryption found.' })
  }
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const checksum = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  checks.push({ id: 'parse', label: 'Content parsing', status: 'pass', detail: `${rows.toLocaleString()} rows detected.` })
  checks.push({ id: 'formulas', label: 'Formula injection safety', status: 'pass', detail: 'No formula-like values or executable content found.' })
  return {
    name,
    format: ext,
    mime: ext === 'csv' ? 'text/csv' : ext === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    rows,
    columns,
    checksum,
    checks,
    warnings: [],
  }
}

function detectDemoConflicts(type: string, rows: Record<string, unknown>[]): string[] {
  const out: string[] = []
  for (const r of rows) {
    if (type === 'invoices') {
      const no = String(r.invoice_no ?? '').trim()
      if (no && invoices.some((i) => i.invoice_no === no)) out.push(`invoice no "${no}" already exists in system`)
    } else if (type === 'contracts') {
      const no = String(r.contract_no ?? '').trim()
      if (no && contracts.some((c) => c.contract_no === no)) out.push(`contract no "${no}" already exists in system`)
    } else {
      const name = String(r.name ?? '').trim()
      if (name && vendors.some((v) => v.name.toLowerCase() === name.toLowerCase())) out.push(`vendor name "${name}" already exists in system`)
    }
  }
  return out
}

function applyImportRowsDemo(
  type: string,
  rows: Record<string, unknown>[],
  overwrite = false,
): { imported: number; skipped: number; updated: number } {
  let imported = 0
  let skipped = 0
  let updated = 0
  if (type === 'vendors') {
    for (const r of rows) {
      const name = String(r.name ?? '').trim()
      if (!name) { skipped += 1; continue }
      const existing = vendors.find((v) => v.name.toLowerCase() === name.toLowerCase())
      if (existing) {
        if (overwrite) {
          if (r.email) existing.email = String(r.email)
          updated += 1
        } else skipped += 1
        continue
      }
      vendors.push({ id: uid(), name, email: (r.email as string) ?? null, created_at: nowIso(), updated_at: nowIso() })
      imported += 1
    }
  } else if (type === 'contracts') {
    for (const r of rows) {
      const contractNo = String(r.contract_no ?? '').trim()
      const vendorName = String(r.vendor ?? '').trim()
      if (!contractNo || !vendorName) { skipped += 1; continue }
      let vendor = vendors.find((x) => x.name.toLowerCase() === vendorName.toLowerCase())
      if (!vendor) {
        vendor = { id: uid(), name: vendorName, email: null, created_at: nowIso(), updated_at: nowIso() }
        vendors.push(vendor)
      }
      const st = String(r.status ?? 'Open').toLowerCase()
      const status = ['open', 'closed', 'expiring'].includes(st) ? st.charAt(0).toUpperCase() + st.slice(1) : 'Open'
      const payload = {
        contract_no: contractNo,
        vendor_id: vendor.id,
        service: (r.service as string) ?? null,
        start_date: (r.start_date as string) ?? null,
        end_date: (r.end_date as string) ?? null,
        value: Number(r.value ?? 0),
        status,
        vendors: [{ name: vendor.name, email: vendor.email }],
      }
      const idx = contracts.findIndex((c) => c.contract_no === contractNo)
      if (idx >= 0) {
        if (overwrite) {
          contracts[idx] = { ...contracts[idx]!, ...payload }
          updated += 1
        } else skipped += 1
        continue
      }
      contracts.push({ id: uid(), ...payload })
      imported += 1
    }
  } else {
    for (const r of rows) {
      const invoiceNo = String(r.invoice_no ?? '').trim()
      if (!invoiceNo) { skipped += 1; continue }
      const contractNo = String(r.contract_no ?? '').trim()
      const contract = contractNo ? contracts.find((c) => c.contract_no === contractNo) : undefined
      const existingIdx = invoices.findIndex((i) => i.invoice_no === invoiceNo)
      if (existingIdx >= 0 && overwrite) {
        const inv = invoices[existingIdx]!
        if (r.amount !== null && r.amount !== undefined) inv.amount = Number(r.amount)
        if (r.invoice_date) inv.invoice_date = String(r.invoice_date)
        if (r.serial_no) inv.serial_no = String(r.serial_no)
        if (r.t1) inv.t1 = String(r.t1)
        if (r.t2) inv.t2 = String(r.t2)
        if (r.t3) inv.t3 = String(r.t3)
        if (r.location) inv.location = String(r.location)
        if (r.tanker_name) inv.tanker_name = String(r.tanker_name)
        if (r.remarks) inv.remarks = String(r.remarks)
        const st = String(r.status ?? '').toLowerCase()
        if (st && ['pending', 'approved', 'rejected', 'draft', 'void'].includes(st)) {
          inv.status = st.charAt(0).toUpperCase() + st.slice(1)
        }
        updated += 1
        continue
      }
      if (existingIdx >= 0) { skipped += 1; continue }
      const inv = makeInvoice({
        serial_no: (r.serial_no as string) ?? null,
        invoice_no: invoiceNo,
        invoice_date: (r.invoice_date as string) ?? null,
        contract_id: contract?.id ?? null,
        t1: (r.t1 as string) ?? null,
        t2: (r.t2 as string) ?? null,
        t3: (r.t3 as string) ?? null,
        amount: Number(r.amount ?? 0),
      })
      if (r.processing_date) inv.processing_date = String(r.processing_date)
      if (r.tanker_name) inv.tanker_name = String(r.tanker_name)
      const st = String(r.status ?? 'Pending').toLowerCase()
      inv.status = ['pending', 'approved', 'rejected', 'draft', 'void', 'paid'].includes(st)
        ? st.charAt(0).toUpperCase() + st.slice(1)
        : 'Pending'
      const trips = Number(r.trips)
      if (Number.isFinite(trips)) (inv as unknown as Record<string, unknown>).trips = Math.trunc(trips)
      if (r.location) inv.location = String(r.location)
      for (const k of ['item_no', 'cost_element', 'service_from', 'service_to', 'approved_by', 'approved_amount', 'remarks'] as const) {
        if (r[k] !== null && r[k] !== undefined && r[k] !== '') (inv as unknown as Record<string, unknown>)[k] = r[k]
      }
      if (r.approved_date) (inv as unknown as Record<string, unknown>).approved_date = r.approved_date
      inv.contracts = embedContract(contractById(inv.contract_id))
      invoices.unshift(inv)
      imported += 1
    }
  }
  if (imported + updated > 0) audit('Import', 'Data', null, `Imported ${imported} / updated ${updated} ${type} rows`)
  return { imported, skipped, updated }
}

function matchPath(path: string): string {
  return path.split('?')[0].replace(/\/+$/, '')
}

function seg(path: string): string[] {
  return matchPath(path).split('/').filter(Boolean)
}

export async function mockRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  await new Promise((r) => setTimeout(r, 180))

  const parts = seg(path)
  const m = method.toUpperCase()

  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const formType = isForm ? String((body as FormData).get('type') ?? '') : ''

  if (m === 'POST' && path === '/api/auth/login') {
    fail('Use the live login form outside demo mode')
  }

  if (m === 'GET' && path === '/api/me') {
    return {
      id: 'demo-admin-id',
      email: 'admin@prl.com.pk',
      name: 'PRL Admin (Demo)',
      role: 'admin',
      permissions: PERMISSION_IDS,
      status: 'active',
      username: 'a.malik',
    } as T
  }

  if (m === 'GET' && matchPath(path) === '/api/reports/dashboard') {
    const fyQ = new URLSearchParams(path.split('?')[1] ?? '').get('fy')
    return dashboardPayload(fyQ) as T
  }
  if (m === 'GET' && path === '/api/reports/summary') return summaryPayload() as T

  if (m === 'GET' && parts[0] === 'api' && parts[1] === 'invoices') {
    if (parts.length === 2) {
      const qs = new URLSearchParams(path.split('?')[1] ?? '')
      const status = qs.get('status') ?? 'all'
      const contract = qs.get('contract') ?? 'all'
      const search = (qs.get('search') ?? '').toLowerCase()
      const fy = qs.get('fy') ?? ''
      const rawLimit = Number(qs.get('limit') || 0)
      const limited = Number.isFinite(rawLimit) && rawLimit > 0
      const cap = Math.min(Math.max(limited ? rawLimit : 10_000, 1), 10_000)
      let list = invoices
      if (status && status !== 'all') list = list.filter((i) => i.status === status)
      if (contract && contract !== 'all') list = list.filter((i) => i.contract_id === contract)
      if (search) list = list.filter((i) => `${i.invoice_no} ${i.serial_no ?? ''}`.toLowerCase().includes(search))
      if (fy && fy !== 'all') list = list.filter((i) => invoiceBudgetFy(i) === fy)
      const sorted = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(listInvoice)
      const sliced = limited ? sorted.slice(0, cap) : sorted
      return { invoices: sliced, fy: fy || 'all', total: sorted.length, hasMore: limited ? sorted.length > sliced.length : false } as T
    }
    if (parts.length === 4 && parts[3] === 'po') {
      const list = pos.filter((p) => p.invoice_id === parts[2])
      return { poVersions: list } as T
    }
    const inv = invoices.find((i) => i.id === parts[2])
    if (!inv) fail('Invoice not found')
    return { invoice: listInvoice(inv) } as T
  }

  if (m === 'POST' && parts.length === 2 && parts[0] === 'api' && parts[1] === 'invoices') {
    const b = (body ?? {}) as Record<string, unknown>
    if (!b.invoice_no) fail('Invoice number is required')
    if (!b.invoice_date) fail('Invoice date is required')
    if (!b.contract_id) fail('Contract is required')
    if (!b.masterAccess) {
      assertOpenDate(invoiceBudgetDate(b))
    }
    reassignContractVendor((b.contract_id as string) ?? null, b.vendor_id, b.masterAccess)
    const incomingServices = mockServiceRows(b, Boolean(b.masterAccess))
    const primaryService = incomingServices?.[0]
    const rawAmount = Math.round(Number(b.amount ?? 0) * 100) / 100
    if (!incomingServices && (!Number.isFinite(rawAmount) || rawAmount <= 0)) {
      fail('Amount must be greater than zero')
    }
    const inv = makeInvoice({
      serial_no: (b.serial_no as string) ?? null,
      processing_date: (b.processing_date as string) ?? (b.invoice_date as string) ?? null,
      contract_id: (b.contract_id as string) ?? null,
      invoice_no: String(b.invoice_no),
      invoice_date: (b.invoice_date as string) ?? null,
      t1: primaryService?.t1 ?? (b.t1 as string) ?? null,
      t2: primaryService?.t2 ?? (b.t2 as string) ?? null,
      t3: primaryService?.t3 ?? (b.t3 as string) ?? null,
      product_id: primaryService?.product_id ?? (b.product_id as string) ?? null,
      product: primaryService?.product ?? (b.product as string) ?? products.find((p) => p.id === b.product_id)?.name ?? null,
      location: primaryService?.location ?? (b.location as string) ?? null,
      tanker_name: primaryService?.tanker_name ?? (b.tanker_name as string) ?? null,
      trips: primaryService?.trips == null ? (b.trips ? Number(b.trips) : null) : Number(primaryService.trips),
      item_no: (b.item_no as string) ?? null,
      cost_element: primaryService?.cost_element ?? (b.cost_element as string) ?? null,
      service_from: primaryService?.service_from ?? (b.service_from as string) ?? null,
      service_to: primaryService?.service_to ?? (b.service_to as string) ?? null,
      amount: incomingServices ? serviceTotal(incomingServices) : rawAmount,
      status: (b.status as string) ?? 'Pending',
      remarks: (b.remarks as string) ?? null,
      services: incomingServices ?? undefined,
    })
    if (!inv.services?.length) inv.services = invoiceServiceRows(inv)
    inv.contracts = embedContract(contractById(inv.contract_id))
    invoices.unshift(inv)
    audit('Create', 'Invoice', inv.id, `Invoice ${inv.invoice_no} created`)
    let autoApproved = false
    let po: PoVersion | null = null
    const limit = Number(settingOf('auto_approve_limit') ?? 0)
    if (Number.isFinite(limit) && limit > 0 && inv.amount > 0 && inv.amount <= limit) {
      inv.status = 'Approved'
      inv.approved_by = 'auto-approve'
      inv.approved_date = nowIso()
      inv.approved_amount = inv.amount
      autoApproved = true
      audit('AutoApprove', 'Invoice', inv.id, `Invoice ${inv.invoice_no} auto-approved (Rs ${inv.amount} ≤ ${limit})`)
      if (truthySetting('po_auto_generate', true)) po = makePoForInvoice(inv)
    }
    const notifyApprovers = !autoApproved && truthySetting('notify_on_submit', true)
    if (notifyApprovers) audit('NotifyApprovers', 'Invoice', inv.id, `Invoice ${inv.invoice_no} submitted for approval`)
    return { invoice: listInvoice(inv), autoApproved, po, notifyApprovers } as T
  }

  if (m === 'POST' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'invoices' && parts[3] === 'approve') {
    const inv = invoices.find((i) => i.id === parts[2])
    if (!inv) fail('Invoice not found')
    assertOpenDate(invoiceBudgetDate(inv))
    inv.status = 'Approved'
    inv.approved_by = 'admin@prl.com.pk'
    inv.approved_date = nowIso()
    inv.approved_amount = (body as Record<string, unknown>)?.approvedAmount ? Number((body as Record<string, unknown>).approvedAmount) : null
    inv.updated_at = nowIso()
    audit('Approve', 'Invoice', inv.id, `Invoice ${inv.invoice_no} approved`)
    const po = truthySetting('po_auto_generate', true) ? makePoForInvoice(inv) : null
    return { invoice: listInvoice(inv), po } as T
  }

  if (m === 'POST' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'invoices' && parts[3] === 'reject') {
    const reason = String((body as Record<string, unknown>)?.reason ?? '').trim()
    if (!reason) fail('Rejection reason is required')
    const inv = invoices.find((i) => i.id === parts[2])
    if (!inv) fail('Invoice not found')
    assertOpenDate(invoiceBudgetDate(inv))
    inv.status = 'Rejected'
    inv.approved_by = 'admin@prl.com.pk'
    inv.approved_date = nowIso()
    inv.remarks = reason
    inv.updated_at = nowIso()
    audit('Reject', 'Invoice', inv.id, `Invoice ${inv.invoice_no} rejected: ${reason}`)
    return { invoice: listInvoice(inv) } as T
  }

  if (m === 'POST' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'invoices' && parts[3] === 'po') {
    const inv = invoices.find((i) => i.id === parts[2])
    if (!inv) fail('Invoice not found')
    assertOpenPayment(inv)
    if (inv.status !== 'Approved') fail('Payment order requires an approved invoice')
    const po = makePoForInvoice(inv)
    return { po } as T
  }

  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'invoices') {
    const inv = invoices.find((i) => i.id === parts[2])
    if (!inv) fail('Invoice not found')
    const updates = (body ?? {}) as Record<string, unknown>
    if ('invoice_date' in updates && !updates.invoice_date) fail('Invoice date is required')
    if ('contract_id' in updates && !updates.contract_id) fail('Contract is required')
    const incomingServices = mockServiceRows(
      {
        ...updates,
        contract_id: (updates.contract_id as string | undefined) ?? inv.contract_id ?? '',
      },
      Boolean(updates.masterAccess),
    )
    if (incomingServices) {
      const primary = incomingServices[0]!
      updates.t1 = primary.t1
      updates.t2 = primary.t2
      updates.t3 = primary.t3
      updates.product_id = primary.product_id
      updates.product = primary.product
      updates.location = primary.location
      updates.tanker_name = primary.tanker_name
      updates.trips = primary.trips
      updates.cost_element = primary.cost_element
      updates.service_from = primary.service_from
      updates.service_to = primary.service_to
      updates.amount = serviceTotal(incomingServices)
      updates.services = incomingServices
    } else {
      if ('amount' in updates) {
        const amount = Math.round(Number(updates.amount ?? 0) * 100) / 100
        if (!Number.isFinite(amount) || amount <= 0) fail('Amount must be greater than zero')
        updates.amount = amount
      }
      if (inv.services?.length) {
        const summaryFields = ['t1', 't2', 't3', 'product_id', 'product', 'location', 'tanker_name', 'trips', 'cost_element', 'service_from', 'service_to', 'amount']
        const changed = summaryFields.some(
          (field) => field in updates && String(updates[field] ?? '') !== String((inv as unknown as Record<string, unknown>)[field] ?? ''),
        )
        if (changed) fail('This invoice has service lines; update the service lines instead of the invoice summary fields')
      }
    }
    if (!updates.masterAccess) {
      assertOpenDate(invoiceBudgetDate(inv))
      if ('invoice_date' in updates) assertOpenDate((updates.invoice_date as string) ?? null)
      if ('service_from' in updates) assertOpenDate((updates.service_from as string) ?? null)
    }
    reassignContractVendor(
      (updates.contract_id as string | null | undefined) ?? inv.contract_id,
      updates.vendor_id,
      updates.masterAccess,
    )
    const fields: (keyof Invoice)[] = ['serial_no', 'processing_date', 'contract_id', 'invoice_no', 'invoice_date', 't1', 't2', 't3', 'product_id', 'product', 'location', 'tanker_name', 'trips', 'item_no', 'cost_element', 'service_from', 'service_to', 'amount', 'status', 'remarks']
    for (const f of fields) if (f in updates) inv[f] = updates[f] as never
    if (incomingServices) inv.services = incomingServices
    else if (!inv.services?.length) inv.services = invoiceServiceRows(inv)
    inv.updated_at = nowIso()
    inv.updated_by = 'admin@prl.com.pk'
    audit('Update', 'Invoice', inv.id, `Invoice ${inv.invoice_no} updated`)
    return { invoice: listInvoice(inv) } as T
  }

  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'invoices') {
    const idx = invoices.findIndex((i) => i.id === parts[2])
    if (idx === -1) fail('Invoice not found')
    assertOpenDate(invoiceBudgetDate(invoices[idx]))
    if (pos.some((p) => p.invoice_id === parts[2])) fail('Cannot delete invoice with generated payment orders')
    invoices.splice(idx, 1)
    audit('Delete', 'Invoice', parts[2], 'Invoice deleted')
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/contracts') {
    return { contracts: [...contracts].sort((a, b) => a.contract_no.localeCompare(b.contract_no)).map(decorateContract) } as T
  }
  if (m === 'POST' && path === '/api/contracts') {
    const b = (body ?? {}) as Record<string, unknown>
    if (!b.contract_no || !b.vendor_id) fail('Contract number and vendor are required')
    assertOpenDate((b.start_date as string) ?? null)
    const c: Contract = {
      id: uid(),
      contract_no: String(b.contract_no),
      vendor_id: String(b.vendor_id),
      service: (b.service as string) ?? null,
      start_date: (b.start_date as string) ?? null,
      end_date: (b.end_date as string) ?? null,
      value: Number(b.value ?? 0),
      status: (b.status as string) ?? 'Open',
      vendors: (() => {
        const v = vendors.find((x) => x.id === b.vendor_id)
        return v ? [{ name: v.name, email: v.email }] : null
      })(),
    }
    contracts.push(c)
    const incoming =
      (b.services as Array<{ t1: string; t2?: string | null; t3?: string | null; product_id?: string | null }>) ?? []
    if (incoming.length) {
      replaceContractServices(c.id, incoming)
      c.service = incoming.map((s) => s.t2 || s.t1).filter(Boolean).join(', ') || c.service
    }
    return { contract: decorateContract(c) } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'contracts') {
    const c = contracts.find((x) => x.id === parts[2])
    if (!c) fail('Contract not found')
    const b = (body ?? {}) as Record<string, unknown>
    assertOpenDate(c.start_date)
    if ('start_date' in b) assertOpenDate((b.start_date as string) ?? null)
    const fields: (keyof Contract)[] = ['contract_no', 'vendor_id', 'service', 'start_date', 'end_date', 'value', 'status']
    for (const f of fields) if (f in b) c[f] = b[f] as never
    const v = vendors.find((x) => x.id === c.vendor_id)
    c.vendors = v ? [{ name: v.name, email: v.email }] : null
    if (Array.isArray(b.services)) {
      const incoming = b.services as Array<{ t1: string; t2?: string | null; t3?: string | null }>
      replaceContractServices(c.id, incoming)
      c.service = incoming.map((s) => s.t2 || s.t1).filter(Boolean).join(', ') || c.service
    }
    return { contract: decorateContract(c) } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'contracts') {
    const idx = contracts.findIndex((x) => x.id === parts[2])
    if (idx === -1) fail('Contract not found')
    assertOpenDate(contracts[idx].start_date)
    if (invoices.some((i) => i.contract_id === parts[2])) fail('Cannot delete contract with linked invoices')
    replaceContractServices(parts[2], [])
    contracts.splice(idx, 1)
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/vendors') return { vendors: [...vendors].sort((a, b) => a.name.localeCompare(b.name)).map(decorateVendor) } as T
  if (m === 'POST' && path === '/api/vendors') {
    const b = (body ?? {}) as Record<string, unknown>
    if (!b.name) fail('Vendor name is required')
    const v: Vendor = { id: uid(), name: String(b.name), email: (b.email as string) ?? null, created_at: nowIso(), updated_at: nowIso() }
    vendors.push(v)
    if (Array.isArray(b.emails)) replaceVendorEmails(v.id, b.emails as Array<string | { email: string }>)
    else if (v.email) replaceVendorEmails(v.id, [v.email])
    return { vendor: decorateVendor(v) } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'vendors') {
    const v = vendors.find((x) => x.id === parts[2])
    if (!v) fail('Vendor not found')
    const b = (body ?? {}) as Record<string, unknown>
    if (b.name !== undefined) v.name = String(b.name)
    if (b.email !== undefined) v.email = (b.email as string) ?? null
    v.updated_at = nowIso()
    if (Array.isArray(b.emails)) replaceVendorEmails(v.id, b.emails as Array<string | { email: string }>)
    else if (b.email !== undefined && v.email) replaceVendorEmails(v.id, [v.email])
    return { vendor: decorateVendor(v) } as T
  }
  if (m === 'PUT' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'vendors' && parts[3] === 'email') {
    const v = vendors.find((x) => x.id === parts[2])
    if (!v) fail('Vendor not found')
    v.email = ((body ?? {}) as Record<string, unknown>).email as string ?? null
    v.updated_at = nowIso()
    replaceVendorEmails(v.id, v.email ? [v.email] : [])
    return { vendor: decorateVendor(v) } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'vendors') {
    const idx = vendors.findIndex((x) => x.id === parts[2])
    if (idx === -1) fail('Vendor not found')
    if (contracts.some((c) => c.vendor_id === parts[2])) fail('Cannot delete vendor with linked contracts')
    replaceVendorEmails(parts[2], [])
    vendors.splice(idx, 1)
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/service-matrix') {
    return { serviceMatrix: [...serviceMatrix].sort((a, b) => a.t1.localeCompare(b.t1)).map(decorateServiceRow) } as T
  }
  if (m === 'POST' && path === '/api/service-matrix') {
    const b = (body ?? {}) as Record<string, unknown>
    if (!b.t1) fail('T1 is required')
    const row: ServiceRow = {
      id: uid(),
      t1: String(b.t1),
      t2: (b.t2 as string) ?? null,
      t3: (b.t3 as string) ?? null,
      product_id: (b.product_id as string) || null,
      cost_element: (b.cost_element as string) ?? null,
      tanker_required: Boolean(b.tanker_required),
      trips: Boolean(b.trips),
      locations: normalizeLocations(b.locations),
    }
    serviceMatrix.push(row)
    return { service: decorateServiceRow(row) } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'service-matrix') {
    const row = serviceMatrix.find((x) => x.id === parts[2])
    if (!row) fail('Service row not found')
    const b = (body ?? {}) as Record<string, unknown>
    if (b.t1 !== undefined) row.t1 = String(b.t1)
    if (b.t2 !== undefined) row.t2 = (b.t2 as string) || null
    if (b.t3 !== undefined) row.t3 = (b.t3 as string) || null
    if (b.product_id !== undefined) row.product_id = (b.product_id as string) || null
    if (b.cost_element !== undefined) row.cost_element = (b.cost_element as string) || null
    if (b.tanker_required !== undefined) row.tanker_required = Boolean(b.tanker_required)
    if (b.trips !== undefined) row.trips = Boolean(b.trips)
    if (b.locations !== undefined) row.locations = normalizeLocations(b.locations)
    return { service: decorateServiceRow(row) } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'service-matrix') {
    const idx = serviceMatrix.findIndex((x) => x.id === parts[2])
    if (idx === -1) fail('Service row not found')
    serviceMatrix.splice(idx, 1)
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/products') {
    return { products: [...products].sort((a, b) => a.name.localeCompare(b.name)) } as T
  }
  if (m === 'POST' && path === '/api/products') {
    const b = (body ?? {}) as Record<string, unknown>
    const code = String(b.code ?? '').trim().toUpperCase()
    const name = String(b.name ?? '').trim()
    if (!code) fail('Product code is required')
    if (!name) fail('Product name is required')
    if (products.some((p) => p.code === code)) fail('Product code already exists')
    if (products.some((p) => p.name.toLowerCase() === name.toLowerCase())) fail('Product name already exists')
    const row: ProductRow = {
      id: uid(),
      code,
      name,
      category: String(b.category ?? 'General').trim() || 'General',
      unit: String(b.unit ?? '').trim(),
      description: String(b.description ?? '').trim(),
      status: b.status === 'Inactive' ? 'Inactive' : 'Active',
      created_at: nowIso(),
      updated_at: nowIso(),
    }
    products.push(row)
    audit('Create', 'Product', row.id, `Product ${row.code} created`)
    return { product: row } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'products') {
    const row = products.find((p) => p.id === parts[2])
    if (!row) fail('Product not found')
    const b = (body ?? {}) as Record<string, unknown>
    const code = b.code === undefined ? row.code : String(b.code).trim().toUpperCase()
    const name = b.name === undefined ? row.name : String(b.name).trim()
    if (!code) fail('Product code is required')
    if (!name) fail('Product name is required')
    if (products.some((p) => p.id !== row.id && p.code === code)) fail('Product code already exists')
    if (products.some((p) => p.id !== row.id && p.name.toLowerCase() === name.toLowerCase())) fail('Product name already exists')
    row.code = code
    row.name = name
    if (b.category !== undefined) row.category = String(b.category).trim() || 'General'
    if (b.unit !== undefined) row.unit = String(b.unit).trim()
    if (b.description !== undefined) row.description = String(b.description).trim()
    if (b.status !== undefined) row.status = b.status === 'Inactive' ? 'Inactive' : 'Active'
    row.updated_at = nowIso()
    audit('Update', 'Product', row.id, `Product ${row.code} updated`)
    return { product: row } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'products') {
    const idx = products.findIndex((p) => p.id === parts[2])
    if (idx === -1) fail('Product not found')
    if (serviceMatrix.some((m) => m.product_id === parts[2])) fail('Cannot delete product linked to service catalog rows')
    if (invoices.some((i) => i.product_id === parts[2])) fail('Cannot delete product linked to invoices')
    products.splice(idx, 1)
    audit('Delete', 'Product', parts[2], 'Product deleted')
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/cost-elements') return { costElements } as T
  if (m === 'POST' && path === '/api/cost-elements') {
    const b = (body ?? {}) as Record<string, unknown>
    if (!b.code) fail('Code is required')
    const row: CostRow = { code: String(b.code), name: (b.name as string) ?? null }
    costElements.push(row)
    return { costElement: row } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'cost-elements') {
    const code = decodeURIComponent(parts[2])
    const row = costElements.find((x) => x.code === code)
    if (!row) fail('Cost element not found')
    const name = ((body ?? {}) as Record<string, unknown>).name
    if (!name || typeof name !== 'string') fail('Name is required')
    row.name = name.trim()
    return { costElement: row } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'cost-elements') {
    const code = decodeURIComponent(parts[2])
    const idx = costElements.findIndex((x) => x.code === code)
    if (idx === -1) fail('Cost element not found')
    costElements.splice(idx, 1)
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/users') {
    return { users: users.map((u) => ({ ...u, can_sign_in: Boolean(u.auth_id) })) } as T
  }
  if (m === 'POST' && path === '/api/users') {
    const b = (body ?? {}) as Record<string, unknown>
    if (!b.username) fail('Username is required')
    if (!b.full_name) fail('Full name is required')
    if (!b.email) fail('Email is required')
    if (!b.role_id) fail('Role is required')
    if (!b.password || String(b.password).length < 8) fail('Password must be at least 8 characters')
    const username = String(b.username).trim().toLowerCase()
    const email = String(b.email).trim().toLowerCase()
    if (users.some((x) => x.username === username)) fail('Username already exists')
    if (users.some((x) => x.email === email)) fail('Email already exists')
    const id = uid()
    const u: UserRow = {
      id,
      username,
      full_name: String(b.full_name).trim(),
      email,
      role_id: String(b.role_id),
      status: (b.status as string) ?? 'active',
      auth_id: id,
      last_login: null,
      can_sign_in: true,
      roles: roleById(String(b.role_id)),
    }
    users.push(u)
    return { user: u } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'users') {
    const u = users.find((x) => x.id === parts[2])
    if (!u) fail('User not found')
    const b = (body ?? {}) as Record<string, unknown>
    if (b.username !== undefined) u.username = String(b.username).trim().toLowerCase()
    if (b.full_name !== undefined) u.full_name = String(b.full_name).trim()
    if (b.email !== undefined) u.email = String(b.email).trim().toLowerCase()
    if (b.role_id !== undefined) u.role_id = (b.role_id as string) || null
    if (b.status !== undefined) {
      if (u.auth_id === 'demo-admin-id' && b.status === 'inactive') fail('You cannot deactivate your own account')
      u.status = String(b.status)
    }
    if (b.password) {
      if (String(b.password).length < 8) fail('Password must be at least 8 characters')
      if (!u.auth_id) u.auth_id = u.id
      u.can_sign_in = true
    }
    u.roles = roleById(u.role_id)
    u.can_sign_in = Boolean(u.auth_id)
    return { user: u } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'users') {
    const idx = users.findIndex((x) => x.id === parts[2])
    if (idx === -1) fail('User not found')
    if (users[idx].auth_id === 'demo-admin-id') fail('You cannot delete your own account')
    users.splice(idx, 1)
    return { ok: true } as T
  }

  if (m === 'GET' && path === '/api/roles') return { roles } as T
  if (m === 'GET' && path === '/api/permissions') return { permissions } as T
  if (m === 'POST' && path === '/api/roles') {
    const b = (body ?? {}) as Record<string, unknown>
    const name = String(b.name ?? '').trim().toLowerCase()
    if (name.length < 2) fail('Role name must be at least 2 characters')
    if (roles.some((r) => r.name === name)) fail('Role name already exists')
    const permissionIds = Array.isArray(b.permission_ids) ? (b.permission_ids as string[]) : []
    const role: Role = {
      id: uid(),
      name,
      description: String(b.description ?? ''),
      color: String(b.color ?? '#60a5fa'),
      role_permissions: permissionIds.map((permission_id) => ({ permission_id })),
    }
    roles.push(role)
    return { role } as T
  }
  if (m === 'PUT' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'roles') {
    const role = roles.find((x) => x.id === parts[2])
    if (!role) fail('Role not found')
    const b = (body ?? {}) as Record<string, unknown>
    const system = role.id.startsWith('00000000-0000-0000-0000-00000000000')
    if (b.name !== undefined) {
      const nextName = String(b.name).trim().toLowerCase()
      if (system && nextName !== role.name) fail('System role names cannot be changed')
      role.name = nextName
    }
    if (b.description !== undefined) role.description = String(b.description ?? '')
    if (b.color !== undefined) role.color = String(b.color ?? role.color)
    if (Array.isArray(b.permission_ids)) {
      const ids = role.id === R_ADMIN ? PERMISSION_IDS : (b.permission_ids as string[])
      role.role_permissions = ids.map((permission_id) => ({ permission_id }))
    }
    return { role } as T
  }
  if (m === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'roles') {
    const idx = roles.findIndex((x) => x.id === parts[2])
    if (idx === -1) fail('Role not found')
    const role = roles[idx]
    if (role.id.startsWith('00000000-0000-0000-0000-00000000000')) fail('System roles cannot be deleted')
    if (users.some((u) => u.role_id === role.id)) fail('Cannot delete a role that is still assigned to users')
    roles.splice(idx, 1)
    return { ok: true } as T
  }
  if (m === 'GET' && path === '/api/audit-log') return { auditLog: auditLog.slice(0, 200) } as T

  if (m === 'GET' && matchPath(path) === '/api/fy-lock') {
    return { passwordSet: Boolean(fyPasswordHash), unlocked: fyUnlocked(), currentFy: currentFiscalYear() } as T
  }
  if (m === 'POST' && matchPath(path) === '/api/fy-lock/password') {
    const b = (body ?? {}) as { password?: string; currentPassword?: string }
    const pw = normalizeUnlockPassword(String(b.password ?? ''))
    if (pw.length < 8) fail('Password must be at least 8 characters')
    if (pw.length > 128) fail('Password is too long')
    if (fyPasswordHash) {
      const current = normalizeUnlockPassword(String(b.currentPassword ?? ''))
      if (!current) fail('Current password is required')
      if (!(await verifyFyPassword(current, fyPasswordHash))) fail('Current password is incorrect')
    }
    fyPasswordHash = await hashFyPassword(pw)
    fyUnlockedUntil = 0
    return { ok: true, passwordSet: true } as T
  }
  if (m === 'POST' && matchPath(path) === '/api/fy-lock/unlock') {
    if (Date.now() < fyUnlockBlockedUntil) fail('Too many attempts. Try again in a moment.')
    const pw = normalizeUnlockPassword(String((body as { password?: string } | null)?.password ?? ''))
    if (!fyPasswordHash) fail('No unlock password has been set. Ask an administrator to set one.')
    if (!(await verifyFyPassword(pw, fyPasswordHash))) {
      fyUnlockFails += 1
      if (fyUnlockFails >= 5) {
        fyUnlockBlockedUntil = Date.now() + 30_000
        fyUnlockFails = 0
      }
      fail('Incorrect password')
    }
    fyUnlockFails = 0
    fyUnlockedUntil = Date.now() + 8 * 60 * 60 * 1000
    return { ok: true, unlocked: true } as T
  }
  if (m === 'POST' && matchPath(path) === '/api/fy-lock/lock') {
    fyUnlockedUntil = 0
    return { ok: true, unlocked: false } as T
  }

  if (m === 'GET' && path === '/api/email-templates') {
    let templates: unknown[] = []
    try {
      const parsed = JSON.parse(settingOf('email_templates') ?? '[]') as unknown
      if (Array.isArray(parsed)) templates = parsed
    } catch {
      templates = []
    }
    return { templates } as T
  }
  if (m === 'PUT' && path === '/api/email-templates') {
    const templates = (body as { templates?: unknown })?.templates
    if (!Array.isArray(templates)) fail('templates array is required')
    const value = JSON.stringify(templates)
    const row = settings.find((s) => s.key === 'email_templates')
    if (row) row.value = value
    else settings.push({ key: 'email_templates', value })
    persistSettings()
    audit('Update', 'EmailTemplates', null, `Saved ${templates.length} custom email template(s)`)
    return { templates } as T
  }

  if (m === 'GET' && path === '/api/settings') {
    return { settings: settings.filter((s) => s.key !== 'fy_lock_password') } as T
  }
  if (m === 'PUT' && path === '/api/settings') {
    const entries = (body as { settings?: { key: string; value: string }[] })?.settings ?? []
    if (!Array.isArray(entries) || !entries.length) fail('settings array is required')
    for (const entry of entries) {
      if (entry.key === 'fy_lock_password') continue
      const s = settings.find((x) => x.key === entry.key)
      if (s) s.value = String(entry.value ?? '')
      else settings.push({ key: entry.key, value: String(entry.value ?? '') })
    }
    persistSettings()
    return { ok: true, updated: entries.length } as T
  }

  if (m === 'GET' && path === '/api/budgets') return { budgets: [...yearlyBudgets] } as T
  if (m === 'PUT' && path === '/api/budgets') {
    const fy = String(((body ?? {}) as { fy?: string }).fy ?? '').trim()
    const payload = (body ?? {}) as { lines?: Array<{ id?: string; cost_element?: string; amount?: number; notes?: string }>; masterAccess?: boolean }
    const incoming = payload.lines
    if (!fy) fail('fy is required')
    if (!Array.isArray(incoming)) fail('lines array is required')
    const seen = new Set<string>()
    const unique: BudgetLine[] = []
    for (const row of incoming) {
      const code = String(row.cost_element ?? '').trim()
      if (!code) continue
      const key = code.toUpperCase()
      if (seen.has(key)) continue
      seen.add(key)
      unique.push({
        id: String(row.id || uid()),
        fy,
        cost_element: code,
        amount: Math.max(0, Math.round((Number(row.amount ?? 0) || 0) * 100) / 100),
        notes: String(row.notes ?? '').trim(),
      })
    }
    const previous = yearlyBudgets.filter((b) => b.fy === fy)
    const increasing = unique.some((row) => {
      const old = previous.find((x) => x.cost_element.toUpperCase() === row.cost_element.toUpperCase())
      return isBudgetIncrease(old?.amount, row.amount)
    })
    if (increasing && !payload.masterAccess) fail('Budget increase requires Master Access')
    if (!(increasing && payload.masterAccess)) assertOpenFy(fy)
    for (let i = yearlyBudgets.length - 1; i >= 0; i--) {
      if (yearlyBudgets[i]!.fy === fy) yearlyBudgets.splice(i, 1)
    }
    yearlyBudgets.push(...unique)
    return { budgets: unique, fy } as T
  }

  if (m === 'GET' && parts[0] === 'api' && parts[1] === 'accruals') {
    const fy = new URLSearchParams(path.split('?')[1] ?? '').get('fy')?.trim() ?? ''
    const shaped = pos.map(shapePaymentOrder)
    const snapFor = (year: string) => {
      const override = accrualOverrides.find((row) => row.fy === year)?.amount ?? null
      const snap = accrualForFy(year, invoices, shaped, override)
      const unpaidInvoices = invoices
        .filter((i) => invoiceBudgetFy(i) === year && (i.status === 'Pending' || i.status === 'Approved'))
        .map((i) => ({
          id: i.id,
          invoice_no: i.invoice_no,
          invoice_date: i.invoice_date,
          service_from: i.service_from,
          service_to: i.service_to,
          status: i.status,
          amount: invoiceAccrualAmount(i),
        }))
      return { ...snap, invoices: unpaidInvoices }
    }
    if (!fy) {
      const years = new Set<string>([
        ...nearbyFiscalYears(new Date(), 3, 0),
        ...invoices.map((i) => invoiceBudgetFy(i)).filter((y): y is string => Boolean(y)),
        ...accrualOverrides.map((row) => row.fy),
      ])
      return { years: [...years].sort().map(snapFor) } as T
    }
    return snapFor(fy) as T
  }
  if (m === 'PUT' && path === '/api/accruals') {
    const b = (body ?? {}) as { fy?: string; override?: number | null; masterAccess?: boolean }
    const fy = String(b.fy ?? '').trim()
    if (!fy) fail('fy is required')
    if (!b.masterAccess) fail('Accrual override requires Master Access')
    let override: number | null = null
    if (b.override !== null && b.override !== undefined && String(b.override) !== '') {
      override = Number(b.override)
      if (!Number.isFinite(override) || override < 0) fail('override must be a non-negative number or null')
    }
    accrualOverrides = accrualOverrides.filter((row) => row.fy !== fy)
    if (override != null) accrualOverrides.push({ fy, amount: override })
    const snap = accrualForFy(fy, invoices, pos.map(shapePaymentOrder), override)
    const unpaidInvoices = invoices
      .filter((i) => invoiceBudgetFy(i) === fy && (i.status === 'Pending' || i.status === 'Approved'))
      .map((i) => ({
        id: i.id,
        invoice_no: i.invoice_no,
        invoice_date: i.invoice_date,
        service_from: i.service_from,
        service_to: i.service_to,
        status: i.status,
        amount: invoiceAccrualAmount(i),
      }))
    return { ...snap, invoices: unpaidInvoices } as T
  }

  if (m === 'GET' && path === '/api/followups/pending') return pendingFollowups() as T
  if (m === 'GET' && path === '/api/followups/status') {
    return { serviceConfigured: false, from: '' } as T
  }
  if (m === 'POST' && path === '/api/followups/send') {
    const ids = (body as { invoiceIds?: string[] })?.invoiceIds ?? []
    if (!Array.isArray(ids) || !ids.length) fail('invoiceIds array is required')
    for (const id of ids) {
      const inv = invoices.find((i) => i.id === id)
      if (inv) assertOpenDate(invoiceBudgetDate(inv))
    }
    audit('SendFollowups', 'Email', null, `Sent ${ids.length} follow-up email(s)`)
    return { sent: ids, failed: [], serviceConfigured: false } as T
  }

  if (m === 'GET' && path === '/api/payment-orders') {
    return { paymentOrders: pos.map(shapePaymentOrder) } as T
  }

  if (m === 'GET' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'payment-orders' && parts[3] === 'history') {
    return { history: poHistory.filter((h) => h.po_id === parts[2]).sort((a, b) => a.created_at.localeCompare(b.created_at)) } as T
  }

  if (m === 'POST' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'payment-orders' && parts[3] === 'approve') {
    const po = pos.find((p) => p.id === parts[2])
    if (!po) fail('Payment order not found')
    const inv = invoices.find((i) => i.id === po.invoice_id)
    assertOpenPayment(inv ?? {})
    if (po.status === 'Cleared') fail('Payment order already cleared and payment released')
    if (po.status === 'Rejected') fail('Rejected payment orders cannot be approved')
    const payload = (body as { releasedAmount?: number; remarks?: string; releasedVia?: string; releaseReference?: string } | null)
    const requested = payload?.releasedAmount
    const releasedAmount = requested == null ? po.amount : Number(requested)
    if (releasedAmount < 0) fail('Released amount cannot be negative')
    const remarks = String(payload?.remarks ?? '').trim() || null
    const viaRaw = payload?.releasedVia
    const releasedVia = viaRaw == null || viaRaw === '' ? null : parseReleasedVia(viaRaw)
    if (viaRaw != null && String(viaRaw).trim() !== '' && !releasedVia) fail('Invalid releasedVia')
    const releaseReference = String(payload?.releaseReference ?? '').trim() || null
    const now = nowIso()
    po.status = 'Cleared'
    po.finance_approved_by = 'admin@prl.com.pk'
    po.finance_approved_at = now
    po.finance_remarks = remarks
    po.released_amount = releasedAmount
    po.released_by = 'admin@prl.com.pk'
    po.released_at = now
    po.released_via = releasedVia
    po.release_reference = releaseReference
    poHistory.push({ id: uid(), po_id: po.id, invoice_id: po.invoice_id, action: 'FinanceApproved', actor: 'admin@prl.com.pk', amount: releasedAmount, remarks, created_at: now })
    poHistory.push({ id: uid(), po_id: po.id, invoice_id: po.invoice_id, action: 'PaymentReleased', actor: 'admin@prl.com.pk', amount: releasedAmount, remarks: remarks ?? 'Payment released to surveyor; amount deducted from budget', created_at: now })
    audit('FinanceClearPO', 'PaymentOrder', po.id, `PO ${po.serial_no} cleared by finance; Rs ${releasedAmount} released to surveyor`)
    if (inv) {
      inv.status = 'Paid'
      audit('MarkPaid', 'Invoice', inv.id, `Invoice ${inv.invoice_no} marked Paid after PO ${po.serial_no} released`)
    }
    return { po: shapePaymentOrder(po) } as T
  }

  if (m === 'POST' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'payment-orders' && parts[3] === 'reject') {
    const po = pos.find((p) => p.id === parts[2])
    if (!po) fail('Payment order not found')
    const inv = invoices.find((i) => i.id === po.invoice_id)
    assertOpenPayment(inv ?? {})
    const reason = String((body as { reason?: string } | null)?.reason ?? '').trim()
    if (!reason) fail('Rejection reason is required')
    if (po.status === 'Cleared') fail('Cleared payment orders cannot be rejected')
    if (po.status === 'Rejected') fail('Payment order already rejected')
    const now = nowIso()
    po.status = 'Rejected'
    po.finance_approved_by = 'admin@prl.com.pk'
    po.finance_approved_at = now
    po.finance_remarks = reason
    po.released_amount = null
    po.released_by = null
    po.released_at = null
    po.released_via = null
    po.release_reference = null
    poHistory.push({ id: uid(), po_id: po.id, invoice_id: po.invoice_id, action: 'FinanceRejected', actor: 'admin@prl.com.pk', amount: po.amount, remarks: reason, created_at: now })
    audit('FinanceRejectPO', 'PaymentOrder', po.id, `PO ${po.serial_no} rejected by finance: ${reason}`)
    return { po: shapePaymentOrder(po) } as T
  }


  if (m === 'GET' && path === '/api/archive/admin/settings') {
    return { settings: demoArchiveSettings } as T
  }
  if (m === 'PUT' && path === '/api/archive/admin/settings') {
    const b = (body ?? {}) as Partial<DemoArchiveSettings>
    const rootPath = String(b.rootPath ?? '').trim()
    if (!rootPath || rootPath.length > 1000) fail('Enter a valid archive root path.')
    const access = (value: unknown): DemoArchiveAccess => (['none', 'view', 'save'].includes(String(value)) ? String(value) as DemoArchiveAccess : 'none')
    demoArchiveSettings = {
      rootPath,
      rootLabel: String(b.rootLabel ?? '').trim().slice(0, 80) || DEMO_ARCHIVE_LABEL,
      defaultAccess: access(b.defaultAccess),
      roles: Object.fromEntries(Object.entries(b.roles ?? {}).map(([key, value]) => [key.toLowerCase(), access(value)])),
      users: Object.fromEntries(Object.entries(b.users ?? {}).map(([key, value]) => [key.toLowerCase(), access(value)])),
      allowLocalSave: Boolean(b.allowLocalSave),
    }
    if (typeof localStorage !== 'undefined') localStorage.setItem(ARCHIVE_SETTINGS_STORAGE_KEY, JSON.stringify(demoArchiveSettings))
    return { settings: demoArchiveSettings } as T
  }
  if (m === 'GET' && path === '/api/archive/config') {
    return { rootLabel: demoArchiveSettings.rootLabel, path: '', canView: true, canSave: true, allowLocalSave: demoArchiveSettings.allowLocalSave, access: 'save' } as T
  }
  if (m === 'GET' && matchPath(path) === '/api/archive/browse') {
    const qs = new URLSearchParams(path.split('?')[1] ?? '')
    return archiveBrowse(qs.get('path') ?? '') as T
  }
  if (m === 'POST' && path === '/api/archive/folders') {
    const b = (body ?? {}) as { name?: string; parentPath?: string | null }
    const name = String(b.name ?? '').replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, ' ').trim()
    if (!name || name.length > 80 || name.includes('..')) fail('Folder names must be between 1 and 80 characters.')
    const parentPath = String(b.parentPath ?? '').replace(/^\/+|\/+$/g, '')
    if (parentPath && !archiveFolders.some((folder) => folder.path === parentPath)) fail('Parent folder not found')
    const path = parentPath ? `${parentPath}/${name}` : name
    if (archiveFolders.some((folder) => folder.path.toLowerCase() === path.toLowerCase())) fail('A folder with that name already exists here')
    const folder = { name, path }
    archiveFolders.push(folder)
    return { folder } as T
  }
  if (m === 'POST' && path === '/api/archive/files') {
    const form = body as FormData
    const files = form.getAll('files').filter((item): item is File => item instanceof File)
    if (!files.length) fail('No files were provided for archiving.')
    const folderPath = String(form.get('folderPath') ?? '').replace(/^\/+|\/+$/g, '')
    if (folderPath && !archiveFolders.some((folder) => folder.path === folderPath)) fail('Archive folder not found')
    const meta = {
      serialNo: String(form.get('serialNo') ?? ''),
      invoiceNo: String(form.get('invoiceNo') ?? ''),
      reportNo: String(form.get('reportNo') ?? ''),
      entryDate: String(form.get('entryDate') ?? ''),
    }
    const saved = files.map((file) => {
      const name = uniqueArchiveName(folderPath, buildArchiveFileName(meta, file.name))
      const path = folderPath ? `${folderPath}/${name}` : name
      const record = { name, path, sizeBytes: file.size, createdAt: nowIso() }
      archiveFiles.push(record)
      archiveBlobs.set(path, file)
      return record
    })
    return { folderPath, rootLabel: DEMO_ARCHIVE_LABEL, files: saved } as T
  }
  if (m === 'GET' && path.startsWith('/api/archive/file')) {
    const qs = new URLSearchParams(path.split('?')[1] ?? '')
    const filePath = qs.get('path') ?? ''
    const blob = archiveBlobs.get(filePath)
    if (!blob) fail('Archive file not found')
    return blob as T
  }
  if (m === 'GET' && path === '/api/import/library') {
    return { folders: importFolders, files: importFiles } as T
  }
  if (m === 'POST' && path === '/api/import/folders') {
    const b = (body ?? {}) as { name?: string; parentId?: string | null }
    const name = String(b.name ?? '').replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, ' ').trim()
    if (!name || name.length > 80 || name.includes('..')) fail('Folder names must be between 1 and 80 characters.')
    const parentId = b.parentId ? String(b.parentId) : null
    if (parentId && !importFolders.some((folder) => folder.id === parentId)) fail('Parent folder not found')
    if (importFolders.some((folder) => folder.parent_id === parentId && folder.name.toLowerCase() === name.toLowerCase())) fail('A folder with that name already exists here')
    const folder: DemoImportFolder = { id: uid(), name, parent_id: parentId, path: demoFolderPath(parentId, name), created_by: 'demo-admin-id', created_at: nowIso() }
    importFolders.push(folder)
    return { folder } as T
  }
  if (m === 'DELETE' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'import' && parts[2] === 'folders') {
    const id = parts[3]!
    if (importFolders.some((folder) => folder.parent_id === id)) fail('Delete the child folders first')
    if (importFiles.some((file) => file.folder_id === id)) fail('Delete the files in this folder first')
    const idx = importFolders.findIndex((folder) => folder.id === id)
    if (idx < 0) fail('Folder not found')
    importFolders.splice(idx, 1)
    return { ok: true } as T
  }
  if (m === 'POST' && path === '/api/import/files') {
    const form = body as FormData
    const file = form.get('file')
    if (!(file instanceof File)) fail('No file uploaded')
    const validation = await demoValidateImportFile(file)
    const id = uid()
    const record: DemoImportFile = {
      id,
      folder_id: form.get('folderId') ? String(form.get('folderId')) : null,
      name: validation.name,
      original_name: file.name,
      import_type: form.get('type') ? String(form.get('type')) : 'other',
      format: validation.format,
      mime_type: validation.mime,
      size_bytes: file.size,
      checksum_sha256: validation.checksum,
      row_count: validation.rows,
      column_count: validation.columns,
      status: 'validated',
      validation: { checks: validation.checks, warnings: validation.warnings, groups: [] },
      uploaded_by: 'demo-admin-id',
      created_at: nowIso(),
    }
    if (record.folder_id && !importFolders.some((folder) => folder.id === record.folder_id)) fail('Target folder not found')
    importFiles.unshift(record)
    importFileBlobs.set(id, file)
    return { file: record, validation: { ...validation, checksumSha256: validation.checksum, rowCount: validation.rows, columnCount: validation.columns, sizeBytes: file.size } } as T
  }
  if (m === 'GET' && parts.length === 5 && parts[0] === 'api' && parts[1] === 'import' && parts[2] === 'files' && parts[4] === 'link') {
    const file = importFiles.find((item) => item.id === parts[3])
    const blob = importFileBlobs.get(parts[3] ?? '')
    if (!file || !blob) fail('File not found')
    return { url: URL.createObjectURL(blob) } as T
  }
  if (m === 'DELETE' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'import' && parts[2] === 'files') {
    const idx = importFiles.findIndex((file) => file.id === parts[3])
    if (idx < 0) fail('File not found')
    importFiles.splice(idx, 1)
    importFileBlobs.delete(parts[3] ?? '')
    return { ok: true } as T
  }
  if (m === 'POST' && path === '/api/import/parse') {
    return { type: formType || 'invoices', fileName: 'upload.xlsx', preview: [], issues: [], totalRows: 0, validRows: 0 } as T
  }
  if (m === 'POST' && path === '/api/import/confirm') {
    const b = (body ?? {}) as { type?: string; rows?: Record<string, unknown>[]; fileName?: string; mode?: string }
    const type = b.type ?? 'invoices'
    const rows = b.rows ?? []
    const mode = b.mode === 'overwrite' ? 'overwrite' : 'append'
    const conflicts = detectDemoConflicts(type, rows)
    const autoApprove = conflicts.length === 0 || mode === 'overwrite'
    if (autoApprove) {
      const { imported, skipped, updated } = applyImportRowsDemo(type, rows, mode === 'overwrite')
      return { status: 'approved', imported, skipped, updated, duplicates: conflicts.length, type } as T
    }
    const batch: DemoImportBatch = {
      id: uid(),
      import_type: type,
      file_name: b.fileName ?? 'upload.xlsx',
      total_rows: rows.length,
      duplicate_rows: conflicts.length,
      status: 'pending',
      mode,
      rows,
      conflicts,
      submitted_by: 'you (demo)',
      decided_by: null,
      decided_at: null,
      created_at: nowIso(),
    }
    importBatches.unshift(batch)
    return { status: 'pending', imported: 0, skipped: 0, updated: 0, batchId: batch.id, duplicates: conflicts.length, type } as T
  }
  if (m === 'GET' && path === '/api/import/batches') {
    return { batches: importBatches } as T
  }
  if (m === 'POST' && parts.length === 5 && parts[1] === 'import' && parts[2] === 'batches' && parts[4] === 'decide') {
    const batch = importBatches.find((x) => x.id === parts[3])
    if (!batch) fail('Batch not found')
    if (batch.status !== 'pending') fail(`Batch already ${batch.status}`)
    const decision = String((body as { decision?: string } | null)?.decision ?? 'approve')
    const overwrite = (body as { overwrite?: boolean } | null)?.overwrite === true
    if (decision === 'approve') {
      const { imported, skipped, updated } = applyImportRowsDemo(batch.import_type, batch.rows, overwrite)
      batch.decided_by = 'you (demo)'
      batch.decided_at = nowIso()
      batch.status = 'approved'
      return { batch: { ...batch, imported, skipped, updated } } as T
    }
    batch.decided_by = 'you (demo)'
    batch.decided_at = nowIso()
    batch.status = 'rejected'
    return { batch } as T
  }

  if (m === 'POST' && path === '/api/invoices/bulk-approve') {
    const ids = ((body as { ids?: string[] } | null)?.ids ?? []).map(String)
    let approved = 0
    let poCreated = 0
    for (const id of ids) {
      const inv = invoices.find((x) => x.id === id)
      if (!inv) continue
      assertOpenDate(invoiceBudgetDate(inv))
      inv.status = 'Approved'
      approved++
      if (truthySetting('po_auto_generate', true)) {
        makePoForInvoice(inv)
        poCreated++
      }
    }
    if (approved > 0) audit('BulkApprove', 'Invoice', null, `${approved} invoices bulk-approved`)
    return { approved, poCreated, failed: [] } as T
  }
  if (m === 'POST' && path === '/api/invoices/bulk-reject') {
    const b = (body ?? {}) as { ids?: string[]; reason?: string }
    const reason = String(b.reason ?? '').trim()
    if (!reason) fail('Rejection reason is required')
    let rejected = 0
    for (const id of (b.ids ?? []).map(String)) {
      const inv = invoices.find((x) => x.id === id)
      if (!inv) continue
      assertOpenDate(invoiceBudgetDate(inv))
      inv.status = 'Rejected'
      inv.remarks = reason
      rejected++
    }
    if (rejected > 0) audit('BulkReject', 'Invoice', null, `${rejected} invoices bulk-rejected: ${reason}`)
    return { rejected } as T
  }

  if (m === 'POST' && parts.length === 3 && parts[1] === 'compare' && parts[2] === 'parse') {
    const file = isForm ? (body as FormData).get('file') : null
    if (!file || !(file instanceof File)) fail('No file uploaded')
    try {
      return (await parseLocalGroups(file)) as T
    } catch (e) {
      fail(`Could not read file in demo mode: ${(e as Error).message}`)
    }
  }
  if (m === 'POST' && path === '/api/compare') {
    const b = (body ?? {}) as { baseFileName?: string; compareFileName?: string; mismatches?: unknown[] }
    return {
      comparisonId: uid(),
      baseFileName: b.baseFileName ?? 'demo-file.pdf',
      compareFileName: b.compareFileName ?? 'demo-file.csv',
      summary: { totalRows: 4, matchedRows: 2 },
    } as T
  }
  if (m === 'POST' && parts.length === 4 && parts[0] === 'api' && parts[1] === 'compare' && parts[3] === 'send-discrepancy') {
    const vendorId = (body as { vendorId?: string })?.vendorId
    const v = vendors.find((x) => x.id === vendorId)
    if (!v?.email) fail('No surveyor email available. Add an email to the vendor first.')
    audit('SendDiscrepancy', 'Email', null, `Discrepancy email sent to ${v.name}`)
    return { ok: true, recipient: v.email } as T
  }

  fail(`Unhandled demo endpoint: ${method} ${path}`)
}
