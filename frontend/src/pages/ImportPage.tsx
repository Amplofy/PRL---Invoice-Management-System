import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Upload, FileSpreadsheet, FileText, AlertTriangle, CheckCircle2, ArrowLeft, ArrowRight,
  Table2, Wand2, EyeOff, Copy, History, Clock, ShieldCheck, XCircle, RefreshCw, Sparkles, Layers, Archive, Database, Loader2, HardDrive, Server,
} from 'lucide-react'
import { apiPost, apiGet } from '../lib/api'
import { useToast } from '../components/ui/Toast'
import PageHeader from '../components/PageHeader'
import GlassCard from '../components/ui/GlassCard'
import Button from '../components/ui/Button'
import MappingTable from '../components/ui/MappingTable'
import ImportLibrary from '../components/import/ImportLibrary'
import ArchiveDestinationPanel from '../components/archive/ArchiveDestinationPanel'
import { getImportFileLink, uploadImportFile, type ImportLibraryFile } from '../lib/importLibrary'
import { createArchiveSelection, fetchArchiveConfig, saveArchiveFiles, type ArchiveConfig, type ArchiveRecordType, type ArchiveSaveResult, type ArchiveSelection } from '../lib/archive'
import { buildArchiveFileName } from '../lib/archiveNaming'
import { Select } from '../components/ui/Field'
import { useAuth, isAdmin } from '../lib/auth'
import { isDemoMode } from '../lib/supabase'
import {
  readImportWorkbook, detectHeaderRow, buildColumns, dataRows, type ParsedWorkbook, type SourceColumn,
} from '../lib/importParser'
import {
  IMPORT_SCHEMAS, autoMap, applyMapping, loadTemplate, saveTemplate, norm,
  signatureOf, type ImportType, type MappingState,
} from '../lib/importMapping'
import {
  IMPORT_TARGETS, detectImport, detectTypeForColumns, type ImportCandidate, type SheetDetection,
} from '../lib/importDetect'

type Step = 1 | 2 | 3 | 4 | 5

const STEPS: Array<{ id: Step; label: string }> = [
  { id: 1, label: 'Upload' },
  { id: 2, label: 'Detect' },
  { id: 3, label: 'Map' },
  { id: 4, label: 'Review' },
  { id: 5, label: 'Confirm' },
]

const ACCEPT = '.csv,.xlsx,.pdf,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff'

interface CanonicalRow {
  index: number
  data: Record<string, string | number | null>
  errors: string[]
}

interface DemoInvoice { id: string; invoice_no: string | null }
interface DemoContract { id: string; contract_no: string }

