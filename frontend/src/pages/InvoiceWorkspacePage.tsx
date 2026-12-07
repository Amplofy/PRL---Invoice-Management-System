import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  FileOutput,
  Save,
  Trash2,
  RotateCcw,
  RefreshCw,
  FolderOpen,
  Receipt,
  Landmark,
  Lock,
  Printer,
} from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '../lib/api'
import { formatMoney, formatDateTime, formatAmountWords, timeAgo } from '../lib/format'
import { contractUtilization, contractStatusLabel, emptyInvoiceServiceDraft, invoiceServiceDrafts, isSelectableContract, matrixForContract, serviceDraftPayload, serviceDraftTotal, validateInvoice, type ContractLite, type InvoiceServiceDraft, type InvoiceServiceLike, type ServiceMatrixRow, type UtilizationInvoice } from '../lib/invoice'
import { emitAppEvent } from '../lib/notify'
import { useToast } from '../components/ui/Toast'
import GlassCard from '../components/ui/GlassCard'
import StatusBadge from '../components/ui/StatusBadge'
import { statusTone } from '../lib/statusTone'
import Modal from '../components/ui/Modal'
import Button from '../components/ui/Button'
import Tabs from '../components/ui/Tabs'
import EmptyState from '../components/ui/EmptyState'
import InvoiceServiceLines from '../components/ui/InvoiceServiceLines'
import LockedAutoField from '../components/ui/LockedAutoField'
import ContractSummaryPanel from '../components/ui/ContractSummaryPanel'
import ValidationSummary from '../components/ui/ValidationSummary'
import AmountWords from '../components/ui/AmountWords'
import { Field } from '../components/ui/Field'
import DateField from '../components/ui/DateField'
import SelectMenu from '../components/ui/SelectMenu'
import InvoiceVendorField from '../components/ui/InvoiceVendorField'
import { useAuth, canApproveInvoice, canDeleteInvoice, canGeneratePo, canRejectInvoice, canUpdateInvoice } from '../lib/auth'
import { useFyLock } from '../lib/FyLockProvider'
import { useMasterAccess } from '../lib/masterAccess'
import { invoiceBudgetDate, invoiceBudgetFy, isClosedFiscalYear } from '../lib/fiscal'
import { invoiceListPath } from '../lib/invoiceWindow'
import { invoiceApprovedAmount, poGeneratedAmount, poReleasedAmount, poStatusLabel, poStatusTone } from '../lib/paymentOrder'
import { emitCrossModule, useLiveDomain } from '../lib/store'
import { isUnpaidPriorYearInvoice } from '../lib/accrual'
import { vendorNameOf } from '../lib/relations'
import { openPaymentOrderPrint } from '../lib/poBlueprint'

interface ContractFull {
  id: string
  contract_no: string
  service: string | null
  value: number
  start_date: string | null
  end_date: string | null
  status?: string | null
  services?: Array<{ id?: string; t1: string; t2: string | null; t3: string | null }>
  vendors: Array<{ name: string | null; email?: string | null }> | null
  vendor_id?: string | null
}

interface WorkspaceInvoice {
  id: string
  serial_no: string | null
  processing_date: string | null
  invoice_no: string | null
  invoice_date: string | null
  contract_id: string | null
  t1: string | null
  t2: string | null
  t3: string | null
  product_id?: string | null
  product?: string | null
  location?: string | null
  tanker_name: string | null
  trips: number | null
  item_no: string | null
  cost_element: string | null
  service_from: string | null
  service_to: string | null
  amount: number
  status: string
  remarks: string | null
  approved_by: string | null
  approved_date: string | null
  approved_amount?: number | null
  row_version?: number
  first_approved_by?: string | null
  second_approved_by?: string | null
  services?: InvoiceServiceLike[] | null
  contracts: ContractFull | ContractFull[] | null
}

