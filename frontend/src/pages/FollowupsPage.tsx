import { useCallback, useEffect, useMemo, useState, Fragment } from 'react'
import { FileText, Mail, Send, Truck, Layers } from 'lucide-react'
import { apiGet, apiPost } from '../lib/api'
import { Field, Select } from '../components/ui/Field'
import { templatesFor, templateById, type EmailTemplate } from '../lib/emailTemplates'
import { dispatchDrafts, draftFits, type BulkMode } from '../lib/mailer'
import { buildFollowupPlan } from '../lib/mailCompose'
import { loadEmailTemplates } from '../lib/emailTemplateStore'
import EmailTemplateManager from '../components/mail/EmailTemplateManager'
import { calendarDateAtNoon, civilDayDiff, todayCalendarYmd } from '../lib/calendarDate'
import { formatMoney, formatDate } from '../lib/format'
import { useToast } from '../components/ui/Toast'
import PageHeader from '../components/PageHeader'
import GlassCard from '../components/ui/GlassCard'
import Button from '../components/ui/Button'
import EmptyState from '../components/ui/EmptyState'
import Modal from '../components/ui/Modal'
import DataToolbar from '../components/ui/DataToolbar'
import ColumnsButton from '../components/ui/ColumnsButton'
import AdvancedFilter from '../components/ui/AdvancedFilter'
import GroupByPicker from '../components/ui/GroupByPicker'
import SummaryCards from '../components/ui/SummaryCards'
import { sortRows, dateSortValue, type SortDirection } from '../lib/export'
import { downloadTableWorkbook } from '../lib/analysisWorkbook'
import { useColumnVisibility, prioritiesFrom, type ColumnPriority } from '../lib/columns'
import { applyFilters, type FilterColumnDef, type FilterLogic, type FilterState } from '../lib/filters'
import { groupRows } from '../lib/grouping'
import { emitCrossModule } from '../lib/store'
import { useFyLock } from '../lib/FyLockProvider'
import SortableTh from '../components/ui/SortableTh'

interface PendingFollowup {
  invoiceId: string
  invoiceNo: string
  invoiceDate: string | null
  amount: number
  contractNo: string
  vendorId: string
  vendorName: string
  email: string
}

const FOLLOWUP_COLUMN_DEFS: Array<{ key: string; label: string; priority: ColumnPriority }> = [
  { key: 'invoice', label: 'Invoice', priority: 1 },
  { key: 'date', label: 'Date', priority: 2 },
  { key: 'days_pending', label: 'Days Pending', priority: 4 },
  { key: 'vendor', label: 'Vendor', priority: 1 },
  { key: 'contract', label: 'Contract', priority: 3 },
  { key: 'email', label: 'Email', priority: 3 },
  { key: 'amount', label: 'Amount', priority: 1 },
]

const FOLLOWUP_DEFAULT_COLUMNS = ['invoice', 'date', 'vendor', 'amount']

const FOLLOWUP_FILTER_COLUMNS: FilterColumnDef[] = [
  { key: 'invoiceNo', label: 'Invoice', type: 'text' },
  { key: 'vendorName', label: 'Vendor', type: 'text' },
  { key: 'contractNo', label: 'Contract', type: 'text' },
  { key: 'email', label: 'Email', type: 'text' },
  { key: 'invoiceDate', label: 'Date', type: 'date' },
  { key: 'amount', label: 'Amount', type: 'number' },
]

function daysPending(dateStr: string | null): number | null {
  if (!dateStr) return null
  const diff = civilDayDiff(dateStr, todayCalendarYmd())
  return diff === null ? null : Math.max(0, diff)
}