export default function ImportPage() {
  const [type, setType] = useState<ImportType>('invoices')
  const [step, setStep] = useState<Step>(1)
  const [dragOver, setDragOver] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [parseNote, setParseNote] = useState('')
  const [saveToLibrary, setSaveToLibrary] = useState(true)
  const [archive, setArchive] = useState<ArchiveSelection>(() => createArchiveSelection())
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [detectAction, setDetectAction] = useState<'import' | 'archive'>('import')
  const [archiveSaving, setArchiveSaving] = useState(false)
  const [archiveSaved, setArchiveSaved] = useState<ArchiveSaveResult | null>(null)
  const [saveTarget, setSaveTarget] = useState<'device' | 'server'>('server')
  const [archiveConfig, setArchiveConfig] = useState<ArchiveConfig | null>(null)
  const [libraryFolderId, setLibraryFolderId] = useState('')
  const [libraryRefresh, setLibraryRefresh] = useState(0)
  const [wb, setWb] = useState<ParsedWorkbook | null>(null)
  const [fileName, setFileName] = useState('')
  const [sheetIdx, setSheetIdx] = useState(0)
  const [headerRowIdx, setHeaderRowIdx] = useState(0)
  const [columns, setColumns] = useState<SourceColumn[]>([])
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [mapping, setMapping] = useState<MappingState>({})
  const [templateNote, setTemplateNote] = useState<string | null>(null)
  const [canonical, setCanonical] = useState<CanonicalRow[]>([])
  const [showInvalidOnly, setShowInvalidOnly] = useState(false)
  const [showOnlyUnmapped, setShowOnlyUnmapped] = useState(false)
  const [sheetMatches, setSheetMatches] = useState<SheetDetection[]>([])
  const [confirming, setConfirming] = useState(false)
  const [importResult, setImportResult] = useState<{
    status: 'approved' | 'pending'
    imported: number
    skipped: number
    updated: number
    duplicates: number
  } | null>(null)
  const [demoInvoices, setDemoInvoices] = useState<DemoInvoice[]>([])
  const [demoContracts, setDemoContracts] = useState<DemoContract[]>([])
  const [batches, setBatches] = useState<ImportBatchRow[]>([])
  const [decidingId, setDecidingId] = useState<string | null>(null)

  interface ImportBatchRow {
    id: string
    import_type: string
    file_name: string
    total_rows: number
    duplicate_rows: number
    status: 'pending' | 'approved' | 'rejected'
    conflicts: string[]
    submitted_by: string
    created_at: string
  }

  const loadBatches = () => {
    if (!admin) return
    apiGet<{ batches: ImportBatchRow[] }>('/api/import/batches')
      .then((d) => setBatches(d.batches))
      .catch(() => undefined)
  }

  const decideBatch = async (id: string, decision: 'approve' | 'reject', overwrite = false) => {
    setDecidingId(id)
    try {
      await apiPost(`/api/import/batches/${id}/decide`, { decision, overwrite })
      toast.success(
        decision === 'approve'
          ? overwrite
            ? 'Import approved (overwrite mode)'
            : 'Import approved'
          : 'Import rejected',
      )
      loadBatches()
    } catch (e) {
      toast.error('Decision failed', (e as Error).message)
    } finally {
      setDecidingId(null)
    }
  }
  const fileRef = useRef<HTMLInputElement>(null)
  const libraryCopyPendingRef = useRef(false)
  const libraryCopyDoneRef = useRef(false)
  const toast = useToast()
  const { user } = useAuth()
  const admin = isAdmin(user?.role)
  const schema = IMPORT_SCHEMAS[type]

  useEffect(() => {
    apiGet<{ invoices: DemoInvoice[] }>('/api/invoices')
      .then((d) => setDemoInvoices(d.invoices))
      .catch(() => undefined)
    apiGet<{ contracts: DemoContract[] }>('/api/contracts')
      .then((d) => setDemoContracts(d.contracts))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    loadBatches()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin])

  useEffect(() => {
    const recordType: ArchiveRecordType = type === 'invoices' ? 'invoice' : type === 'contracts' ? 'contract' : 'vendor'
    setArchive((current) => (current.meta.recordType === recordType ? current : { ...current, meta: { ...current.meta, recordType } }))
  }, [type])

  useEffect(() => {
    if (step !== 2 || detectAction !== 'archive') return
    let active = true
    fetchArchiveConfig()
      .then((config) => {
        if (!active) return
        setArchiveConfig(config)
        if (config.allowLocalSave === false) setSaveTarget('server')
        else if (config.canSave === false) setSaveTarget('device')
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [step, detectAction])

  const aliasesForType = (target: ImportType) => {
    const set = new Set<string>()
    for (const el of IMPORT_SCHEMAS[target]) for (const a of el.aliases) set.add(norm(a))
    return set
  }

  const saveLibraryCopy = async (targetType: ImportType) => {
    if (!libraryCopyPendingRef.current || libraryCopyDoneRef.current || !sourceFile) return
    libraryCopyDoneRef.current = true
    if (!/\.(?:csv|xlsx|pdf)$/i.test(sourceFile.name)) {
      toast.info('Scanned image parsed locally', 'Images are not copied to the import library; only the extracted rows are used.')
      return
    }
    try {
      const saved = await uploadImportFile(sourceFile, libraryFolderId || null, targetType)
      setLibraryRefresh((value) => value + 1)
      if (saved.validation.rowCount === 0) {
        toast.info('Validated copy saved without rows', 'The server could not read rows from this scan. The local OCR rows are ready for mapping.')
      } else {
        toast.success('Validated copy saved', `${saved.validation.rowCount.toLocaleString()} rows · ${saved.file.name}`)
      }
    } catch (e) {
      toast.info('Library copy skipped', `${(e as Error).message} The parsed rows are still available for review.`)
    }
  }

  const initMapping = (
    wbk: ParsedWorkbook,
    idx: number,
    targetType: ImportType = type,
    candidate?: ImportCandidate,
  ) => {
    const sheet = wbk.sheets[idx]
    if (!sheet || sheet.matrix.length === 0) {
      toast.error('Empty sheet', 'No readable rows found in the selected sheet.')
      return
    }
    const targetSchema = IMPORT_SCHEMAS[targetType]
    const hr = candidate?.headerRow ?? detectHeaderRow(sheet.matrix, aliasesForType(targetType))
    const cols = buildColumns(sheet.matrix, hr, sheet.hiddenCols)
    setType(targetType)
    setSheetIdx(idx)
    setHeaderRowIdx(hr)
    setColumns(cols)
    setRows(dataRows(sheet.matrix, hr))
    setShowOnlyUnmapped(false)
    const sig = signatureOf(cols)
    const tpl = loadTemplate(targetType, sig)
    if (tpl) {
      setMapping(tpl)
      setTemplateNote('Applied the saved mapping template for this exact layout.')
    } else {
      setMapping(candidate?.mapping ?? autoMap(cols, targetSchema))
      setTemplateNote(candidate ? `Auto-mapped from the detected ${candidate.label.toLowerCase()} layout.` : null)
    }
    void saveLibraryCopy(targetType)
    setStep(3)
  }

  const upload = async (file: File, saveCopy = true) => {
    setParsing(true)
    setImportResult(null)
    setWb(null)
    setSourceFile(file)
    setDetectAction('import')
    setArchiveSaved(null)
    setSaveTarget('server')
    setArchiveConfig(null)
    libraryCopyPendingRef.current = saveCopy && saveToLibrary
    libraryCopyDoneRef.current = false
    setFileName(file.name)
    setParseNote('Reading file…')
    try {
      const parsed = await readImportWorkbook(file, (progress) => {
        if (progress.status) {
          setParseNote(
            progress.page
              ? `${progress.status} · page ${progress.page}${progress.pageCount ? ` of ${progress.pageCount}` : ''}`
              : progress.status,
          )
        }
      })
      const detection = detectImport(parsed)
      setWb(parsed)
      setSheetMatches(detection.sheets)
      const usable = parsed.sheets.filter((s) => s.matrix.length > 0)
      if (usable.length === 0) {
        toast.info('No readable rows', 'You can still save the original file to the record-keeping archive on the next step.')
      }
      setStep(2)
    } catch (e) {
      toast.error('Could not read file', (e as Error).message)
    } finally {
      setParsing(false)
      setParseNote('')
    }
  }

  const onFiles = (files: FileList | null) => {
    const f = files?.[0]
    if (f) upload(f)
  }

  const useLibraryFile = async (file: ImportLibraryFile) => {
    try {
      const url = await getImportFileLink(file.id)
      const response = await fetch(url)
      if (!response.ok) throw new Error('The stored file could not be downloaded.')
      const blob = await response.blob()
      await upload(new File([blob], file.name, { type: file.mime_type }), false)
    } catch (e) {
      toast.error('Could not open stored file', (e as Error).message)
    }
  }

  const changeHeaderRow = (newIdx: number) => {
    if (!wb) return
    const sheet = wb.sheets[sheetIdx]
    const cols = buildColumns(sheet.matrix, newIdx, sheet.hiddenCols)
    setHeaderRowIdx(newIdx)
    setColumns(cols)
    setRows(dataRows(sheet.matrix, newIdx))
    setMapping(autoMap(cols, schema))
    setTemplateNote(null)
  }

  const changeSheet = (nextIdx: number) => {
    if (!wb || nextIdx === sheetIdx) return
    const candidate = sheetMatches[nextIdx]?.candidates.find((item) => item.type === type)
    initMapping(wb, nextIdx, type, candidate)
  }

  const changeType = (next: ImportType) => {
    if (next === type) return
    const nextSchema = IMPORT_SCHEMAS[next]
    const tpl = loadTemplate(next, signatureOf(columns))
    setType(next)
    setMapping(tpl ?? autoMap(columns, nextSchema))
    setTemplateNote(tpl ? 'Applied the saved mapping template for this exact layout.' : null)
    setShowOnlyUnmapped(false)
  }

  const redetect = () => {
    if (!wb) return
    const detection = detectImport(wb)
    if (!detection.best) {
      toast.error('No target detected', 'Choose a target manually and map the required fields.')
      return
    }
    initMapping(wb, detection.sheetIndex, detection.best.type, detection.best)
    toast.success('Layout re-detected', `${detection.best.label} · ${detection.best.score}% match`)
  }

  const clearMapping = () => {
    const next: MappingState = {}
    for (const el of schema) next[el.key] = { columnKey: null, confidence: 'high' }
    setMapping(next)
    setTemplateNote(null)
  }

  const requiredMissing = schema.filter((el) => el.required && !mapping[el.key]?.columnKey)
  const mappedCount = schema.filter((el) => mapping[el.key]?.columnKey).length
  const coveragePct = schema.length === 0 ? 0 : Math.round((mappedCount / schema.length) * 100)
  const usedColumnKeys = new Set<string>()
  for (const entry of Object.values(mapping)) {
    if (entry.columnKey) usedColumnKeys.add(entry.columnKey)
  }
  const unusedColumns = columns.filter((column) => !usedColumnKeys.has(column.key))
  const typeScores = useMemo(() => detectTypeForColumns(columns), [columns])
  const buildCanonical = () => {
    const mapped = applyMapping(rows, columns, schema, mapping)
    const seenInvoice = new Set<string>()
    const invoiceNos = new Set(demoInvoices.map((i) => i.invoice_no ?? '').filter(Boolean))
    const contractNos = new Set(demoContracts.map((c) => c.contract_no))
    const out: CanonicalRow[] = mapped.map((r, i) => {
      const errors: string[] = []
      for (const el of schema) {
        const v = r[el.key]
        if (el.required && (v === null || v === '')) errors.push(`${el.label} is missing`)
        if (v !== null && r[`${el.key}__warn`]) errors.push(String(r[`${el.key}__warn`]))
        if (el.type === 'number' && v !== null && (typeof v !== 'number' || !Number.isFinite(v))) {
          errors.push(`${el.label} is not a valid number`)
        }
      }
      if (type === 'invoices') {
        const no = String(r.invoice_no ?? '').trim()
        if (no) {
          if (invoiceNos.has(no)) errors.push(`Invoice ${no} already exists in the system`)
          if (seenInvoice.has(no)) errors.push(`Duplicate invoice ${no} inside this file`)
          seenInvoice.add(no)
        }
        const cn = String(r.contract_no ?? '').trim()
        if (cn && contractNos.size > 0 && !contractNos.has(cn)) errors.push(`Contract ${cn} not found`)
        const amount = r.amount
        if (typeof amount === 'number' && amount <= 0) errors.push('Amount must be positive')
      }
      if (type === 'contracts') {
        const start = r.start_date
        const end = r.end_date
        if (typeof start === 'string' && typeof end === 'string' && start > end) {
          errors.push('End date is before start date')
        }
      }
      const clean: Record<string, string | number | null> = {}
      for (const el of schema) clean[el.key] = (r[el.key] ?? null) as string | number | null
      return { index: i + 1, data: clean, errors }
    })
    return out
  }

  const continueFromMap = () => {
    const built = buildCanonical()
    setCanonical(built)
    saveTemplate(type, signatureOf(columns), mapping)
    setStep(4)
  }

  const confirm = async (mode: 'append' | 'overwrite') => {
    const validRows = canonical.filter((r) => r.errors.length === 0).map((r) => r.data)
    if (validRows.length === 0) return
    setConfirming(true)
    try {
      const d = await apiPost<{
        status: 'approved' | 'pending'
        imported: number
        skipped: number
        updated: number
        duplicates: number
      }>('/api/import/confirm', {
        type,
        rows: validRows,
        fileName,
        mode,
      })
      setImportResult({ status: d.status, imported: d.imported, skipped: d.skipped, updated: d.updated, duplicates: d.duplicates })
      if (d.status === 'approved') {
        toast.success(
          mode === 'overwrite' ? 'Import committed (overwrite)' : 'Import committed',
          `${d.imported} imported · ${d.updated} updated · ${d.skipped} skipped`,
        )
      } else {
        toast.info(
          'Sent for admin approval',
          `${d.duplicates} duplicate row(s) detected — an admin will make the final call.`,
        )
        loadBatches()
      }
      setStep(5)
    } catch (e) {
      toast.error('Confirm failed', (e as Error).message)
    } finally {
      setConfirming(false)
    }
  }

  const saveSourceFile = async () => {
    if (!sourceFile) {
      toast.error('No file to save', 'Choose the source file again.')
      return
    }
    if (saveTarget === 'device') {
      const name = buildArchiveFileName(archive.meta, sourceFile.name)
      const url = URL.createObjectURL(sourceFile)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = name
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setArchiveSaved({
        folderPath: 'This device',
        rootLabel: 'This device',
        files: [{ name, path: name, sizeBytes: sourceFile.size, createdAt: new Date().toISOString() }],
      })
      toast.success('File downloaded', name)
      return
    }
    if (archiveConfig?.canSave === false) {
      toast.error('Archive save is not allowed', 'Your account can view the archive but cannot save files.')
      return
    }
    setArchiveSaving(true)
    try {
      const saved = await saveArchiveFiles([sourceFile], archive.folderPath, archive.meta)
      setArchiveSaved(saved)
      if (isDemoMode()) {
        toast.success('Demo archive updated', 'Simulated only — no file was written to the admin root path.')
      } else {
        toast.success(
          'Source file archived',
          `${saved.files.map((entry) => entry.name).join(', ')} · ${saved.folderPath || 'root'}`,
        )
      }
    } catch (e) {
      toast.error('Could not archive source file', (e as Error).message)
    } finally {
      setArchiveSaving(false)
    }
  }

  const reset = () => {
    setStep(1)
    setWb(null)
    setSourceFile(null)
    setDetectAction('import')
    setArchiveSaved(null)
    setArchiveSaving(false)
    setSaveTarget('server')
    setArchiveConfig(null)
    libraryCopyPendingRef.current = false
    libraryCopyDoneRef.current = false
    setFileName('')
    setColumns([])
    setRows([])
    setMapping({})
    setCanonical([])
    setImportResult(null)
    setTemplateNote(null)
    setShowInvalidOnly(false)
    setShowOnlyUnmapped(false)
    setSheetMatches([])
  }

  const validCount = canonical.filter((r) => r.errors.length === 0).length
  const dupeCount = canonical.filter(
    (r) => r.errors.some((e) => e.includes('already exists')) && r.errors.every((e) => e.includes('already exists') || e.includes('inside this file')),
  ).length
  const cleanCount = canonical.filter((r) => r.errors.length === 0).length
  const shown = showInvalidOnly ? canonical.filter((r) => r.errors.length > 0) : canonical
  const hiddenCols = columns.filter((c) => c.hidden)
  const archiveSaveAccess = archiveConfig?.access === undefined || archiveConfig.access === 'save'
  const archiveViewOnly = archiveConfig?.access === 'view'
  const localSaveAllowed = archiveConfig?.allowLocalSave !== false && archiveSaveAccess
  const serverSaveAllowed = archiveConfig?.canSave !== false && archiveSaveAccess

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data Import"
        description="Drop any spreadsheet. EOMS detects the target, sheet and columns, then lets you override every choice before review."
        actions={
          <div className="flex items-center gap-1.5">
            {STEPS.map((s, i) => (
              <span key={s.id} className="flex items-center gap-1.5">
                {i > 0 && <span className="h-px w-4 bg-[var(--border)]" />}
                <span
                  data-active={step >= s.id}
                  className="step-pill flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold"
                  style={{
                    background: step >= s.id ? 'var(--gradient-primary)' : 'var(--surface)',
                    color: step >= s.id ? '#fff' : 'var(--text-muted)',
                    border: step >= s.id ? 'none' : '1px solid var(--border)',
                  }}
                >
                  {s.id}
                  <span className="hidden lg:inline">{s.label}</span>
                </span>
              </span>
            ))}
          </div>
        }
      />

      {step === 1 && (
        <div className="pop-in space-y-5">
          {admin && batches.length > 0 && (
            <GlassCard className="p-5">
              <div className="section-title">
                <Clock size={15} className="mr-1.5 inline text-[var(--warn)]" />
                Imports awaiting approval · {batches.filter((b) => b.status === 'pending').length} pending
              </div>
              <div className="mt-3 space-y-2.5">
                {batches.slice(0, 8).map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                        {b.file_name || 'Untitled file'}
                        <span className="badge">{b.import_type}</span>
                        {b.status === 'pending' && <span className="badge" style={{ color: 'var(--warn)' }}>pending</span>}
                        {b.status === 'approved' && <span className="badge badge-ok">approved</span>}
                        {b.status === 'rejected' && <span className="badge badge-err">rejected</span>}
                      </div>
                      <div className="mt-1 text-xs text-[var(--text-muted)]">
                        {b.total_rows} rows · {b.duplicate_rows} duplicate(s) · by {b.submitted_by || 'unknown'} ·{' '}
                        {new Date(b.created_at).toLocaleString()}
                        {b.conflicts.length > 0 && (
                          <span className="mt-1 block truncate text-[var(--warn)]" title={b.conflicts.join('; ')}>
                            {b.conflicts.slice(0, 2).join(' · ')}
                            {b.conflicts.length > 2 ? ` · +${b.conflicts.length - 2} more` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    {b.status === 'pending' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={decidingId === b.id}
                          onClick={() => decideBatch(b.id, 'reject')}
                        >
                          <XCircle size={14} /> Reject
                        </Button>
                        {b.duplicate_rows > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={decidingId === b.id}
                            onClick={() => decideBatch(b.id, 'approve', true)}
                          >
                            <Wand2 size={14} /> Overwrite & import
                          </Button>
                        )}
                        <Button
                          variant="success"
                          size="sm"
                          disabled={decidingId === b.id}
                          onClick={() => decideBatch(b.id, 'approve')}
                        >
                          <CheckCircle2 size={14} /> {b.duplicate_rows > 0 ? 'Approve (skip dupes)' : 'Approve & import'}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </GlassCard>
          )}

          <GlassCard className="p-5">
            <div className="section-title">
              <Sparkles size={15} className="mr-1.5 inline text-[var(--accent)]" />
              Dynamic import
            </div>
            <p className="mt-1 max-w-3xl text-xs text-[var(--text-muted)]">
              Drop a CSV, XLSX, PDF or scanned image. EOMS extracts the table with OCR when needed, then
              selects the target, worksheet, header row and field mapping automatically. You can override
              any of those choices before review.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {IMPORT_TARGETS.map((target) => (
                <span key={target.id} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs">
                  <Layers size={12} className="text-[var(--accent)]" />
                  <b>{target.label}</b>
                  <span className="text-[var(--text-muted)]">{target.hint}</span>
                </span>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="p-5">
            <ImportLibrary importType={type} onUseFile={useLibraryFile} onTargetChange={setLibraryFolderId} refreshKey={libraryRefresh} />
          </GlassCard>

          <GlassCard className="p-5">
            <div className="section-title">Upload file</div>
            <div
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(false)
                onFiles(e.dataTransfer.files)
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-14 transition ${
                dragOver ? 'border-[var(--accent)] bg-[var(--surface-hover)]' : 'border-[var(--border)]'
              }`}
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
                <Upload size={26} className="text-[var(--accent)]" />
              </div>
              <div className="text-sm font-semibold">
                {parsing ? (parseNote || 'Reading file…') : 'Drag & drop your file here'}
              </div>
              <div className="text-xs text-[var(--text-muted)]">
                or click to browse · CSV, XLSX, PDF or scanned image · OCR supported
              </div>
              <Button variant="ghost" size="sm">
                <FileSpreadsheet size={15} /> Choose file
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => onFiles(e.target.files)}
              />
            </div>
            <label className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
              <input
                type="checkbox"
                checked={saveToLibrary}
                onChange={(event) => setSaveToLibrary(event.target.checked)}
                className="mt-0.5"
              />
              <span>
                <b>Save a validated copy in the import library</b>
                <span className="block text-[var(--text-muted)]">Uses the folder selected in the secure library above. Rejected files are never stored.</span>
              </span>
            </label>
          </GlassCard>
        </div>
      )}

      {step === 2 && wb && (
        <GlassCard className="pop-in p-5">
          <div className="section-title">
            <Table2 size={15} className="mr-1.5 inline text-[var(--accent)]" />
            Detect · {fileName}
          </div>
          <p className="mt-1 max-w-3xl text-xs text-[var(--text-muted)]">
            Choose whether to import the detected rows into the master database, or keep the original file without importing anything — on the server archive or this device.
          </p>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              aria-pressed={detectAction === 'import'}
              onClick={() => setDetectAction('import')}
              className={`rounded-xl border p-4 text-left transition ${
                detectAction === 'import'
                  ? 'border-[var(--accent)] bg-[var(--surface-hover)]'
                  : 'border-[var(--border)] hover:border-[var(--accent)]'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-bold">
                <Database size={15} className="text-[var(--accent)]" /> Import data
                {detectAction === 'import' && <CheckCircle2 size={14} className="ml-auto text-[var(--ok)]" />}
              </span>
              <span className="mt-1 block text-xs text-[var(--text-muted)]">
                Detect a worksheet, map columns, review and commit the rows to the master database.
              </span>
            </button>
            <button
              type="button"
              aria-pressed={detectAction === 'archive'}
              onClick={() => setDetectAction('archive')}
              className={`rounded-xl border p-4 text-left transition ${
                detectAction === 'archive'
                  ? 'border-[var(--accent)] bg-[var(--surface-hover)]'
                  : 'border-[var(--border)] hover:border-[var(--accent)]'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-bold">
                <Archive size={15} className="text-[var(--accent)]" /> Save file as-is
                {detectAction === 'archive' && <CheckCircle2 size={14} className="ml-auto text-[var(--ok)]" />}
              </span>
              <span className="mt-1 block text-xs text-[var(--text-muted)]">
                Keep the original file with a unique name. No rows are imported.
              </span>
            </button>
          </div>

          {detectAction === 'import' ? (
            <div className="mt-4">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">Select worksheet</div>
              {wb.sheets.length > 0 ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {wb.sheets.map((s, i) => {
                    const match = sheetMatches[i]
                    const best = match?.best
                    const recommended = (best?.score ?? 0) >= 60
                    return (
                      <button
                        key={s.name}
                        disabled={s.matrix.length === 0}
                        onClick={() => initMapping(wb, i, best?.type ?? type, best ?? undefined)}
                        className={`rounded-xl border p-4 text-left transition hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-40 ${
                          recommended ? 'border-[var(--accent)]' : 'border-[var(--border)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-bold">{s.name}</span>
                          {best && <span className="badge badge-info">{best.label} · {best.score}%</span>}
                        </div>
                        <div className="mt-1 text-xs text-[var(--text-muted)]">
                          {s.matrix.length} rows{s.hiddenCols.length > 0 ? ` · ${s.hiddenCols.length} hidden cols` : ''}
                          {best ? ` · header row ${best.headerRow + 1}` : ''}
                        </div>
                        {recommended && (
                          <div className="mt-2 inline-flex items-center gap-1 text-[0.68rem] font-semibold text-[var(--accent)]">
                            <Sparkles size={11} /> Recommended target
                          </div>
                        )}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                  No readable tables were found. Choose <b>Save file as-is</b> to keep the original file.
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {isDemoMode() && (
                <div className="rounded-xl border border-[color-mix(in_srgb,var(--warn)_35%,var(--border))] bg-[color-mix(in_srgb,var(--warn)_7%,transparent)] px-3 py-2 text-xs text-[var(--text-muted)]">
                  <span className="font-bold text-[var(--warn)]">Demo mode:</span> server-archive saves are simulated in this browser and are not written to the admin root path. Use <span className="font-semibold">This device</span> for a real download.
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={saveTarget === 'device'}
                  disabled={!localSaveAllowed}
                  onClick={() => setSaveTarget('device')}
                  className={`rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    saveTarget === 'device'
                      ? 'border-[var(--accent)] bg-[var(--surface-hover)]'
                      : 'border-[var(--border)] hover:border-[var(--accent)]'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-bold">
                    <HardDrive size={15} className="text-[var(--accent)]" /> This device
                    {saveTarget === 'device' && <CheckCircle2 size={14} className="ml-auto text-[var(--ok)]" />}
                  </span>
                  <span className="mt-1 block text-xs text-[var(--text-muted)]">
                    Download the original file with the generated name. Nothing is uploaded.
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={saveTarget === 'server'}
                  disabled={!serverSaveAllowed}
                  onClick={() => setSaveTarget('server')}
                  className={`rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    saveTarget === 'server'
                      ? 'border-[var(--accent)] bg-[var(--surface-hover)]'
                      : 'border-[var(--border)] hover:border-[var(--accent)]'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-bold">
                    <Server size={15} className="text-[var(--accent)]" /> Server archive
                    {saveTarget === 'server' && <CheckCircle2 size={14} className="ml-auto text-[var(--ok)]" />}
                  </span>
                  <span className="mt-1 block text-xs text-[var(--text-muted)]">
                    {archiveConfig?.rootLabel ?? 'Folder configured by the administrator'} · original file.
                  </span>
                </button>
              </div>

              <ArchiveDestinationPanel
                value={archive}
                onChange={setArchive}
                files={sourceFile ? [sourceFile] : []}
                localOnly={saveTarget === 'device'}
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  onClick={saveSourceFile}
                  disabled={
                    archiveSaving ||
                    !sourceFile ||
                    (saveTarget === 'device' ? !localSaveAllowed : !serverSaveAllowed || !archive.enabled)
                  }
                >
                  {archiveSaving ? <Loader2 size={14} className="animate-spin" /> : saveTarget === 'device' ? <HardDrive size={14} /> : <Archive size={14} />}
                  {archiveSaving ? 'Saving…' : saveTarget === 'device' ? 'Download file' : 'Save to server archive'}
                </Button>
                {archiveViewOnly && <span className="text-xs text-[var(--text-muted)]">Your account can view the archive but cannot save files.</span>}
                {!localSaveAllowed && !serverSaveAllowed && !archiveViewOnly && <span className="text-xs text-[var(--text-muted)]">Your account has no archive save access. Ask an administrator for permission.</span>}
                {saveTarget === 'device' && !localSaveAllowed && archiveSaveAccess && <span className="text-xs text-[var(--text-muted)]">Local downloads are disabled by the administrator.</span>}
                {saveTarget === 'server' && !serverSaveAllowed && archiveSaveAccess && <span className="text-xs text-[var(--text-muted)]">Your account can view the archive but cannot save files.</span>}
                {saveTarget === 'server' && serverSaveAllowed && !archive.enabled && <span className="text-xs text-[var(--text-muted)]">Enable the archive option above to save.</span>}
              </div>

              {archiveSaved && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-xs">
                  <div className="font-bold text-[var(--ok)]">
                    {archiveSaved.folderPath === 'This device' ? 'Downloaded to this device' : `Saved to ${archiveSaved.folderPath || 'root'}`}
                  </div>
                  <div className="mt-1 break-all text-[var(--text-muted)]">{archiveSaved.files.map((entry) => entry.name).join(', ')}</div>
                  <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={reset}>
                    Start another import
                  </Button>
                </div>
              )}
            </div>
          )}
        </GlassCard>
      )}

      {step === 3 && (
        <GlassCard className="pop-in p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="section-title">
                <Wand2 size={15} className="mr-1.5 inline text-[var(--accent)]" />
                Map columns · {fileName}
              </div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                Auto-detected {IMPORT_TARGETS.find((target) => target.id === type)?.label.toLowerCase()} layout with{' '}
                {coveragePct}% field coverage. Override anything below.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <label className="flex items-center gap-1.5">
                Target
                <Select
                  aria-label="Import target"
                  className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs"
                  value={type}
                  onChange={(e) => changeType(e.target.value as ImportType)}
                >
                  {IMPORT_TARGETS.map((target) => (
                    <option key={target.id} value={target.id}>{target.label}</option>
                  ))}
                </Select>
              </label>
              {wb && wb.sheets.length > 1 && (
                <>
                  <span>·</span>
                  <label className="flex items-center gap-1.5">
                    Sheet
                    <Select
                      aria-label="Worksheet"
                      className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs"
                      value={String(sheetIdx)}
                      onChange={(e) => changeSheet(Number(e.target.value))}
                    >
                      {wb.sheets.map((sheet, index) => (
                        <option key={sheet.name} value={index}>{sheet.name}</option>
                      ))}
                    </Select>
                  </label>
                </>
              )}
              <span>·</span>
              <label className="flex items-center gap-1.5">
                Header row
                <Select
                  aria-label="Header row"
                  className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs"
                  value={String(headerRowIdx)}
                  onChange={(e) => changeHeaderRow(Number(e.target.value))}
                >
                  {Array.from({ length: Math.min(10, (wb?.sheets[sheetIdx].matrix.length ?? 1)) }, (_, i) => (
                    <option key={i} value={i}>
                      Row {i + 1}
                    </option>
                  ))}
                </Select>
              </label>
              <Button variant="ghost" size="sm" onClick={redetect}>
                <RefreshCw size={13} /> Re-detect
              </Button>
            </div>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
              { label: 'Worksheet', value: wb?.sheets[sheetIdx]?.name ?? '—' },
              { label: 'Rows', value: rows.length.toLocaleString() },
              { label: 'Fields mapped', value: `${mappedCount} / ${schema.length} · ${coveragePct}%` },
              { label: 'Unused source columns', value: String(unusedColumns.length) },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                <div className="text-[0.65rem] uppercase tracking-wide text-[var(--text-muted)]">{item.label}</div>
                <div className="mt-0.5 truncate text-sm font-bold" title={item.value}>{item.value}</div>
              </div>
            ))}
          </div>

          {templateNote && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-[rgba(124,58,237,0.3)] bg-[rgba(124,58,237,0.08)] px-4 py-2.5 text-xs font-semibold text-[var(--text)]">
              <History size={14} className="text-[var(--accent)]" /> {templateNote} Adjust below if needed — continuing saves this mapping for the exact layout.
            </div>
          )}

          {hiddenCols.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
              <EyeOff size={13} /> Hidden columns detected:{' '}
              {hiddenCols.map((c) => (
                <span key={c.key} className="rounded-md bg-[var(--bg)] px-1.5 py-0.5 font-semibold">
                  {c.header} ({c.letter})
                </span>
              ))}
            </div>
          )}

          {unusedColumns.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
              <EyeOff size={13} /> Source columns not imported:{' '}
              {unusedColumns.map((column) => (
                <span key={column.key} className="rounded-md bg-[var(--bg)] px-1.5 py-0.5 font-semibold" title={column.samples.map(String).join(' · ')}>
                  {column.header}
                </span>
              ))}
            </div>
          )}

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={() => setMapping(autoMap(columns, schema))}>
                <Wand2 size={13} /> Auto-map
              </Button>
              <Button variant="ghost" size="sm" onClick={clearMapping}>
                <XCircle size={13} /> Clear
              </Button>
              <Button
                variant={showOnlyUnmapped ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setShowOnlyUnmapped((value) => !value)}
              >
                <EyeOff size={13} /> Unmapped only ({schema.length - mappedCount})
              </Button>
            </div>
            <span className="text-xs text-[var(--text-muted)]">
              {typeScores.find((candidate) => candidate.type === type)?.score ?? 0}% layout match
            </span>
          </div>

          {showOnlyUnmapped && schema.length - mappedCount === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--text-muted)]">
              Every field is mapped. Clear the filter to review the full mapping.
            </div>
          ) : (
          <MappingTable
            schema={showOnlyUnmapped ? schema.filter((el) => !mapping[el.key]?.columnKey) : schema}
            columns={columns}
            mapping={mapping}
            detectedRow={headerRowIdx}
            onChange={(elKey, colKey) =>
              setMapping((prev) => ({ ...prev, [elKey]: { columnKey: colKey, confidence: 'manual' } }))
            }
          />
          )}

          {requiredMissing.length > 0 && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-[rgba(239,68,68,0.3)] bg-[rgba(239,68,68,0.08)] px-4 py-2.5 text-xs font-semibold text-[var(--err)]">
              <AlertTriangle size={14} /> Map these required fields to continue:{' '}
              {requiredMissing.map((el) => el.label).join(', ')}
            </div>
          )}

          <div className="mt-5 flex gap-2.5">
            <Button variant="ghost" onClick={() => setStep(wb && wb.sheets.length > 1 ? 2 : 1)}>
              <ArrowLeft size={15} /> Back
            </Button>
            <Button variant="primary" onClick={continueFromMap} disabled={requiredMissing.length > 0}>
              Continue <ArrowRight size={15} />
            </Button>
          </div>
        </GlassCard>
      )}

      {step === 4 && (
        <GlassCard className="pop-in overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
            <div className="flex items-center gap-3">
              <FileText size={20} className="text-[var(--accent)]" />
              <div>
                <div className="text-sm font-bold">{fileName}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  {IMPORT_TARGETS.find((target) => target.id === type)?.label} · {canonical.length} rows · {validCount} valid · {canonical.length - validCount} with issues
                </div>
              </div>
            </div>
            <div className="flex gap-2.5">
              <Button variant="ghost" size="sm" onClick={() => setStep(3)}>
                <ArrowLeft size={15} /> Mapping
              </Button>
              <Button
                variant={showInvalidOnly ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setShowInvalidOnly((v) => !v)}
              >
                <AlertTriangle size={15} /> Issues only
              </Button>
            </div>
          </div>

          <div className="table-scroll scroll-y" style={{ maxHeight: '26rem' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Row</th>
                  {schema.map((el) => (
                    <th key={el.key}>{el.label}</th>
                  ))}
                  <th>Validation</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.index} className={row.errors.length > 0 ? 'bg-[rgba(239,68,68,0.04)]' : ''}>
                    <td className="text-xs text-[var(--text-muted)]">{row.index}</td>
                    {schema.map((el) => (
                      <td key={el.key} className="text-xs">
                        {row.data[el.key] === null || row.data[el.key] === '' ? '—' : String(row.data[el.key])}
                      </td>
                    ))}
                    <td>
                      {row.errors.length === 0 ? (
                        <span className="badge badge-ok"><CheckCircle2 size={12} /> Valid</span>
                      ) : (
                        <span className="badge badge-err cell-wrap" title={row.errors.join('; ')}>
                          <AlertTriangle size={12} /> {row.errors[0]}
                          {row.errors.length > 1 && ` +${row.errors.length - 1}`}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              {dupeCount > 0 ? (
                <AlertTriangle size={15} className="text-[var(--warn)]" />
              ) : admin ? (
                <CheckCircle2 size={15} className="text-[var(--accent-3)]" />
              ) : (
                <ShieldCheck size={15} className="text-[var(--accent)]" />
              )}
              {dupeCount > 0
                ? admin
                  ? `${dupeCount} row(s) already exist — overwrite them with the imported values, or send the batch for review.`
                  : `${dupeCount} row(s) already exist in the system — continuing sends this import to an admin for final approval.`
                : admin
                  ? `${cleanCount} valid rows will be committed to the ${type} table.`
                  : `${cleanCount} valid rows will be sent to an admin for approval before import.`}
            </div>
            {dupeCount > 0 && admin ? (
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" onClick={() => confirm('append')} disabled={confirming || validCount === 0}>
                  <Clock size={15} /> {confirming ? 'Submitting…' : 'Send for approval'}
                </Button>
                <Button variant="primary" onClick={() => confirm('overwrite')} disabled={confirming || validCount === 0}>
                  <Wand2 size={15} /> {confirming ? 'Overwriting…' : `Overwrite & import ${validCount} rows`}
                </Button>
              </div>
            ) : dupeCount > 0 ? (
              <Button variant="primary" onClick={() => confirm('append')} disabled={confirming || validCount === 0}>
                <Clock size={15} /> {confirming ? 'Submitting…' : `Continue anyway — send ${validCount} rows for approval`}
              </Button>
            ) : admin ? (
              <Button variant="success" onClick={() => confirm('append')} disabled={confirming || validCount === 0}>
                <CheckCircle2 size={15} /> {confirming ? 'Committing…' : `Confirm & commit ${validCount} rows`}
              </Button>
            ) : (
              <Button variant="success" onClick={() => confirm('append')} disabled={confirming || validCount === 0}>
                <ShieldCheck size={15} /> {confirming ? 'Submitting…' : `Submit ${validCount} rows for admin approval`}
              </Button>
            )}
          </div>
        </GlassCard>
      )}

      {step === 5 && importResult && importResult.status === 'pending' && (
        <GlassCard className="p-6 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[rgba(245,158,11,0.12)]">
            <Clock size={30} className="text-[var(--warn)]" />
          </div>
          <div className="mt-4 text-lg font-bold">Sent for admin approval</div>
          <div className="mx-auto mt-2 max-w-md text-sm text-[var(--text-dim)]">
            <b>{importResult.duplicates}</b> row(s) in this file already exist in the system. The import
            was saved as a pending batch — an admin will review it and make the final call. Nothing has
            been imported yet.
          </div>
          <div className="mt-5 flex justify-center gap-2.5">
            <Button variant="primary" onClick={reset}>
              Back to upload
            </Button>
          </div>
        </GlassCard>
      )}

      {step === 5 && importResult && importResult.status === 'approved' && (
        <GlassCard className="p-6 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[rgba(16,185,129,0.12)]">
            <CheckCircle2 size={30} className="text-[var(--accent-3)]" />
          </div>
          <div className="mt-4 text-lg font-bold">Import complete</div>
          <div className="mt-1 text-sm text-[var(--text-dim)]">
            <b>{importResult.imported}</b> rows imported · <b>{importResult.updated}</b> updated ·{' '}
            <b>{importResult.skipped}</b> skipped
          </div>
          <div className="mt-3 flex items-center justify-center gap-1.5 text-xs text-[var(--text-muted)]">
            <Copy size={11} /> Mapping saved as template for this layout.
          </div>
          <div className="mt-5 flex justify-center gap-2.5">
            <Button variant="primary" onClick={reset}>
              Import another file
            </Button>
          </div>
        </GlassCard>
      )}
    </div>
  )
}
