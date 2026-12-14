import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  FileScan,
  FileText,
  Info,
  Loader2,
  ScanLine,
  ShieldCheck,
  Trash2,
  Archive,
  UploadCloud,
  XCircle,
} from 'lucide-react'
import Button from '../ui/Button'
import ArchiveDestinationPanel from '../archive/ArchiveDestinationPanel'
import Modal from '../ui/Modal'
import { formatDate, formatMoney } from '../../lib/format'
import { STUDIO_ACCEPT, extractAnyFile, type ExtractedFile } from '../../lib/universalExtract'
import {
  INVOICE_FIELD_LABELS,
  buildInvoiceExtraction,
  type ExtractionAnomaly,
  type InvoiceExtraction,
  type InvoiceExtractionOptions,
  type InvoiceFieldKey,
} from '../../lib/invoiceExtraction'
import type { OcrProgress } from '../../lib/ocr'
import { createArchiveSelection, saveArchiveFiles, type ArchiveSelection } from '../../lib/archive'

interface InvoiceDocumentScannerProps {
  open: boolean
  onClose: () => void
  onApply: (result: InvoiceExtraction) => void
  options: InvoiceExtractionOptions
  initialResult?: InvoiceExtraction | null
  archiveDefaults?: { serialNo?: string; invoiceNo?: string; entryDate?: string }
}

type ScanState = 'queued' | 'reading' | 'done' | 'error'

interface ScanStatus {
  fileName: string
  state: ScanState
  message?: string
  progress?: number
}

const FIELD_ORDER: InvoiceFieldKey[] = [
  'invoice_no',
  'invoice_date',
  'contract_no',
  'vendor_name',
  'amount',
  'service_from',
  'service_to',
  'tanker_name',
  'trips',
  'item_no',
  'location',
  'description',
  'remarks',
]

const MAX_FILES = 12
const MAX_FILE_BYTES = 20 * 1024 * 1024
const ACCEPTED_EXTENSIONS = STUDIO_ACCEPT.split(',').map((value) => value.trim().toLowerCase()).filter(Boolean)

