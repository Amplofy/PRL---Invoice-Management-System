import { useRef } from 'react'
import {
  AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileText, Link2, Table2, Upload,
} from 'lucide-react'
import Button from '../ui/Button'
import EmptyState from '../ui/EmptyState'
import { Field, Select } from '../ui/Field'
import type { DeltaExportFormat, DeltaExportOptions } from '../../lib/deltaExport'
import type { QualityReport } from '../../lib/deltaQuality'
import type { LinkSource } from '../../lib/deltaLinks'

export interface PreviewGroup {
  name: string
  rowCount: number
  rows: Array<Record<string, unknown>>
  columns: string[]
  warnings?: string[]
  source?: string
  confidence?: number
  pageNumber?: number
  tableNumber?: number
  textPreview?: string
}

export interface PreviewDocument {
  pageCount: number
  pagesWithText: number
  pagesScanned: number[]
  pagesOcred: number[]
  tableCount: number
  textLength: number
  fields: Array<{ label: string; value: string; kind: string; confidence: number }>
}

export interface PreviewFile {
  fileName: string
  format: string
  groups: PreviewGroup[]
  document?: PreviewDocument
  rows?: Array<Record<string, unknown>>
  links?: LinkSource[]
}

const SOURCE_LABEL: Record<string, string> = {
  table: 'Vector table',
  text: 'Text table',
  ocr: 'OCR scan',
  lines: 'Line fallback',
  empty: 'No table',
  sheet: 'Worksheet',
  csv: 'CSV file',
}

function inferColumns(rows: Array<Record<string, unknown>>): string[] {
  const keys = new Set<string>()
  for (const row of rows.slice(0, 40)) {
    for (const key of Object.keys(row)) keys.add(key)
  }
  return [...keys]
}

function unitNoun(format: string, count: number): string {
  if (format === 'pdf') return count === 1 ? 'page' : 'pages'
  if (format === 'xlsx' || format === 'xls') return count === 1 ? 'sheet' : 'sheets'
  return count === 1 ? 'table' : 'tables'
}