export default function FollowupsPage() {
  const [pending, setPending] = useState<PendingFollowup[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ sent: string[]; failed: Array<{ invoiceId: string; reason: string }> } | null>(null)
  const [delivery, setDelivery] = useState<'outlook' | 'service'>('outlook')
  const [templateId, setTemplateId] = useState('followup-standard')
  const [customTemplates, setCustomTemplates] = useState<EmailTemplate[]>([])
  const [templateManagerOpen, setTemplateManagerOpen] = useState(false)
  const [department, setDepartment] = useState('Finance')
  const [bulkMode, setBulkMode] = useState<BulkMode>('combined')
  const [subjectDraft, setSubjectDraft] = useState('')
  const [bodyDraft, setBodyDraft] = useState('')
  const [cc, setCc] = useState('')
  const [bcc, setBcc] = useState('')
  const [serviceConfigured, setServiceConfigured] = useState(false)
  const [progress, setProgress] = useState('')
  const [sortBy, setSortBy] = useState('invoiceDate')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')
  const onSort = (key: string, dir: SortDirection) => {
    setSortBy(key)
    setSortDir(dir)
  }
  const [filters, setFilters] = useState<FilterState[]>([])
  const [filterLogic, setFilterLogic] = useState<FilterLogic>('and')
  const [groupKey, setGroupKey] = useState<string | null>(null)
  const col = useColumnVisibility(
    'prl-eoms-cols-followups-v2',
    FOLLOWUP_COLUMN_DEFS.map((c) => c.key),
    FOLLOWUP_DEFAULT_COLUMNS,
    prioritiesFrom(FOLLOWUP_COLUMN_DEFS),
  )
  const toast = useToast()
  const { guardWrite } = useFyLock()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await apiGet<{ pending: PendingFollowup[] }>('/api/followups/pending')
      setPending(d.pending)
    } catch (e) {
      toast.error('Failed to load follow-ups', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    apiGet<{ serviceConfigured: boolean }>('/api/followups/status')
      .then((s) => setServiceConfigured(Boolean(s.serviceConfigured)))
      .catch(() => setServiceConfigured(false))
  }, [])

  useEffect(() => {
    loadEmailTemplates()
      .then(setCustomTemplates)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (templateById(templateId, customTemplates)) return
    setTemplateId('followup-standard')
  }, [customTemplates, templateId])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const searched = q
      ? pending.filter((p) =>
          `${p.invoiceNo} ${p.vendorName} ${p.contractNo} ${p.email}`.toLowerCase().includes(q),
        )
      : pending
    return applyFilters(searched, filters, FOLLOWUP_FILTER_COLUMNS, (p, key) =>
      (p as unknown as Record<string, string | number | null>)[key] ?? null,
    filterLogic)
  }, [pending, search, filters, filterLogic])

  const sorted = useMemo(
    () =>
      sortRows(
        filtered,
        sortBy || null,
        sortDir,
        (row, key) =>
          key === 'invoiceDate'
            ? dateSortValue(row.invoiceDate)
            : key === 'amount'
              ? Number(row.amount ?? 0)
              : key === 'vendorName'
                ? String(row.vendorName ?? '')
              : key === 'contractNo'
                ? String(row.contractNo ?? '')
                  : key === 'days_pending'
                    ? Number(daysPending(row.invoiceDate) ?? 0)
                    : key === 'email'
                      ? String(row.email ?? '')
                      : String(row.invoiceNo ?? ''),
      ),
    [filtered, sortBy, sortDir],
  )

  const GROUP_BY_FOLLOWUP = [
    { key: 'vendorName', label: 'Vendor' },
    { key: 'contractNo', label: 'Contract' },
    { key: 'month', label: 'Month' },
  ]

  const followupGroupValue = (p: PendingFollowup, key: string): string | number | null => {
    if (key === 'month') return p.invoiceDate ? p.invoiceDate.slice(0, 7) : null
    return (p as unknown as Record<string, string | number | null>)[key] ?? null
  }

  const grouped = useMemo(
    () => groupRows(sorted, groupKey, followupGroupValue, (p) => Number(p.amount ?? 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sorted, groupKey],
  )

  const visibleColCount = FOLLOWUP_COLUMN_DEFS.filter((c) => col.show(c.key)).length + 1

  const exportExcel = async () => {
    const groupMap: Record<string, string> = {
      vendorName: 'Vendor',
      contractNo: 'Contract',
      month: 'Month',
    }
    try {
      await downloadTableWorkbook({
        filename: `followups-${todayCalendarYmd()}.xlsx`,
        title: 'Follow-up register',
        subtitle: 'Pending vendor follow-ups with group subtotals and grand total',
        groupBy: groupKey ? groupMap[groupKey] ?? null : null,
        filters: [
          { label: 'Rows', value: String(sorted.length) },
          { label: 'Grouping', value: groupKey ? groupMap[groupKey] ?? groupKey : 'None' },
        ],
        columns: [
          { key: 'Invoice no', header: 'Invoice no', width: 16 },
          { key: 'Invoice date', header: 'Invoice date', kind: 'date', width: 14 },
          { key: 'Month', header: 'Month', width: 12 },
          { key: 'Days pending', header: 'Days pending', kind: 'int', width: 14 },
          { key: 'Vendor', header: 'Vendor', width: 28 },
          { key: 'Contract', header: 'Contract', width: 16 },
          { key: 'Email', header: 'Email', width: 28 },
          { key: 'Amount (Rs)', header: 'Amount (Rs)', kind: 'money', width: 16 },
        ],
        rows: sorted.map((p) => ({
          'Invoice no': p.invoiceNo,
          'Invoice date': p.invoiceDate ?? '',
          Month: p.invoiceDate ? p.invoiceDate.slice(0, 7) : '',
          'Days pending': daysPending(p.invoiceDate) ?? 0,
          Vendor: p.vendorName,
          Contract: p.contractNo,
          Email: p.email,
          'Amount (Rs)': Number(p.amount ?? 0),
        })),
      })
    } catch (e) {
      toast.error('Export failed', (e as Error).message)
    }
  }

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = () => {
    setSelected((prev) => {
      const ids = filtered.map((p) => p.invoiceId)
      const allSelected = ids.every((id) => prev.has(id))
      const next = new Set(prev)
      if (allSelected) ids.forEach((id) => next.delete(id))
      else ids.forEach((id) => next.add(id))
      return next
    })
  }

  const allSelected = filtered.length > 0 && filtered.every((p) => selected.has(p.invoiceId))

  const totalSelected = useMemo(() => {
    const byId = new Map(pending.map((p) => [p.invoiceId, p]))
    let sum = 0
    selected.forEach((id) => {
      sum += byId.get(id)?.amount ?? 0
    })
    return sum
  }, [pending, selected])

  const totalPending = useMemo(() => filtered.reduce((s, p) => s + Number(p.amount ?? 0), 0), [filtered])
  const vendorCount = useMemo(() => new Set(filtered.map((p) => p.vendorId)).size, [filtered])

  const selectedRows = useMemo(
    () => pending.filter((p) => selected.has(p.invoiceId)),
    [pending, selected],
  )

  const recipientList = (value: string): string[] =>
    value.split(/[,;\n]/).map((item) => item.trim()).filter(Boolean)

  const templatePlan = useMemo(
    () => buildFollowupPlan(selectedRows, templateId, department, bulkMode, { templates: customTemplates }),
    [selectedRows, templateId, department, bulkMode, customTemplates],
  )

  useEffect(() => {
    if (!confirmOpen) return
    const draft = templatePlan.drafts[0]
    setSubjectDraft(draft?.subject ?? '')
    setBodyDraft(draft?.body ?? '')
  }, [confirmOpen, templateId, department, customTemplates, templatePlan])

  const composeOptions = useMemo(
    () => ({
      templates: customTemplates,
      override: { subject: subjectDraft, body: bodyDraft },
      cc: recipientList(cc),
      bcc: recipientList(bcc),
    }),
    [customTemplates, subjectDraft, bodyDraft, cc, bcc],
  )

  const followupPlan = useMemo(
    () => buildFollowupPlan(selectedRows, templateId, department, bulkMode, composeOptions),
    [selectedRows, templateId, department, bulkMode, composeOptions],
  )

  const previewDraft = followupPlan.drafts[0]
  const oversized = followupPlan.drafts.some((d) => !draftFits(d))

  const send = async () => {
    const rows = selectedRows
    if (rows.length === 0) return
    if (!(await guardWrite(...rows.map((p) => p.invoiceDate)))) return
    setSending(true)
    setProgress('')
    try {
      if (delivery === 'outlook') {
        setProgress(`Opening ${followupPlan.drafts.length} Outlook draft${followupPlan.drafts.length === 1 ? '' : 's'}…`)
        const n = await dispatchDrafts(followupPlan.drafts)
        setResult({ sent: rows.map((r) => r.invoiceId), failed: [] })
        toast.success('Outlook opened', `${n} draft${n === 1 ? '' : 's'} ready to send`)
        emitCrossModule('followup', 'bulk')
        return
      }
      const composed: Record<string, { subject: string; body: string }> = {}
      for (const row of rows) {
        const plan = buildFollowupPlan([row], templateId, department, 'individual', composeOptions)
        const draft = plan.drafts[0]
        if (draft) composed[row.invoiceId] = { subject: draft.subject, body: draft.body }
      }
      const d = await apiPost<{ sent: string[]; failed: Array<{ invoiceId: string; reason: string }> }>(
        '/api/followups/send',
        { invoiceIds: Array.from(selected), composed },
      )
      setResult(d)
      if (d.failed.length) toast.warning('Some emails failed', `${d.failed.length} failed`)
      else toast.success('Follow-up emails sent', `${d.sent.length} sent`)
      emitCrossModule('followup', 'bulk')
    } catch (e) {
      toast.error('Send failed', (e as Error).message)
    } finally {
      setSending(false)
      setProgress('')
    }
  }

  const closeConfirm = () => {
    setConfirmOpen(false)
    setResult(null)
    if (result && result.failed.length === 0) {
      setSelected(new Set())
      load()
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Surveyor Follow-ups"
        description="Send one-click pending-invoice reminders to surveyor email addresses."
        actions={
          <>
            <Button variant="ghost" onClick={() => setTemplateManagerOpen(true)}>
              <FileText size={15} /> Templates
            </Button>
            <Button
              variant="primary"
              disabled={selected.size === 0}
              onClick={() => setConfirmOpen(true)}
            >
              <Send size={15} /> Send follow-ups ({selected.size})
            </Button>
          </>
        }
      />

      <SummaryCards
        items={[
          {
            label: 'Pending Amount',
            value: `Rs ${formatMoney(totalPending)}`,
            sub: `${filtered.length} invoice${filtered.length === 1 ? '' : 's'}`,
            icon: <Mail size={16} />,
            tone: 'primary',
          },
          {
            label: 'Vendors',
            value: String(vendorCount),
            sub: 'awaiting follow-up',
            icon: <Truck size={16} />,
            tone: 'purple',
          },
          {
            label: 'Selected',
            value: String(selected.size),
            sub: `Rs ${formatMoney(totalSelected)}`,
            icon: <Send size={16} />,
            tone: 'ok',
          },
        ]}
      />

      <DataToolbar
        search={{ value: search, onChange: setSearch, placeholder: 'Search vendor, invoice, email…' }}
        filterBar={<AdvancedFilter columns={FOLLOWUP_FILTER_COLUMNS} filters={filters} onChange={setFilters} logic={filterLogic} onLogicChange={setFilterLogic} />}
        sort={{
          columns: [
            { key: 'invoiceDate', label: 'Date' },
            { key: 'invoiceNo', label: 'Invoice' },
            { key: 'vendorName', label: 'Vendor' },
            { key: 'contractNo', label: 'Contract' },
            { key: 'amount', label: 'Amount' },
          ],
          value: sortBy,
          direction: sortDir,
          onValueChange: setSortBy,
          onDirectionChange: setSortDir,
        }}
        onExport={() => { void exportExcel() }}
        exportLabel="Export Excel"
        resultsCount={sorted.length}
      >
        <div className="text-sm text-[var(--text-dim)]">
          {selected.size} selected · <b className="text-[var(--text)]">Rs {formatMoney(totalSelected)}</b>
        </div>
        <ColumnsButton
          columns={FOLLOWUP_COLUMN_DEFS}
          isVisible={col.selected}
          onToggle={col.toggle}
          onReset={col.reset}
          hiddenCount={col.hiddenCount}
          autoHiddenCount={col.autoHiddenCount}
        />
        <GroupByPicker options={GROUP_BY_FOLLOWUP} value={groupKey} onChange={setGroupKey} />
      </DataToolbar>

      <GlassCard className="overflow-hidden">
        <div className={`table-scroll${col.hasExtra ? ' has-extra' : ''}`}>
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={allSelected}
                    onChange={toggleAll}
                    style={{ accentColor: 'var(--accent)' }}
                  />
                </th>
                {col.show('invoice') && <SortableTh label="Invoice" columnKey="invoiceNo" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('date') && <SortableTh label="Date" columnKey="invoiceDate" sortKey={sortBy} direction={sortDir} onSort={onSort} preferDesc />}
                {col.show('days_pending') && <SortableTh label="Days Pending" columnKey="days_pending" sortKey={sortBy} direction={sortDir} onSort={onSort} preferDesc align="right" />}
                {col.show('vendor') && <SortableTh label="Vendor" columnKey="vendorName" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('contract') && <SortableTh label="Contract" columnKey="contractNo" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('email') && <SortableTh label="Email" columnKey="email" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('amount') && <SortableTh label="Amount" columnKey="amount" sortKey={sortBy} direction={sortDir} onSort={onSort} preferDesc align="right" />}
              </tr>
            </thead>
            <tbody>
              {(() => {
                const renderRow = (p: PendingFollowup) => (
                  <tr key={p.invoiceId} className={selected.has(p.invoiceId) ? 'bg-[rgba(96,165,250,0.05)]' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${p.invoiceNo}`}
                        checked={selected.has(p.invoiceId)}
                        onChange={() => toggle(p.invoiceId)}
                        style={{ accentColor: 'var(--accent)' }}
                      />
                    </td>
                    {col.show('invoice') && <td className="font-semibold">{p.invoiceNo}</td>}
                    {col.show('date') && <td>{formatDate(p.invoiceDate)}</td>}
                    {col.show('days_pending') && (
                      <td className="text-right text-xs">{daysPending(p.invoiceDate) ?? '—'}</td>
                    )}
                    {col.show('vendor') && <td>{p.vendorName}</td>}
                    {col.show('contract') && <td className="text-xs">{p.contractNo}</td>}
                    {col.show('email') && <td className="text-xs text-[var(--accent)]">{p.email}</td>}
                    {col.show('amount') && <td className="text-right font-semibold">{formatMoney(p.amount)}</td>}
                  </tr>
                )

                const rows = grouped
                  ? grouped.map((g) => (
                      <Fragment key={`grp-${g.key}`}>
                        <tr className="subtotal-row">
                          <td colSpan={visibleColCount}>
                            <div className="flex items-center justify-between gap-3">
                              <span className="flex items-center gap-2 font-semibold">
                                <Layers size={13} className="text-[var(--accent)]" />
                                {groupKey === 'month' && /^\d{4}-\d{2}$/.test(g.key)
                                  ? (calendarDateAtNoon(`${g.key}-01`) ?? new Date(`${g.key}-01`)).toLocaleDateString(undefined, { year: 'numeric', month: 'long' })
                                  : g.key}
                              </span>
                              <span className="text-xs text-[var(--text-muted)]">
                                {g.count} invoice{g.count === 1 ? '' : 's'} ·{' '}
                                <b className="text-[var(--text)]">Rs {formatMoney(g.sum)}</b>
                              </span>
                            </div>
                          </td>
                        </tr>
                        {g.rows.map(renderRow)}
                      </Fragment>
                    ))
                  : sorted.map(renderRow)

                return (
                  <>
                    {rows}
                    {sorted.length > 0 && (
                      <tr className="grand-total-row">
                        <td colSpan={visibleColCount}>
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-bold uppercase tracking-wider">Grand Total</span>
                            <span className="text-xs">
                              {sorted.length} invoice{sorted.length === 1 ? '' : 's'} ·{' '}
                              <b>Rs {formatMoney(totalPending)}</b>
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                )
              })()}
            </tbody>
          </table>
        </div>
        {!loading && filtered.length === 0 && (
          <EmptyState
            title={search ? 'No matching follow-ups' : 'No pending follow-ups'}
            description={
              search
                ? 'Try a different search.'
                : 'Pending invoices with surveyor emails will appear here.'
            }
            icon={<Mail size={28} />}
          />
        )}
      </GlassCard>

      <Modal
        open={confirmOpen}
        onClose={closeConfirm}
        title="Send follow-up emails"
        maxWidth="40rem"
        footer={
          result ? (
            <>
              <Button variant="ghost" onClick={closeConfirm}>Done</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={sending}>Cancel</Button>
              <Button variant="success" onClick={send} disabled={sending || selectedRows.length === 0}>
                <Send size={15} />
                {sending
                  ? (progress || 'Sending…')
                  : delivery === 'outlook'
                    ? `Open Outlook (${followupPlan.drafts.length})`
                    : `Send to ${selected.size} vendors`}
              </Button>
            </>
          )
        }
      >
        {!result ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={`chip ${delivery === 'outlook' ? 'active' : ''}`} onClick={() => setDelivery('outlook')}>
                Outlook
              </button>
              <button
                type="button"
                className={`chip ${delivery === 'service' ? 'active' : ''}`}
                onClick={() => setDelivery('service')}
                disabled={!serviceConfigured}
                title={serviceConfigured ? 'Send via configured mail service' : 'Mail service is not configured'}
              >
                Service send
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Field label="Template">
                <Select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {templatesFor('followup', customTemplates).map((t) => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Department">
                <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} />
              </Field>
              <div className="flex items-end">
                <Button variant="ghost" onClick={() => setTemplateManagerOpen(true)}>
                  <FileText size={15} /> Manage
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="CC" hint="Comma-separated. Applied to every draft.">
                <input className="input" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="finance@prl.com.pk" />
              </Field>
              <Field label="BCC" hint="Comma-separated. Combined mode already BCCs all surveyors.">
                <input className="input" value={bcc} onChange={(e) => setBcc(e.target.value)} placeholder="records@prl.com.pk" />
              </Field>
            </div>
            <Field label="Subject">
              <input className="input" value={subjectDraft} onChange={(e) => setSubjectDraft(e.target.value)} />
            </Field>
            <Field label="Message" hint="Edit before sending. Merge tokens are already filled from the selected invoices.">
              <textarea className="input min-h-[12rem] font-mono text-xs" value={bodyDraft} onChange={(e) => setBodyDraft(e.target.value)} />
            </Field>
            <Field label="Bulk layout">
              <Select className="input" value={bulkMode} onChange={(e) => setBulkMode(e.target.value as BulkMode)}>
                <option value="combined">Combined — one message, all surveyors in BCC</option>
                <option value="individual">Individual — one personalized draft each</option>
              </Select>
            </Field>
            {oversized && delivery === 'outlook' && (
              <p className="rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] px-3 py-2 text-xs text-[var(--warn)]">
                This mailto link is long. Switch to individual drafts if Outlook does not open.
              </p>
            )}
            <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-[var(--border)] p-3">
              {selectedRows.map((p) => (
                <div key={p.invoiceId} className="flex items-center justify-between text-sm">
                  <span>
                    <b>{p.vendorName}</b> — {p.invoiceNo}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">{p.email}</span>
                </div>
              ))}
            </div>
            {previewDraft && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs">
                <div className="font-semibold text-[var(--text)]">{previewDraft.subject || templateById(templateId, customTemplates)?.label}</div>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-sans text-[var(--text-dim)]">{previewDraft.body}</pre>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl border border-[rgba(16,185,129,0.3)] bg-[rgba(16,185,129,0.08)] p-4 text-sm">
              <b className="text-[var(--accent-3)]">{result.sent.length}</b>{' '}
              {delivery === 'outlook' ? 'draft(s) opened' : 'email(s) sent successfully'}
            </div>
            {result.failed.length > 0 && (
              <div className="rounded-xl border border-[rgba(239,68,68,0.3)] bg-[rgba(239,68,68,0.08)] p-4 text-sm">
                <b className="text-[var(--danger)]">{result.failed.length}</b> failed:
                <ul className="mt-1.5 list-inside list-disc text-xs text-[var(--text-dim)]">
                  {result.failed.map((f) => (
                    <li key={f.invoiceId}>{f.reason}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>

      <EmailTemplateManager
        open={templateManagerOpen}
        onClose={() => setTemplateManagerOpen(false)}
        templates={customTemplates}
        onSaved={setCustomTemplates}
        initialKind="followup"
      />
    </div>
  )
}