function fileKey(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`
}

function isAcceptedFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))
}

function displayValue(field: InvoiceFieldKey, result: InvoiceExtraction): string {
  const value = result.fields[field]
  if (value === null || value === undefined || value === '') return '—'
  if (field === 'amount' || field === 'subtotal' || field === 'tax') return `Rs ${formatMoney(value)}`
  if (field === 'invoice_date' || field === 'service_from' || field === 'service_to') return formatDate(String(value))
  return String(value)
}

function confidenceTone(value: number): string {
  if (value >= 0.85) return 'text-[var(--accent-3)]'
  if (value >= 0.65) return 'text-[var(--accent-2)]'
  return 'text-[var(--warn)]'
}

function severityTone(severity: ExtractionAnomaly['severity']): string {
  if (severity === 'error') return 'text-[var(--danger)]'
  if (severity === 'warning') return 'text-[var(--warn)]'
  return 'text-[var(--text-muted)]'
}

function severityIcon(severity: ExtractionAnomaly['severity']) {
  if (severity === 'error') return <XCircle size={15} className="mt-0.5 shrink-0" />
  if (severity === 'warning') return <AlertTriangle size={15} className="mt-0.5 shrink-0" />
  return <Info size={15} className="mt-0.5 shrink-0" />
}

export default function InvoiceDocumentScanner({
  open,
  onClose,
  onApply,
  options,
  initialResult,
  archiveDefaults,
}: InvoiceDocumentScannerProps) {
  const [files, setFiles] = useState<File[]>([])
  const [statuses, setStatuses] = useState<ScanStatus[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<OcrProgress | null>(null)
  const [result, setResult] = useState<InvoiceExtraction | null>(initialResult ?? null)
  const [extractedFiles, setExtractedFiles] = useState<ExtractedFile[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [archive, setArchive] = useState<ArchiveSelection>(() =>
    createArchiveSelection({
      recordType: 'invoice',
      serialNo: archiveDefaults?.serialNo ?? '',
      invoiceNo: archiveDefaults?.invoiceNo ?? '',
      entryDate: archiveDefaults?.entryDate,
    }),
  )
  const [archiveSaving, setArchiveSaving] = useState(false)
  const [archiveMessage, setArchiveMessage] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setResult(initialResult ?? null)
    setExtractedFiles([])
    setSelectedTemplateId('')
    if (!initialResult) {
      setFiles([])
      setStatuses([])
    }
    setBusy(false)
    setProgress(null)
    setError('')
    setDragOver(false)
    setArchive(createArchiveSelection({
      recordType: 'invoice',
      serialNo: archiveDefaults?.serialNo ?? '',
      invoiceNo: archiveDefaults?.invoiceNo ?? '',
      entryDate: archiveDefaults?.entryDate,
    }))
    setArchiveMessage('')
    setArchiveSaving(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialResult, archiveDefaults?.serialNo, archiveDefaults?.invoiceNo, archiveDefaults?.entryDate])

  const selectedTemplate = useMemo(
    () => (options.templates ?? []).find((template) => template.id === selectedTemplateId) ?? null,
    [options.templates, selectedTemplateId],
  )

  useEffect(() => {
    const invoiceNo = result?.fields.invoice_no
    if (!invoiceNo) return
    setArchive((current) => (current.meta.invoiceNo === invoiceNo ? current : { ...current, meta: { ...current.meta, invoiceNo } }))
  }, [result])

  const anomalyCounts = useMemo(() => {
    const counts = { error: 0, warning: 0, info: 0 }
    for (const anomaly of result?.anomalies ?? []) counts[anomaly.severity] += 1
    return counts
  }, [result])

  const addFiles = (incoming: File[]) => {
    const messages: string[] = []
    const next = [...files]
    const keys = new Set(next.map(fileKey))
    for (const file of incoming) {
      if (next.length >= MAX_FILES) {
        messages.push(`Only ${MAX_FILES} documents can be scanned at once.`)
        break
      }
      if (!isAcceptedFile(file)) {
        messages.push(`${file.name}: unsupported file type.`)
        continue
      }
      if (file.size > MAX_FILE_BYTES) {
        messages.push(`${file.name}: file is larger than 20 MB.`)
        continue
      }
      if (keys.has(fileKey(file))) continue
      keys.add(fileKey(file))
      next.push(file)
    }
    if (next.length !== files.length) {
      setFiles(next)
      setStatuses(next.map((file) => ({ fileName: file.name, state: 'queued' })))
      setResult(null)
    }
    setError(messages.join(' '))
  }

  const removeFile = (index: number) => {
    const next = files.filter((_, current) => current !== index)
    setFiles(next)
    setStatuses(next.map((file) => ({ fileName: file.name, state: 'queued' })))
    setResult(null)
  }

  const updateStatus = (index: number, patch: Partial<ScanStatus>) => {
    setStatuses((current) => current.map((status, currentIndex) => (currentIndex === index ? { ...status, ...patch } : status)))
  }

  const run = async () => {
    if (files.length === 0 || busy) return
    setBusy(true)
    setError('')
    setProgress(null)
    setResult(null)
    setStatuses(files.map((file) => ({ fileName: file.name, state: 'queued' })))
    const extracted: ExtractedFile[] = []
    const failures: string[] = []

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!
      updateStatus(index, { state: 'reading', message: 'Reading document…' })
      try {
        const parsed = await extractAnyFile(file, (update) => {
          setProgress(update)
          updateStatus(index, {
            state: 'reading',
            message: update.page && update.pageCount ? `${update.status} · page ${update.page}/${update.pageCount}` : update.status,
            progress: update.progress,
          })
        })
        extracted.push(parsed)
        updateStatus(index, { state: 'done', message: `${parsed.groups.length} table/text block(s) read`, progress: 1 })
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'Could not read this document.'
        failures.push(`${file.name}: ${message}`)
        updateStatus(index, { state: 'error', message })
      }
    }

    if (extracted.length === 0) {
      setError(failures.join(' ') || 'No document could be read.')
      setBusy(false)
      setProgress(null)
      return
    }

    setExtractedFiles(extracted)
    setResult(buildInvoiceExtraction(extracted, { ...options, templateId: selectedTemplateId || undefined }))
    if (failures.length > 0) setError(failures.join(' '))
    setBusy(false)
    setProgress(null)
  }

  const reset = () => {
    setFiles([])
    setStatuses([])
    setExtractedFiles([])
    setSelectedTemplateId('')
    setResult(null)
    setError('')
    setProgress(null)
  }

  const chooseTemplate = (id: string) => {
    setSelectedTemplateId(id)
    if (extractedFiles.length > 0) {
      setResult(buildInvoiceExtraction(extractedFiles, { ...options, templateId: id || undefined }))
    }
  }

  const apply = () => {
    if (!result) return
    onApply(result)
    onClose()
  }

  const saveToArchive = async () => {
    if (files.length === 0) {
      setArchiveMessage('The original files are no longer in this window. Add them again to archive a copy.')
      return
    }
    setArchiveSaving(true)
    setArchiveMessage('')
    try {
      const saved = await saveArchiveFiles(files, archive.folderPath, archive.meta)
      setArchiveMessage(`Saved ${saved.files.length} file(s) to ${saved.folderPath || 'root'}: ${saved.files.map((file) => file.name).join(', ')}`)
    } catch (e) {
      setArchiveMessage((e as Error).message)
    } finally {
      setArchiveSaving(false)
    }
  }

  const canExtract = files.length > 0 && !busy

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <FileScan size={18} className="text-[var(--accent)]" />
          Scan invoice documents
        </span>
      }
      maxWidth="66rem"
      footer={
        result ? (
          <>
            <Button variant="ghost" onClick={reset} disabled={busy}>
              Start over
            </Button>
            <Button variant="primary" onClick={apply}>
              <CheckCircle2 size={15} /> Apply to invoice
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={run} disabled={!canExtract}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <ScanLine size={15} />}
              {busy ? 'Reading documents…' : 'Extract fields'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {!result && (
          <>
            <div
              onDragOver={(event) => {
                event.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragOver(false)
                addFiles([...event.dataTransfer.files])
              }}
              className={`rounded-2xl border-2 border-dashed px-5 py-7 text-center transition ${
                dragOver
                  ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]'
                  : 'border-[var(--border)] bg-[var(--surface)]/40'
              }`}
            >
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
                <UploadCloud size={22} />
              </span>
              <div className="mt-3 text-sm font-bold">Drop invoices and supporting documents here</div>
              <div className="mt-1 text-xs text-[var(--text-muted)]">
                PDF, scanned images, Excel, CSV, DOCX, HTML, JSON, Markdown or text · up to {MAX_FILES} files · 20 MB each
              </div>
              <Button type="button" variant="ghost" size="sm" className="mt-3" onClick={() => inputRef.current?.click()} disabled={busy}>
                <FileText size={14} /> Choose files
              </Button>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={STUDIO_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  addFiles([...(event.target.files ?? [])])
                  event.target.value = ''
                }}
              />
            </div>

            {files.length > 0 && (
              <div className="space-y-2">
                {files.map((file, index) => {
                  const status = statuses[index]
                  return (
                    <div key={fileKey(file)} className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 px-3 py-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-hover)] text-[var(--accent)]">
                        {status?.state === 'reading' ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">{file.name}</span>
                        <span className="block truncate text-[0.65rem] text-[var(--text-muted)]">
                          {status?.message ?? `${(file.size / 1024 / 1024).toFixed(1)} MB`}
                        </span>
                        {status?.state === 'reading' && status.progress !== undefined && (
                          <span className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--border)]">
                            <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(4, Math.round(status.progress * 100))}%` }} />
                          </span>
                        )}
                      </span>
                      {status?.state === 'done' && <CheckCircle2 size={15} className="shrink-0 text-[var(--accent-3)]" />}
                      {status?.state === 'error' && <XCircle size={15} className="shrink-0 text-[var(--danger)]" />}
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.3rem 0.45rem' }}
                        onClick={() => removeFile(index)}
                        disabled={busy}
                        aria-label={`Remove ${file.name}`}
                      >
                        <Trash2 size={13} className="text-[var(--danger)]" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            {busy && progress && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 px-3 py-2 text-xs text-[var(--text-dim)]">
                <span className="font-semibold">{progress.status}</span>
                {progress.page && progress.pageCount ? ` · page ${progress.page} of ${progress.pageCount}` : ''}
                {progress.progress > 0 ? ` · ${Math.round(progress.progress * 100)}%` : ''}
              </div>
            )}

            {(options.templates ?? []).length > 0 && (
              <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 px-3 py-2.5">
                <label className="min-w-[12rem] flex-1 text-xs font-semibold text-[var(--text-dim)]">
                  Invoice variant
                  <select
                    className="input mt-1"
                    value={selectedTemplateId}
                    disabled={busy}
                    onChange={(event) => chooseTemplate(event.target.value)}
                  >
                    <option value="">Auto — best match</option>
                    {(options.templates ?? []).filter((template) => template.enabled).map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}{template.vendorName ? ` — ${template.vendorName}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="pb-1 text-[0.65rem] text-[var(--text-muted)]">
                    {selectedTemplate ? `Using ${selectedTemplate.name}` : 'Auto picks by vendor, phrases and file name.'}
                </span>
              </div>
            )}

            <div className="flex items-start gap-2 rounded-xl border border-[color-mix(in_srgb,var(--accent-3)_30%,transparent)] bg-[color-mix(in_srgb,var(--accent-3)_7%,transparent)] px-3 py-2.5 text-xs text-[var(--text-dim)]">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--accent-3)]" />
              <span>
                Files are read in this browser. OCR and field extraction run locally, and nothing is uploaded or stored
                until you review and save the invoice.
              </span>
            </div>
          </>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--danger)_7%,transparent)] px-3 py-2.5 text-xs text-[var(--danger)]">
            <XCircle size={15} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)]/60 px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
                  <ScanLine size={19} />
                </span>
                <span>
                  <span className="block text-sm font-bold">Extraction ready for review</span>
                  <span className="block text-xs text-[var(--text-muted)]">
                    {result.documents.length} document{result.documents.length === 1 ? '' : 's'} · confidence{' '}
                    <b className={confidenceTone(result.confidence)}>{Math.round(result.confidence * 100)}%</b>
                  </span>
                  {result.template && (
                    <span className="mt-0.5 block text-[0.65rem] font-semibold text-[var(--accent-3)]">
                      Variant: {result.template.name}{result.template.vendorName ? ` · ${result.template.vendorName}` : ''}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[0.65rem] font-bold uppercase tracking-wider">
                <span className="rounded-full bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] px-2 py-1 text-[var(--danger)]">
                  {anomalyCounts.error} error{anomalyCounts.error === 1 ? '' : 's'}
                </span>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] px-2 py-1 text-[var(--warn)]">
                  {anomalyCounts.warning} warning{anomalyCounts.warning === 1 ? '' : 's'}
                </span>
                <span className="rounded-full bg-[var(--surface-hover)] px-2 py-1 text-[var(--text-muted)]">
                  {anomalyCounts.info} note{anomalyCounts.info === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            {result.anomalies.length > 0 && (
              <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/50 p-4">
                <h4 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  <AlertTriangle size={14} /> Checks and anomalies
                </h4>
                <div className="space-y-2">
                  {[...result.anomalies]
                    .sort((left, right) => {
                      const order = { error: 0, warning: 1, info: 2 }
                      return order[left.severity] - order[right.severity]
                    })
                    .map((anomaly) => (
                      <div key={anomaly.id} className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                        <span className={severityTone(anomaly.severity)}>{severityIcon(anomaly.severity)}</span>
                        <span className="min-w-0">
                          <span className={`block text-xs font-bold ${severityTone(anomaly.severity)}`}>{anomaly.title}</span>
                          <span className="block text-xs text-[var(--text-dim)]">{anomaly.detail}</span>
                          {anomaly.source && <span className="mt-0.5 block truncate text-[0.62rem] text-[var(--text-muted)]">{anomaly.source}</span>}
                        </span>
                      </div>
                    ))}
                </div>
              </section>
            )}

            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/50 p-4">
              <h4 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <FileText size={14} /> Extracted fields
              </h4>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {FIELD_ORDER.map((field) => {
                  const evidence = result.evidence[field]
                  const value = displayValue(field, result)
                  return (
                    <div key={field} className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                      <span className="min-w-0">
                        <span className="block text-[0.62rem] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          {INVOICE_FIELD_LABELS[field]}
                        </span>
                        <span className="block truncate text-xs font-semibold">{value}</span>
                        {evidence && <span className="block truncate text-[0.6rem] text-[var(--text-muted)]">{evidence.source}</span>}
                      </span>
                      <span className={`shrink-0 text-[0.65rem] font-bold ${evidence ? confidenceTone(evidence.confidence) : 'text-[var(--text-muted)]'}`}>
                        {evidence ? `${Math.round(evidence.confidence * 100)}%` : '—'}
                      </span>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/50 p-4">
              <h4 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <FileText size={14} /> Service lines
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-xs">
                  <thead className="text-[0.62rem] uppercase tracking-wider text-[var(--text-muted)]">
                    <tr>
                      <th className="pb-2 pr-3 font-bold">Type / Service / Detail</th>
                      <th className="pb-2 pr-3 font-bold">Product</th>
                      <th className="pb-2 pr-3 font-bold">Period</th>
                      <th className="pb-2 pr-3 font-bold">Tanker / Trips</th>
                      <th className="pb-2 text-right font-bold">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.services.map((service, index) => (
                      <tr key={`scan-service-${index}`} className="border-t border-[var(--border)]">
                        <td className="py-2 pr-3 font-semibold">
                          {service.t1 || service.t2 || service.t3
                            ? [service.t1, service.t2, service.t3].filter(Boolean).join(' / ')
                            : 'Needs review'}
                          {service.location && <span className="block text-[0.62rem] font-normal text-[var(--text-muted)]">{service.location}</span>}
                        </td>
                        <td className="py-2 pr-3">{service.product || '—'}</td>
                        <td className="py-2 pr-3">
                          {service.service_from ? formatDate(service.service_from) : '—'} → {service.service_to ? formatDate(service.service_to) : '—'}
                        </td>
                        <td className="py-2 pr-3">
                          {service.tanker_name || '—'}
                          {service.trips ? ` · ${service.trips} trip${service.trips === '1' ? '' : 's'}` : ''}
                        </td>
                        <td className="py-2 text-right font-semibold">Rs {formatMoney(service.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/50 p-4">
              <h4 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <FileScan size={14} /> Documents read
              </h4>
              <div className="space-y-2">
                {result.documents.map((document) => (
                  <div key={document.fileName} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold">{document.fileName}</span>
                      <span className="text-[0.62rem] text-[var(--text-muted)]">
                        {document.format.toUpperCase()}
                        {document.pages ? ` · ${document.pages} page${document.pages === 1 ? '' : 's'}` : ''}
                        {document.ocrPages ? ` · ${document.ocrPages} OCR` : ''}
                        {document.confidence != null ? ` · ${Math.round(document.confidence * 100)}%` : ''}
                      </span>
                    </div>
                    {document.notes.length > 0 && (
                      <div className="mt-1 space-y-0.5">
                        {document.notes.slice(0, 3).map((note) => (
                          <div key={note} className="text-[0.62rem] text-[var(--text-muted)]">{note}</div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/50 p-4">
              <h4 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <Archive size={14} /> Record-keeping archive
              </h4>
              <ArchiveDestinationPanel
                value={archive}
                onChange={setArchive}
                files={files}
                compact
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={saveToArchive} disabled={archiveSaving || !archive.enabled || files.length === 0}>
                  {archiveSaving ? <Loader2 size={13} className="animate-spin" /> : <Archive size={13} />}
                  {archiveSaving ? 'Saving…' : 'Save source documents'}
                </Button>
                {files.length === 0 && <span className="text-[0.68rem] text-[var(--text-muted)]">Reopen with the original files to archive them.</span>}
              </div>
              {archiveMessage && (
                <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text-dim)]">
                  {archiveMessage}
                </div>
              )}
            </section>

            <div className="text-xs text-[var(--text-muted)]">
              Apply fills the invoice form with these values. Review every field, especially errors and low-confidence
              values, then save the invoice normally.
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