interface PoVersionRow {
  id: string
  invoice_id: string
  serial_no: string
  generated_at: string
  generated_by: string | null
  status?: string | null
  amount?: number | null
  released_amount?: number | null
  released_by?: string | null
  released_at?: string | null
  finance_approved_by?: string | null
  finance_approved_at?: string | null
  finance_remarks?: string | null
  released_via?: string | null
  release_reference?: string | null
}

interface AuditEntry {
  id: string
  timestamp: string
  user_email: string | null
  action: string
  entity_type: string | null
  entity_id: string | null
  summary: string | null
}

function toContractLite(c: ContractFull): ContractLite {
  return {
    id: c.id,
    contract_no: c.contract_no,
    value: Number(c.value ?? 0),
    start_date: c.start_date,
    end_date: c.end_date,
    vendor: vendorNameOf(c, '') || null,
    service: c.service ?? null,
    status: c.status ?? null,
    services: c.services,
  }
}

function actionTone(action: string): 'ok' | 'warn' | 'err' | 'info' {
  const a = action.toLowerCase()
  if (a === 'approve' || a === 'create' || a === 'ok') return 'ok'
  if (a === 'reject' || a === 'delete') return 'err'
  if (a === 'update' || a === 'generatepo' || a === 'import') return 'warn'
  return 'info'
}