export function InspectPanel({
  file, groupName, onGroup, onUse,
}: {
  file: PreviewFile
  groupName: string
  onGroup: (name: string) => void
  onUse: (name: string) => void
}) {
  const group = file.groups.find((item) => item.name === groupName) ?? file.groups[0] ?? null
  const columns = group?.columns.length ? group.columns : inferColumns(group?.rows ?? [])
  const shownColumns = columns.slice(0, 10)
  const shownRows = (group?.rows ?? []).slice(0, 8)
  const doc = file.document
  return (
    <div className="space-y-4">
      {file.format === 'pdf' && doc && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Pages', value: doc.pageCount },
              { label: 'Pages with text', value: doc.pagesWithText },
              { label: 'Tables found', value: doc.tableCount },
              { label: 'Characters', value: doc.textLength.toLocaleString() },
            ].map((card) => (
              <div key={card.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">{card.label}</div>
                <div className="mt-1 text-xl font-extrabold tabular-nums">{card.value}</div>
              </div>
            ))}
          </div>
          {doc.pagesScanned.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] px-3 py-2 text-xs text-[var(--warn)]">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              Page(s) {doc.pagesScanned.join(', ')} had little selectable text. {doc.pagesOcred.length > 0 ? `OCR read page(s) ${doc.pagesOcred.join(', ')}.` : 'Use the signed-in PDF service for OCR.'}
            </p>
          )}
          {doc.fields.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Information extracted from the document</div>
              <div className="flex flex-wrap gap-1.5">
                {doc.fields.map((field) => (
                  <span key={`${field.label}:${field.value}`} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs">
                    <b className="text-[var(--text-dim)]">{field.label}</b>
                    <span className="ml-1.5 font-semibold">{field.value}</span>
                    <span className="ml-1.5 text-[10px] text-[var(--text-muted)]">{Math.round(field.confidence * 100)}%</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {file.links && file.links.length > 0 && (
        <div className="rounded-xl border border-[rgba(14,116,144,0.3)] bg-[rgba(14,116,144,0.05)] p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Link2 size={13} className="text-[var(--accent)]" />
            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Linked data</span>
            {file.links.map((link) => (
              <span key={link.id} className="rounded-full border border-[rgba(14,116,144,0.3)] bg-[var(--bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                {link.label} · {link.columns.length} cols · {link.matched} matched
              </span>
            ))}
          </div>
          {file.rows && file.rows.length > 0 && (() => {
            const linkedColumns = file.links!.flatMap((link) => link.columns.map((column) => `${link.label} · ${column}`))
            const key = file.links![0]?.baseKey ?? ''
            return (
              <div className="table-container max-h-44 overflow-auto" tabIndex={0} aria-label="Linked data preview">
                <table className="data-table text-xs">
                  <thead><tr><th scope="col">{key || 'Key'}</th>{linkedColumns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                  <tbody>
                    {file.rows.slice(0, 5).map((row, index) => (
                      <tr key={index}>
                        <td className="font-semibold">{String(row[key] ?? '')}</td>
                        {linkedColumns.map((column) => <td key={column}>{String(row[column] ?? '')}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          })()}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[220px_1fr]">
        <div className="max-h-72 space-y-1 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2">
          {file.groups.map((item) => (
            <button
              key={item.name}
              type="button"
              onClick={() => onGroup(item.name)}
              className={`w-full rounded-lg px-2.5 py-2 text-left text-xs transition ${item.name === group?.name ? 'bg-[var(--surface-hover)] font-bold' : 'hover:bg-[var(--surface-hover)]'}`}
            >
              <span className="block truncate">{item.name}</span>
              <span className="mt-0.5 flex flex-wrap gap-1 text-[10px] font-normal text-[var(--text-muted)]">
                <span>{item.rowCount} rows</span>
                <span>·</span>
                <span>{item.columns.length} cols</span>
                {item.source && <span>· {SOURCE_LABEL[item.source] ?? item.source}</span>}
                {typeof item.confidence === 'number' && <span>· {Math.round(item.confidence * 100)}%</span>}
              </span>
            </button>
          ))}
        </div>
        <div className="min-w-0 space-y-3">
          {group ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-[11px] font-semibold">{group.name}</span>
                {group.source && <span className="rounded-full border border-[rgba(14,116,144,0.35)] bg-[rgba(14,116,144,0.08)] px-2 py-1 text-[11px] font-semibold text-[var(--accent)]">{SOURCE_LABEL[group.source] ?? group.source}</span>}
                {typeof group.confidence === 'number' && <span className={`rounded-full px-2 py-1 text-[11px] font-bold ${group.confidence < 0.6 ? 'bg-[rgba(245,158,11,0.12)] text-[var(--warn)]' : 'bg-[rgba(16,185,129,0.1)] text-[var(--accent-3)]'}`}>{Math.round(group.confidence * 100)}% confidence</span>}
                <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onUse(group.name)}>
                  <CheckCircle2 size={13} /> Use this table
                </Button>
              </div>
              {group.warnings?.length ? (
                <p className="rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] px-3 py-2 text-xs text-[var(--warn)]">{group.warnings.join(' ')}</p>
              ) : null}
              <div className="table-container max-h-80 overflow-auto" tabIndex={0} aria-label={`Preview of ${group.name}`}>
                <table className="data-table text-xs">
                  <thead>
                    <tr>
                      <th scope="col" className="w-8">#</th>
                      {shownColumns.map((column) => <th key={column} scope="col">{column}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.map((row, index) => (
                      <tr key={index}>
                        <td className="text-[var(--text-muted)]">{index + 1}</td>
                        {shownColumns.map((column) => <td key={column} className="cell-wrap">{String(row[column] ?? '')}</td>)}
                      </tr>
                    ))}
                    {shownRows.length === 0 && (
                      <tr><td colSpan={shownColumns.length + 1} className="py-6 text-center text-[var(--text-muted)]">No rows extracted from this group.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {columns.length > shownColumns.length && <p className="text-[11px] text-[var(--text-muted)]">Showing first {shownColumns.length} of {columns.length} columns. Export the pack for the full table.</p>}
              {group.textPreview && (
                <details>
                  <summary className="cursor-pointer text-xs font-semibold text-[var(--accent)]">Extracted text preview</summary>
                  <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-[11px] text-[var(--text-dim)]">{group.textPreview}</pre>
                </details>
              )}
            </>
          ) : (
            <EmptyState title="No groups" description="This file did not produce a readable table." icon={<Table2 size={26} />} />
          )}
        </div>
      </div>
    </div>
  )
}

export function LinkPanel({
  side, baseColumns, parsed, groupName, onGroup, baseKey, onBaseKey, linkKey, onLinkKey,
  columns, onColumns, label, onLabel, busy, onFile, preview,
}: {
  side: 'A' | 'B'
  baseColumns: string[]
  parsed: PreviewFile | null
  groupName: string
  onGroup: (name: string) => void
  baseKey: string
  onBaseKey: (value: string) => void
  linkKey: string
  onLinkKey: (value: string) => void
  columns: string[]
  onColumns: (columns: string[]) => void
  label: string
  onLabel: (value: string) => void
  busy: boolean
  onFile: (files: FileList | null) => void
  preview: { rows: Array<Record<string, unknown>>; columns: string[]; links: LinkSource[] } | null
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const group = parsed?.groups.find((item) => item.name === groupName) ?? parsed?.groups[0] ?? null
  const linkColumns = group?.columns ?? []
  const stats = preview?.links[0]
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold">Secondary source for file {side}</div>
            <div className="text-[11px] text-[var(--text-muted)]">Join extra columns onto {side} by a shared key. CSV, XLSX and PDF are supported.</div>
          </div>
          <input ref={inputRef} type="file" accept=".csv,.xlsx,.pdf" className="hidden" onChange={(event) => { onFile(event.target.files); event.target.value = '' }} />
          <Button variant="ghost" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
            <Upload size={13} /> {busy ? 'Reading…' : parsed ? 'Replace link file' : 'Choose link file'}
          </Button>
        </div>
        {parsed && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <FileSpreadsheet size={12} />
            <span className="font-semibold text-[var(--text)]">{parsed.fileName}</span>
            <span>{parsed.groups.length} {unitNoun(parsed.format, parsed.groups.length)}</span>
            {parsed.document && <span>{parsed.document.pageCount} pages · {parsed.document.tableCount} tables</span>}
          </div>
        )}
      </div>

      {parsed && group ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Table / page to link">
              <Select className="input" value={group.name} onChange={(event) => onGroup(event.target.value)}>
                {parsed.groups.map((item) => <option key={item.name} value={item.name}>{item.name} · {item.rowCount} rows</option>)}
              </Select>
            </Field>
            <Field label="Label in the comparison">
              <input className="input" value={label} onChange={(event) => onLabel(event.target.value)} placeholder="e.g. Tank dips" />
            </Field>
            <Field label={`Key in file ${side}`}>
              <Select className="input" value={baseKey} onChange={(event) => onBaseKey(event.target.value)}>
                <option value="">Select…</option>
                {baseColumns.map((column) => <option key={column} value={column}>{column}</option>)}
              </Select>
            </Field>
            <Field label="Key in link file">
              <Select className="input" value={linkKey} onChange={(event) => onLinkKey(event.target.value)}>
                <option value="">Select…</option>
                {linkColumns.map((column) => <option key={column} value={column}>{column}</option>)}
              </Select>
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1.5 block text-xs font-semibold text-[var(--text-dim)]">Columns to attach ({columns.length} selected)</legend>
            <div className="grid max-h-40 grid-cols-1 gap-1 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2 sm:grid-cols-2">
              {linkColumns.map((column) => (
                <label key={column} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-[var(--surface-hover)]">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                    checked={columns.includes(column)}
                    onChange={() => onColumns(columns.includes(column) ? columns.filter((item) => item !== column) : [...columns, column])}
                  />
                  <span className="truncate">{column}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {stats && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
              <b>{stats.matched}</b> of {stats.matched + stats.unmatched} rows in {side} will receive linked values.
              {stats.duplicateKeys > 0 && <span className="ml-1 text-[var(--warn)]">{stats.duplicateKeys} duplicate link key(s); the first match is used.</span>}
            </div>
          )}
          {preview && preview.rows.length > 0 && columns.length > 0 && (
            <div className="table-container max-h-48 overflow-auto" tabIndex={0} aria-label="Linked data preview">
              <table className="data-table text-xs">
                <thead><tr><th scope="col">{baseKey}</th>{columns.map((column) => <th key={column} scope="col">{label || 'Link'} · {column}</th>)}</tr></thead>
                <tbody>
                  {preview.rows.slice(0, 4).map((row, index) => (
                    <tr key={index}>
                      <td className="font-semibold">{String(row[baseKey] ?? '')}</td>
                      {columns.map((column) => <td key={column}>{String(row[`${label || parsed.fileName} · ${column}`] ?? '')}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <EmptyState title="No link file yet" description="Choose a CSV, XLSX or PDF to preview how its columns will join." icon={<Link2 size={26} />} />
      )}
    </div>
  )
}

export function ExportPanel({
  options, onChange, rowCount, visibleCount, quality,
}: {
  options: DeltaExportOptions
  onChange: (next: DeltaExportOptions) => void
  rowCount: number
  visibleCount: number
  quality: QualityReport | null
}) {
  const set = <K extends keyof DeltaExportOptions>(key: K, value: DeltaExportOptions[K]) => onChange({ ...options, [key]: value })
  const formats: Array<{ id: DeltaExportFormat; label: string; detail: string }> = [
    { id: 'xlsx', label: 'Excel workbook', detail: 'Multi-sheet: summary, detail, mapping, sources, quality, PDF preview.' },
    { id: 'csv', label: 'CSV detail', detail: 'Flat comparison detail for BI tools and reconciliation scripts.' },
    { id: 'json', label: 'JSON audit', detail: 'Full structured comparison, quality and extraction metadata.' },
    { id: 'pdf', label: 'PDF report', detail: 'Print-ready report; choose “Save as PDF” in the print dialog.' },
  ]
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-xs font-semibold text-[var(--text-dim)]">Format</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {formats.map((format) => (
            <button
              key={format.id}
              type="button"
              onClick={() => set('format', format.id)}
              className="rounded-xl border p-3 text-left transition"
              style={{ borderColor: options.format === format.id ? 'var(--accent)' : 'var(--border)', background: options.format === format.id ? 'rgba(14,116,144,0.07)' : 'var(--bg)' }}
            >
              <div className="flex items-center gap-2 text-sm font-bold">{format.id === 'pdf' ? <FileText size={14} /> : <Download size={14} />}{format.label}</div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">{format.detail}</div>
            </button>
          ))}
        </div>
      </div>
      <Field label="File name" hint="The extension is added automatically">
        <input className="input" value={options.filename} onChange={(event) => set('filename', event.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]" checked={options.includeAllRows} onChange={(event) => set('includeAllRows', event.target.checked)} />
          <span><b>All comparison rows</b><span className="mt-0.5 block text-[var(--text-muted)]">{rowCount} rows instead of the {visibleCount} filtered rows.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]" checked={options.includeSummary} onChange={(event) => set('includeSummary', event.target.checked)} />
          <span><b>Summary and cadence</b><span className="mt-0.5 block text-[var(--text-muted)]">Counts, match rate, quality score and review schedule.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]" checked={options.includeMapping} onChange={(event) => set('includeMapping', event.target.checked)} />
          <span><b>Column mapping</b><span className="mt-0.5 block text-[var(--text-muted)]">Pairs, confidence and comparison type.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]" checked={options.includeSources} onChange={(event) => set('includeSources', event.target.checked)} />
          <span><b>Sources and linked data</b><span className="mt-0.5 block text-[var(--text-muted)]">Files, groups, PDF fields, links and row counts.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]" checked={options.includeQuality} onChange={(event) => set('includeQuality', event.target.checked)} />
          <span><b>Quality checks</b><span className="mt-0.5 block text-[var(--text-muted)]">{quality ? `${quality.score}/100 · ${quality.checks.length} checks` : 'No quality report yet'}.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]" checked={options.includePdfPreview} onChange={(event) => set('includePdfPreview', event.target.checked)} />
          <span><b>PDF extraction preview</b><span className="mt-0.5 block text-[var(--text-muted)]">Page/table method, confidence and text snippet.</span></span>
        </label>
      </div>
      <p className="rounded-lg border border-[rgba(14,116,144,0.25)] bg-[rgba(14,116,144,0.06)] px-3 py-2 text-[11px] text-[var(--text-dim)]">
        <CheckCircle2 size={12} className="mr-1 inline" /> Exports include the exact values, normalised values, numeric/date deltas and row numbers so the comparison can be independently audited.
      </p>
    </div>
  )
}