export default function InvoiceWorkspacePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuth()
  const canUpdate = canUpdateInvoice(user)
  const canDelete = canDeleteInvoice(user)
  const canApprove = canApproveInvoice(user)
  const canReject = canRejectInvoice(user)
  const canGenerate = canGeneratePo(user)
  const { guardWrite } = useFyLock()
  const { unlocked: masterOn } = useMasterAccess()

  const [invoice, setInvoice] = useState<WorkspaceInvoice | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [services, setServices] = useState<InvoiceServiceDraft[]>([emptyInvoiceServiceDraft()])
  const [matrix, setMatrix] = useState<ServiceMatrixRow[]>([])
  const [allInvoices, setAllInvoices] = useState<UtilizationInvoice[]>([])
  const [contracts, setContracts] = useState<ContractFull[]>([])
  const [vendors, setVendors] = useState<Array<{ id: string; name: string }>>([])
  const [poVersions, setPoVersions] = useState<PoVersionRow[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [duplicateCheck, setDuplicateCheck] = useState(true)
  const [maxInvoiceAmount, setMaxInvoiceAmount] = useState<number | undefined>()
  const [futureDateAllowed, setFutureDateAllowed] = useState(false)
  const [poTemplate, setPoTemplate] = useState('')
  const [costCenterText, setCostCenterText] = useState('')
  const [tab, setTab] = useState('details')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [viewPo, setViewPo] = useState<PoVersionRow | null>(null)
  const [notFound, setNotFound] = useState(false)

  const loadAll = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const invRes = await apiGet<{ invoice: WorkspaceInvoice }>(`/api/invoices/${id}`)
      const inv = invRes.invoice
      const initialServices = invoiceServiceDrafts(inv)
      const primary = initialServices[0] ?? emptyInvoiceServiceDraft()
      const total = serviceDraftTotal(initialServices)
      setInvoice(inv)
      setServices(initialServices)
      setForm({
        serial_no: inv.serial_no ?? '',
        processing_date: (inv.processing_date ?? '').slice(0, 10),
        invoice_no: inv.invoice_no ?? '',
        invoice_date: (inv.invoice_date ?? '').slice(0, 10),
        contract_id: inv.contract_id ?? '',
        t1: primary.t1,
        t2: primary.t2,
        t3: primary.t3,
        product_id: primary.product_id,
        product: primary.product,
        location: primary.location,
        tanker_name: primary.tanker_name,
        trips: primary.trips,
        item_no: inv.item_no ?? '',
        cost_element: primary.cost_element,
        service_from: primary.service_from,
        service_to: primary.service_to,
        amount: total > 0 ? String(total) : '',
        remarks: inv.remarks ?? '',
        vendor_id: '',
      })
      const [po, auditRes, matrixRes, invList, contractRes, settingsRes, vendorRes] = await Promise.all([
        apiGet<{ poVersions: PoVersionRow[] }>(`/api/invoices/${id}/po`),
        apiGet<{ auditLog: AuditEntry[] }>('/api/audit-log'),
        apiGet<{ serviceMatrix: ServiceMatrixRow[] }>('/api/service-matrix'),
        apiGet<{ invoices: UtilizationInvoice[] }>(invoiceListPath()),
        apiGet<{ contracts: ContractFull[] }>('/api/contracts'),
        apiGet<{ settings: Array<{ key: string; value: string }> }>('/api/settings'),
        apiGet<{ vendors: Array<{ id: string; name: string }> }>('/api/vendors'),
      ])
      setPoVersions(po.poVersions)
      setAudit(auditRes.auditLog)
      setMatrix(matrixRes.serviceMatrix)
      setAllInvoices(invList.invoices)
      setContracts(contractRes.contracts)
      setVendors(vendorRes.vendors)
      const contractVendorId = contractRes.contracts.find((c) => c.id === inv.contract_id)?.vendor_id ?? ''
      setForm((f) => ({ ...f, vendor_id: f.vendor_id || contractVendorId }))
      for (const { key, value } of settingsRes.settings) {
        if (key === 'duplicate_check') setDuplicateCheck(value === 'true')
        if (key === 'maximum_invoice_amount') setMaxInvoiceAmount(Number(value) || undefined)
        if (key === 'future_date_allowed') setFutureDateAllowed(value === 'true')
        if (key === 'po_template') setPoTemplate(value)
        if (key === 'cost_center') setCostCenterText(value)
      }
      setNotFound(false)
    } catch (e) {
      setNotFound(true)
      toast.error('Failed to load invoice', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [id, toast])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  const [, liveVersion] = useLiveDomain(['invoices', 'paymentOrders'])
  useEffect(() => {
    if (liveVersion === 0) return
    void loadAll()
  }, [liveVersion, loadAll])

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const selectedContract = useMemo(
    () => contracts.find((c) => c.id === form.contract_id) ?? null,
    [contracts, form.contract_id],
  )
  const utilization = useMemo(
    () =>
      selectedContract
        ? contractUtilization(allInvoices, toContractLite(selectedContract), selectedContract.id, invoice?.id)
        : null,
    [allInvoices, selectedContract, invoice?.id],
  )
  const draftAmount = serviceDraftTotal(services)
  const issues = useMemo(
    () =>
      validateInvoice(form, {
        matrix,
        contracts: contracts.map(toContractLite),
        allInvoices,
        excludeInvoiceId: invoice?.id,
        duplicateCheck,
        maxInvoiceAmount,
        futureDateAllowed,
        relaxContractWindow: masterOn,
        services,
      }),
    [form, matrix, contracts, allInvoices, invoice?.id, duplicateCheck, maxInvoiceAmount, futureDateAllowed, masterOn, services],
  )
  const issueMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const i of issues) if (!map[i.field]) map[i.field] = i.message
    return map
  }, [issues])

  const history = useMemo(
    () => audit.filter((a) => a.entity_id === id),
    [audit, id],
  )

  const clearForm = () => {
    if (!invoice) return
    const rows = invoiceServiceDrafts(invoice)
    const primary = rows[0] ?? emptyInvoiceServiceDraft()
    const total = serviceDraftTotal(rows)
    setServices(rows)
    setForm({
      serial_no: invoice.serial_no ?? '',
      processing_date: (invoice.processing_date ?? '').slice(0, 10),
      invoice_no: invoice.invoice_no ?? '',
      invoice_date: (invoice.invoice_date ?? '').slice(0, 10),
      contract_id: invoice.contract_id ?? '',
      t1: primary.t1,
      t2: primary.t2,
      t3: primary.t3,
      product_id: primary.product_id,
      product: primary.product,
      location: primary.location,
      tanker_name: primary.tanker_name,
      trips: primary.trips,
      item_no: invoice.item_no ?? '',
      cost_element: primary.cost_element,
      service_from: primary.service_from,
      service_to: primary.service_to,
      amount: total > 0 ? String(total) : '',
      remarks: invoice.remarks ?? '',
      vendor_id: contracts.find((c) => c.id === invoice.contract_id)?.vendor_id ?? '',
    })
    toast.info('Form reset to saved values')
  }

  const save = async () => {
    if (!invoice) return
    if (issues.length > 0) {
      toast.error(`Resolve ${issues.length} validation issue${issues.length > 1 ? 's' : ''} first`)
      return
    }
    if (!masterOn && !(await guardWrite(invoiceBudgetDate(invoice), invoiceBudgetDate(form)))) return
    setSaving(true)
    try {
      const vendorChanged =
        masterOn && Boolean(form.vendor_id) && form.vendor_id !== (selectedContract?.vendor_id ?? '')
      await apiPut(`/api/invoices/${invoice.id}`, {
        serial_no: form.serial_no || null,
        processing_date: form.processing_date || null,
        invoice_no: form.invoice_no.trim(),
        invoice_date: form.invoice_date || null,
        contract_id: form.contract_id || null,
        t1: form.t1 || null,
        t2: form.t2 || null,
        t3: form.t3 || null,
        product_id: form.product_id || null,
        product: form.product || null,
        location: form.location || null,
        tanker_name: form.tanker_name || null,
        trips: form.trips ? Number(form.trips) : null,
        item_no: form.item_no || null,
        cost_element: form.cost_element || null,
        service_from: form.service_from || null,
        service_to: form.service_to || null,
        amount: draftAmount,
        services: services.map(serviceDraftPayload),
        remarks: form.remarks || null,
        row_version: invoice.row_version ?? 1,
        ...(masterOn ? { masterAccess: true } : {}),
        ...(vendorChanged ? { vendor_id: form.vendor_id } : {}),
      })
      toast.success('Invoice saved')
      emitAppEvent('info', 'Invoice updated', `${form.invoice_no} was saved`, `/invoices/${invoice.id}`)
      emitCrossModule('invoice', 'update', invoice.id)
      if (vendorChanged) emitCrossModule('contract', 'update', form.contract_id)
      loadAll()
    } catch (e) {
      toast.error('Save failed', (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const approve = async () => {
    if (!invoice) return
    if (!(await guardWrite(invoiceBudgetDate(invoice)))) return
    try {
      const res = await apiPost<{ po?: { id: string } | null; requiresSecondApproval?: boolean }>(`/api/invoices/${invoice.id}/approve`, {})
      if (res.requiresSecondApproval) {
        toast.info('First approval recorded', 'A different approver must give the second approval')
        loadAll()
        return
      }
      toast.success('Invoice approved', res.po ? 'Payment order generated automatically' : undefined)
      emitAppEvent(
        'ok',
        'Invoice approved',
        `${invoice.invoice_no ?? 'Invoice'} approved${res.po ? ' — PO generated' : ''}`,
        res.po ? '/payment-orders' : `/invoices/${invoice.id}`,
      )
      emitCrossModule('invoice', 'update', invoice.id)
      loadAll()
    } catch (e) {
      toast.error('Approval failed', (e as Error).message)
    }
  }

  const submitReject = async () => {
    if (!invoice) return
    if (!rejectReason.trim()) {
      toast.error('A rejection reason is required')
      return
    }
    if (!(await guardWrite(invoiceBudgetDate(invoice)))) return
    try {
      await apiPost(`/api/invoices/${invoice.id}/reject`, { reason: rejectReason.trim() })
      toast.success('Invoice rejected')
      emitAppEvent('err', 'Invoice rejected', `${invoice.invoice_no ?? 'Invoice'} — ${rejectReason.trim()}`, `/invoices/${invoice.id}`)
      emitCrossModule('invoice', 'update', invoice.id)
      setRejecting(false)
      setRejectReason('')
      loadAll()
    } catch (e) {
      toast.error('Reject failed', (e as Error).message)
    }
  }

  const generatePo = async () => {
    if (!invoice || !canGenerate) return
    if (!isUnpaidPriorYearInvoice(invoice) && !(await guardWrite(invoiceBudgetDate(invoice)))) return
    try {
      await apiPost(`/api/invoices/${invoice.id}/po`, {})
      toast.success('Payment order generated')
      emitAppEvent('ok', 'Payment order generated', `PO created for ${invoice.invoice_no ?? 'invoice'}`, '/payment-orders')
      emitCrossModule('invoice', 'update', invoice.id)
      loadAll()
    } catch (e) {
      toast.error('PO generation failed', (e as Error).message)
    }
  }

  const doDelete = async () => {
    if (!invoice) return
    if (!(await guardWrite(invoiceBudgetDate(invoice)))) return
    try {
      await apiDelete(`/api/invoices/${invoice.id}`)
      toast.success('Invoice deleted')
      emitAppEvent('warn', 'Invoice deleted', `${invoice.invoice_no ?? 'Invoice'} was removed`)
      emitCrossModule('invoice', 'delete', invoice.id)
      navigate('/invoices')
    } catch (e) {
      toast.error('Delete failed', (e as Error).message)
      setDeleting(false)
    }
  }

  if (loading && !invoice) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-[var(--text-muted)]">
        Loading invoice workspace…
      </div>
    )
  }

  if (notFound || !invoice) {
    return (
      <GlassCard>
        <EmptyState
          title="Invoice not found"
          description="It may have been deleted or the link is stale."
          icon={<Receipt size={28} />}
          action={
            <Button variant="primary" onClick={() => navigate('/invoices')}>
              <ArrowLeft size={15} /> Back to invoices
            </Button>
          }
        />
      </GlassCard>
    )
  }

  const status = invoice.status
  const changeServices = (rows: InvoiceServiceDraft[]) => {
    setServices(rows)
    const first = rows[0] ?? emptyInvoiceServiceDraft()
    const total = serviceDraftTotal(rows)
    setForm((f) => ({
      ...f,
      t1: first.t1,
      t2: first.t2,
      t3: first.t3,
      product_id: first.product_id,
      product: first.product,
      location: first.location,
      tanker_name: first.tanker_name,
      trips: first.trips,
      cost_element: first.cost_element,
      service_from: first.service_from,
      service_to: first.service_to,
      amount: total > 0 ? String(total) : '',
    }))
  }

  return (
    <div className="space-y-5">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button className="btn btn-ghost" onClick={() => navigate(-1)} title="Back">
            <ArrowLeft size={16} />
          </button>
          <div className="min-w-0">
            <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Invoice Workspace
            </div>
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-lg font-extrabold tracking-tight gradient-text">
                {invoice.serial_no ? `${invoice.serial_no} · ` : ''}
                {invoice.invoice_no ?? '—'}
              </h1>
              <StatusBadge tone={statusTone(status)}>{status}</StatusBadge>
              {isClosedFiscalYear(invoiceBudgetFy(invoice) ?? '') && (
                <span className="badge badge-warn">
                  <Lock size={12} /> Closed FY
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-ghost" onClick={clearForm} title="Reset form to saved values">
            <RotateCcw size={15} /> Clear
          </button>
          <button className="btn btn-ghost" onClick={loadAll} title="Reload from server">
            <RefreshCw size={15} /> Refresh
          </button>
          {canDelete && status !== 'Approved' && status !== 'Paid' && poVersions.length === 0 && (
            <button className="btn btn-danger" onClick={() => setDeleting(true)}>
              <Trash2 size={15} /> Delete
            </button>
          )}
          {canDelete && (status === 'Paid' || (status !== 'Approved' && poVersions.length > 0)) && (
            <span className="badge badge-neutral" title="Invoices with payment orders cannot be deleted">
              <Landmark size={12} /> Locked (PO exists)
            </span>
          )}
          {status === 'Pending' && (
            <>
              {canApprove && (
                <button className="btn btn-success" onClick={approve}>
                  <CheckCircle2 size={15} /> Approve
                </button>
              )}
              {canReject && (
                <button
                  className="btn btn-warn"
                  onClick={() => {
                    setRejecting(true)
                    setRejectReason('')
                  }}
                >
                  <XCircle size={15} /> Reject
                </button>
              )}
            </>
          )}
          {status === 'Approved' && canGenerate && (
            <button className="btn btn-primary" onClick={generatePo}>
              <FileOutput size={15} /> Generate PO
            </button>
          )}
          {status === 'Paid' && (
            <Link to="/payment-orders" className="btn btn-success">
              <Landmark size={15} /> Payment released
            </Link>
          )}
          {canUpdate && (
            <button className="btn btn-primary" onClick={save} disabled={saving || issues.length > 0} title={issues.length > 0 ? `${issues.length} validation issue(s)` : 'Save changes'}>
              <Save size={15} /> {saving ? 'Saving…' : 'Save'}
            </button>
          )}
        </div>
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'details', label: 'Details' },
          { id: 'history', label: `History${history.length ? ` (${history.length})` : ''}` },
          { id: 'po', label: `PO Versions${poVersions.length ? ` (${poVersions.length})` : ''}` },
        ]}
      />

      {tab === 'details' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <GlassCard className="p-5">
              <div className="section-title">Invoice Information</div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Invoice No" required error={issueMap.invoice_no}>
                  <input className={`input ${issueMap.invoice_no ? 'invalid' : ''}`} value={form.invoice_no} onChange={set('invoice_no')} />
                </Field>
                <LockedAutoField
                  label="Serial No"
                  value={form.serial_no}
                  onCommit={(next) => setForm((f) => ({ ...f, serial_no: next }))}
                />
                <Field label="Invoice Date" error={issueMap.invoice_date}>
                  <DateField
                    value={form.invoice_date}
                    invalid={Boolean(issueMap.invoice_date)}
                    onChange={(invoice_date) => setForm((f) => ({ ...f, invoice_date }))}
                  />
                </Field>
                <LockedAutoField
                  label="Processing Date"
                  value={form.processing_date ?? ''}
                  type="date"
                  onCommit={(next) => setForm((f) => ({ ...f, processing_date: next }))}
                />
                <Field label="Contract">
                  <SelectMenu
                    value={form.contract_id}
                    placeholder="Choose contract"
                    options={contracts.filter((c) => masterOn || isSelectableContract(c)).map((c) => ({
                      value: c.id,
                      label: `${c.contract_no}${contractStatusLabel(c) ? ` (${contractStatusLabel(c)})` : ''}`,
                    }))}
                    onChange={(contract_id) => {
                      const next = contracts.find((c) => c.id === contract_id)
                      setServices([emptyInvoiceServiceDraft()])
                      setForm((f) => ({
                        ...f,
                        contract_id,
                        t1: '',
                        t2: '',
                        t3: '',
                        product_id: '',
                        product: '',
                        location: '',
                        tanker_name: '',
                        trips: '',
                        cost_element: '',
                        service_from: '',
                        service_to: '',
                        amount: '',
                        vendor_id: next?.vendor_id ?? '',
                      }))
                    }}
                  />
                </Field>
                <InvoiceVendorField
                  vendorId={form.vendor_id ?? ''}
                  vendors={vendors}
                  displayName={vendorNameOf(selectedContract, '')}
                  masterOn={masterOn}
                  onChange={(vendor_id) => setForm((f) => ({ ...f, vendor_id }))}
                />
                <Field label="Item No">
                  <input className="input" value={form.item_no} onChange={set('item_no')} />
                </Field>
              </div>
            </GlassCard>

            <GlassCard className="p-5">
              <div className="section-title">Service Details</div>
              <InvoiceServiceLines
                services={services}
                matrix={matrixForContract(matrix, selectedContract)}
                contractId={form.contract_id}
                onChange={changeServices}
                issues={issueMap}
              />
              {issueMap.amount && (
                <div className="mt-3 rounded-lg border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] px-3 py-2 text-xs font-medium text-[var(--danger)]">
                  {issueMap.amount}
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-5">
              <div className="section-title">Financial Information</div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Invoice total (Rs)" hint="Calculated from service lines">
                  <input className="input" value={formatMoney(draftAmount, 2)} readOnly />
                </Field>
                <Field label="Remarks">
                  <input className="input" value={form.remarks} onChange={set('remarks')} placeholder="Optional notes for approvals and finance" />
                </Field>
              </div>
            </GlassCard>

            <GlassCard className="p-5">
              <div className="section-title">ERP Status</div>
              <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5">
                  <span className="text-xs text-[var(--text-muted)]">Validation</span>
                  <span className={`badge ${issues.length ? 'badge-err' : 'badge-ok'}`}>
                    {issues.length ? `${issues.length} issue(s)` : 'Valid'}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5">
                  <span className="text-xs text-[var(--text-muted)]">Invoice Status</span>
                  <StatusBadge tone={statusTone(status)}>{status}</StatusBadge>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5">
                  <span className="text-xs text-[var(--text-muted)]">Approval</span>
                  <span className="text-xs font-semibold">{invoice.approved_by ?? 'Not approved'}</span>
                </div>
              </div>
              {invoice.remarks && (
                <div className="rounded-lg border border-[color-mix(in_srgb,var(--warn)_30%,transparent)] bg-[color-mix(in_srgb,#f59e0b_10%,transparent)] p-3 text-xs text-[var(--warn)]">
                  <b>Remarks:</b> {invoice.remarks}
                </div>
              )}
            </GlassCard>
          </div>

          <div className="space-y-4">
            <ContractSummaryPanel
              contract={selectedContract ? toContractLite(selectedContract) : null}
              utilization={utilization}
              draftAmount={draftAmount}
            />
            <ValidationSummary issues={issues} />
            <AmountWords amount={form.amount} />
          </div>
        </div>
      )}

      {tab === 'history' && (
        <GlassCard className="p-5">
          <div className="section-title">Invoice Timeline</div>
          {history.length === 0 ? (
            <EmptyState
              title="No history yet"
              description="Actions will appear here as you work on this invoice."
            />
          ) : (
            <div className="timeline">
              {history.map((e) => (
                <div key={e.id} className={`timeline-item ${actionTone(e.action)}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className={`badge badge-${actionTone(e.action) === 'ok' ? 'ok' : actionTone(e.action) === 'err' ? 'err' : actionTone(e.action) === 'warn' ? 'warn' : 'info'}`}>
                        {e.action}
                      </span>
                      <span className="text-xs text-[var(--text-dim)]">{e.summary}</span>
                    </div>
                    <span className="shrink-0 text-[0.65rem] text-[var(--text-muted)]" title={formatDateTime(e.timestamp)}>
                      {timeAgo(e.timestamp)}
                    </span>
                  </div>
                  <div className="mt-1 text-[0.65rem] text-[var(--text-muted)]">
                    by {e.user_email ?? 'system'} · {formatDateTime(e.timestamp)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {tab === 'po' && (
        <GlassCard className="overflow-hidden">
          {poVersions.length === 0 ? (
            <EmptyState
              title="No payment orders yet"
              description={
                status === 'Approved'
                  ? canGenerate
                    ? 'Generate a payment order from the action bar above.'
                    : 'A payment order can be generated by a user with PO permission.'
                  : status === 'Paid'
                    ? 'Payment has been released. This invoice is closed.'
                    : 'Payment orders become available once the invoice is approved.'
              }
              icon={<FileOutput size={28} />}
            />
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>PO Serial</th>
                    <th>Generated By</th>
                    <th>Generated At</th>
                    <th>Status</th>
                    <th className="text-right">PO / Released</th>
                    <th className="text-right action-cell">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {poVersions.map((p) => (
                    <tr key={p.id}>
                      <td className="font-semibold">{p.serial_no}</td>
                      <td className="text-xs">{p.generated_by ?? '—'}</td>
                      <td className="text-xs">{formatDateTime(p.generated_at)}</td>
                      <td>
                        <StatusBadge tone={poStatusTone(p.status)}>{poStatusLabel(p.status)}</StatusBadge>
                      </td>
                      <td className="text-right text-xs tabular-nums">
                        Rs {formatMoney(poGeneratedAmount(p, invoice), 2)}
                        {poReleasedAmount(p) > 0 ? ` → ${formatMoney(poReleasedAmount(p), 2)}` : ''}
                      </td>
                      <td className="action-cell">
                        <div className="flex justify-end">
                          <button className="btn btn-ghost btn-sm" title="View PO" onClick={() => setViewPo(p)}>
                            <FolderOpen size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      )}

      <Modal
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={`Reject invoice ${invoice.invoice_no ?? ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={submitReject}>
              <XCircle size={15} /> Reject invoice
            </Button>
          </>
        }
      >
        <Field label="Reason" required>
          <textarea
            className="input min-h-24"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain why this invoice is being rejected…"
          />
        </Field>
      </Modal>

      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete invoice ${invoice.invoice_no ?? ''}?`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={doDelete}>
              <Trash2 size={15} /> Delete permanently
            </Button>
          </>
        }
      >
        <div className="text-sm text-[var(--text-dim)]">
          This removes the invoice and cannot be undone. Deletion is blocked once payment orders exist.
        </div>
      </Modal>

      <Modal
        open={!!viewPo}
        onClose={() => setViewPo(null)}
        title={`Payment order ${viewPo?.serial_no ?? ''}`}
      >
        {viewPo && (
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">PO Serial</span>
              <b>{viewPo.serial_no}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Generated By</span>
              <b>{viewPo.generated_by ?? '—'}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Generated At</span>
              <b>{formatDateTime(viewPo.generated_at)}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Status</span>
              <StatusBadge tone={poStatusTone(viewPo.status)}>{poStatusLabel(viewPo.status)}</StatusBadge>
            </div>
            <div className="flex justify-between border-t border-[var(--border)] pt-3">
              <span className="text-[var(--text-muted)]">Invoice approved</span>
              <b>Rs {formatMoney(invoiceApprovedAmount(invoice), 2)}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">PO generated</span>
              <b>Rs {formatMoney(poGeneratedAmount(viewPo, invoice), 2)}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Payment released</span>
              <b>Rs {formatMoney(poReleasedAmount(viewPo), 2)}</b>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs italic text-[var(--text-dim)]">
              {formatAmountWords(poReleasedAmount(viewPo) || poGeneratedAmount(viewPo, invoice))}
            </div>
            <div className="text-right">
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    const relAmt = poReleasedAmount(viewPo)
                    const poAmt = poGeneratedAmount(viewPo, invoice)
                    openPaymentOrderPrint(
                      {
                        serial_no: viewPo.serial_no,
                        generated_at: viewPo.generated_at,
                        released_via: viewPo.released_via,
                        release_reference: viewPo.release_reference,
                        invoices: invoice,
                      },
                      {
                        vendor: vendorNameOf(selectedContract ?? invoice, ''),
                        amount: relAmt > 0 ? relAmt : poAmt,
                        logoUrl: `${window.location.origin}/brand/prl-logo.png`,
                        costCenter: costCenterText ? (Number.isNaN(Number(costCenterText)) ? costCenterText : formatMoney(Number(costCenterText))) : '',
                      },
                      poTemplate,
                    )
                  }}
                >
                  <Printer size={15} /> Print
                </Button>
                <Link to="/payment-orders" className="btn btn-ghost">
                  Open Payment Orders
                </Link>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
