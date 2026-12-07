import {
  downloadAnalysisWorkbook,
  type AnalysisColumn,
  type AnalysisSheet,
} from './analysisWorkbook'
import { toCSV } from './export'
import { printWhenReady } from './printWindow'
import type {
  ColumnPair,
  KeyCandidate,
  RowVerify,
  VerifyOutcome,
} from './deltaEngine'
import type { QualityReport } from './deltaQuality'
import type { LinkSource } from './deltaLinks'

export type DeltaExportFormat = 'xlsx' | 'csv' | 'json' | 'pdf'

export interface DeltaExportOptions {
  format: DeltaExportFormat
  filename: string
  includeAllRows: boolean
  includeSummary: boolean
  includeMapping: boolean
  includeSources: boolean
  includeQuality: boolean
  includePdfPreview: boolean
}

export interface DeltaExportSource {
  side: 'A' | 'B'
  fileName: string
  format: string
  rowCount: number
  columnCount: number
  groups: Array<{
    name: string
    rowCount: number
    columns: string[]
    source?: string
    confidence?: number
    pageNumber?: number
    tableNumber?: number
    textPreview?: string
    warnings?: string[]
  }>
  document?: {
    pageCount: number
    pagesWithText: number
    pagesScanned: number[]
    pagesOcred: number[]
    tableCount: number
    textLength: number
    fields: Array<{ label: string; value: string; kind: string; confidence: number }>
  }
  links: LinkSource[]
  /** Rows after linked columns were joined; used for the linked-data audit sheet. */
  linkedRows?: Array<Record<string, unknown>>
}

export interface DeltaExportModel {
  baseName: string
  compareName: string
  generatedAt: string
  cadence: string
  candidate: KeyCandidate
  pairs: ColumnPair[]
  outcome: VerifyOutcome
  quality: QualityReport
  sources: DeltaExportSource[]
  visibleRows: RowVerify[]
  notes?: string
}

const RESULT_LABEL = {
  match: 'Match',
  mismatch: 'Different',
  missing_in_compare: 'Only in A',
  missing_in_base: 'Only in B',
} as const

function numberText(value: number | null | undefined, digits = 2): number | '' {
  if (value === null || value === undefined || !Number.isFinite(value)) return ''
  return Math.round(value * 10 ** digits) / 10 ** digits
}

export function buildDetailRows(model: DeltaExportModel, rows: RowVerify[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const row of rows) {
    const baseRows = row.cells.length === 0 ? [undefined] : row.cells
    for (const cell of baseRows) {
      const pair = cell
        ? model.pairs.find(
            (candidate) =>
              candidate.baseCol === cell.column ||
              candidate.compareCol === cell.column ||
              `${candidate.baseCol} ↔ ${candidate.compareCol}` === cell.column,
          )
        : undefined
      out.push({
        Key: row.key,
        Result: RESULT_LABEL[row.status],
        Column: cell?.column ?? pair?.baseCol ?? '',
        'File A': cell?.baseValue ?? '',
        'File B': cell?.compareValue ?? '',
        'A normalised': cell?.baseNorm ?? '',
        'B normalised': cell?.compareNorm ?? '',
        Delta: cell?.type === 'number' ? numberText(cell.delta, 4) : '',
        'Delta %': cell?.type === 'number' ? numberText(cell.deltaPct, 3) : '',
        'Delta days': cell?.type === 'date' ? numberText(cell.deltaDays, 2) : '',
        'Unit note': cell?.unitNote ?? '',
        'A row': row.baseIdx >= 0 ? row.baseIdx + 1 : '',
        'B row': row.compareIdx !== null ? row.compareIdx + 1 : '',
        Reviewed: row.status === 'mismatch' ? 'No' : '',
      })
    }
  }
  return out
}

function summaryRows(model: DeltaExportModel): Array<Record<string, unknown>> {
  const s = model.outcome.summary
  return [
    { Metric: 'Generated at', Value: model.generatedAt },
    { Metric: 'Review cadence', Value: model.cadence },
    { Metric: 'File A', Value: model.baseName },
    { Metric: 'File B', Value: model.compareName },
    { Metric: 'Matching strategy', Value: model.candidate.strategy },
    { Metric: 'Key in A', Value: model.candidate.baseCols.join(' + ') || 'row position' },
    { Metric: 'Key in B', Value: model.candidate.compareCols.join(' + ') || 'row position' },
    { Metric: 'Rows in A', Value: s.totalRows },
    { Metric: 'Aligned rows', Value: `${s.matchedRows + s.mismatchRows}` },
    { Metric: 'Matching rows', Value: s.matchedRows },
    { Metric: 'Rows with deltas', Value: s.mismatchRows },
    { Metric: 'Only in A', Value: s.missingInCompare },
    { Metric: 'Only in B', Value: s.missingInBase },
    { Metric: 'Match rate', Value: `${Math.round(s.matchRate * 100)}%` },
    { Metric: 'Verified column pairs', Value: model.pairs.length },
    { Metric: 'Quality score', Value: `${model.quality.score} (${model.quality.grade})` },
    { Metric: 'Notes', Value: model.notes ?? '' },
  ]
}

function mappingRows(model: DeltaExportModel): Array<Record<string, unknown>> {
  return model.pairs.map((pair) => {
    const sample = model.outcome.rows
      .flatMap((row) => row.cells)
      .find(
        (cell) =>
          cell.column === pair.baseCol ||
          cell.column === pair.compareCol ||
          cell.column === `${pair.baseCol} ↔ ${pair.compareCol}`,
      )
    return {
      'File A column': pair.baseCol,
      'File B column': pair.compareCol,
      Confidence: pair.confidence,
      'Comparison type': sample?.type ?? '',
    }
  })
}

function sourceRows(model: DeltaExportModel): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = []
  for (const source of model.sources) {
    rows.push({
      Side: source.side,
      File: source.fileName,
      Format: source.format,
      Groups: source.groups.length,
      Rows: source.rowCount,
      Columns: source.columnCount,
      'Linked files': source.links.map((link) => `${link.label} (${link.matched} matched)`).join(' · '),
      'PDF pages': source.document?.pageCount ?? '',
      'PDF tables': source.document?.tableCount ?? '',
      'Scanned pages': source.document?.pagesScanned.join(', ') ?? '',
      'OCR pages': source.document?.pagesOcred.join(', ') ?? '',
      'Detected fields': source.document?.fields.map((field) => `${field.label}: ${field.value}`).join(' · ') ?? '',
    })
  }
  return rows
}

function previewRows(model: DeltaExportModel): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = []
  for (const source of model.sources) {
    for (const group of source.groups) {
      rows.push({
        Side: source.side,
        File: source.fileName,
        Group: group.name,
        Page: group.pageNumber ?? '',
        Table: group.tableNumber ?? '',
        Method: group.source ?? '',
        Confidence: group.confidence !== undefined ? `${Math.round(group.confidence * 100)}%` : '',
        Rows: group.rowCount,
        Columns: group.columns.join(' · '),
        Warnings: (group.warnings ?? []).join(' '),
        'Text preview': group.textPreview ?? '',
      })
    }
  }
  return rows
}

function qualityRows(model: DeltaExportModel): Array<Record<string, unknown>> {
  return model.quality.checks.map((check) => ({
    Check: check.label,
    Status: check.status,
    Score: check.score,
    Detail: check.detail,
  }))
}

function column(key: string, header: string, kind?: AnalysisColumn['kind']): AnalysisColumn {
  return { key, header, kind }
}

export function buildExportSheets(model: DeltaExportModel, options: DeltaExportOptions): AnalysisSheet[] {
  const rows = options.includeAllRows ? model.outcome.rows : model.visibleRows
  const detail = buildDetailRows(model, rows)
  const sheets: AnalysisSheet[] = []
  if (options.includeSummary) {
    sheets.push({
      name: 'Summary',
      title: 'Delta comparison summary',
      subtitle: `${model.baseName} vs ${model.compareName}`,
      columns: [column('Metric', 'Metric'), column('Value', 'Value')],
      rows: summaryRows(model),
    })
  }
  sheets.push({
    name: 'Comparison detail',
    title: 'Comparison detail',
    subtitle: `${rows.length} compared row(s), ${detail.length} value row(s)`,
    columns: [
      column('Key', 'Key'),
      column('Result', 'Result'),
      column('Column', 'Column'),
      column('File A', 'File A'),
      column('File B', 'File B'),
      column('A normalised', 'A normalised'),
      column('B normalised', 'B normalised'),
      column('Delta', 'Delta', 'n'),
      column('Delta %', 'Delta %', 'pct'),
      column('Delta days', 'Delta days', 'n'),
      column('Unit note', 'Unit note'),
      column('A row', 'A row', 'int'),
      column('B row', 'B row', 'int'),
      column('Reviewed', 'Reviewed'),
    ],
    rows: detail,
  })
  if (options.includeMapping) {
    sheets.push({
      name: 'Mapping',
      title: 'Column mapping',
      columns: [
        column('File A column', 'File A column'),
        column('File B column', 'File B column'),
        column('Confidence', 'Confidence'),
        column('Comparison type', 'Comparison type'),
      ],
      rows: mappingRows(model),
    })
  }
  if (options.includeSources) {
    const linked = model.sources.filter((source) => source.linkedRows?.length && source.links.length > 0)
    if (linked.length > 0) {
      const linkedColumns: Array<{ key: string; header: string }> = []
      const seenColumns = new Set<string>()
      for (const source of linked) {
        for (const link of source.links) {
          for (const columnName of link.columns) {
            const key = `${link.label} · ${columnName}`
            if (!seenColumns.has(key)) {
              seenColumns.add(key)
              linkedColumns.push({ key, header: key })
            }
          }
        }
      }
      sheets.push({
        name: 'Linked data',
        title: 'Linked data audit',
        subtitle: 'Values joined from secondary sources by their shared key',
        columns: [
          column('Side', 'Side'),
          column('Key', 'Key'),
          ...linkedColumns.map((item) => column(item.key, item.header)),
        ],
        rows: linked.flatMap((source) =>
          (source.linkedRows ?? []).map((row) => ({
            Side: source.side,
            Key: String(row[source.links[0]?.baseKey ?? ''] ?? ''),
            ...Object.fromEntries(linkedColumns.map((item) => [item.key, row[item.key] ?? ''])),
          })),
        ),
      })
    }
    sheets.push({
      name: 'Sources',
      title: 'Source files and links',
      columns: [
        column('Side', 'Side'),
        column('File', 'File'),
        column('Format', 'Format'),
        column('Groups', 'Groups', 'int'),
        column('Rows', 'Rows', 'int'),
        column('Columns', 'Columns', 'int'),
        column('Linked files', 'Linked files'),
        column('PDF pages', 'PDF pages', 'int'),
        column('PDF tables', 'PDF tables', 'int'),
        column('Scanned pages', 'Scanned pages'),
        column('OCR pages', 'OCR pages'),
        column('Detected fields', 'Detected fields'),
      ],
      rows: sourceRows(model),
    })
  }
  if (options.includePdfPreview) {
    sheets.push({
      name: 'PDF extraction',
      title: 'PDF extraction preview',
      subtitle: 'What was detected page by page and table by table',
      columns: [
        column('Side', 'Side'),
        column('File', 'File'),
        column('Group', 'Group'),
        column('Page', 'Page', 'int'),
        column('Table', 'Table', 'int'),
        column('Method', 'Method'),
        column('Confidence', 'Confidence'),
        column('Rows', 'Rows', 'int'),
        column('Columns', 'Columns'),
        column('Warnings', 'Warnings'),
        column('Text preview', 'Text preview'),
      ],
      rows: previewRows(model),
    })
  }
  if (options.includeQuality) {
    sheets.push({
      name: 'Quality',
      title: `Data quality — ${model.quality.score}/100 (${model.quality.grade})`,
      columns: [
        column('Check', 'Check'),
        column('Status', 'Status'),
        column('Score', 'Score', 'int'),
        column('Detail', 'Detail'),
      ],
      rows: qualityRows(model),
    })
  }
  return sheets
}

function safeName(name: string): string {
  return name.replace(/\.(xlsx|csv|json|pdf)$/i, '').replace(/[^\w.-]+/g, '-').slice(0, 60) || 'delta-report'
}

function downloadBlob(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function linkedReport(model: DeltaExportModel): string {
  const linked = model.sources.filter((source) => source.linkedRows?.length && source.links.length > 0)
  if (linked.length === 0) return ''
  const columns: string[] = []
  for (const source of linked) {
    for (const link of source.links) {
      for (const name of link.columns) {
        const columnName = `${link.label} · ${name}`
        if (!columns.includes(columnName)) columns.push(columnName)
      }
    }
  }
  const rows = linked.flatMap((source) =>
    (source.linkedRows ?? []).map((row) => ({
      side: source.side,
      key: String(row[source.links[0]?.baseKey ?? ''] ?? ''),
      values: columns.map((columnName) => String(row[columnName] ?? '')),
    })),
  )
  return `<h2>Linked data</h2><table><thead><tr><th>Side</th><th>Key</th>${columns.map((columnName) => `<th>${escapeHtml(columnName)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr><td>${row.side}</td><td>${escapeHtml(row.key)}</td>${row.values.map((value) => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}

function printableReport(model: DeltaExportModel, options: DeltaExportOptions): string {
  const rows = options.includeAllRows ? model.outcome.rows : model.visibleRows
  const detail = buildDetailRows(model, rows)
  const summary = summaryRows(model)
  const checks = model.quality.checks
  const detailHead = detail[0] ? Object.keys(detail[0]) : []
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(options.filename)}</title>
<style>
  :root { color-scheme: light; }
  body { font-family: Inter, "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 32px; }
  h1 { font-size: 24px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 28px 0 8px; border-bottom: 1px solid #d8e0ea; padding-bottom: 6px; }
  .sub { color: #5b6b7a; font-size: 12px; }
  .pill { display: inline-block; border: 1px solid #cbd5e1; border-radius: 999px; padding: 2px 8px; margin-right: 6px; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; font-size: 9px; }
  th { background: #eef3f7; text-align: left; text-transform: uppercase; letter-spacing: .04em; font-size: 8px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 4px 5px; vertical-align: top; }
  .ok { color: #0b6e4f; font-weight: 700; }
  .warn { color: #a16207; font-weight: 700; }
  .fail { color: #b91c1c; font-weight: 700; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 8px; }
  .card { border: 1px solid #d8e0ea; border-radius: 8px; padding: 8px; }
  .card b { display: block; font-size: 18px; }
  @media print { body { margin: 12mm; } h2 { page-break-after: avoid; } tr { page-break-inside: avoid; } }
</style></head><body>
<h1>Delta Analyst — comparison report</h1>
<div class="sub">${escapeHtml(model.baseName)} vs ${escapeHtml(model.compareName)} · generated ${escapeHtml(model.generatedAt)}</div>
<div style="margin-top:10px">
  <span class="pill">Quality ${model.quality.score}/100 (${model.quality.grade})</span>
  <span class="pill">${escapeHtml(model.candidate.strategy)} match</span>
  <span class="pill">${model.pairs.length} column pairs</span>
  <span class="pill">${escapeHtml(model.cadence)}</span>
</div>
<h2>Summary</h2>
<table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody>
${summary.map((row) => `<tr><td>${escapeHtml(row.Metric)}</td><td>${escapeHtml(row.Value)}</td></tr>`).join('')}
</tbody></table>
<h2>Quality checks</h2>
<table><thead><tr><th>Check</th><th>Status</th><th>Score</th><th>Detail</th></tr></thead><tbody>
${checks.map((check) => `<tr><td>${escapeHtml(check.label)}</td><td class="${check.status}">${escapeHtml(check.status)}</td><td>${check.score}</td><td>${escapeHtml(check.detail)}</td></tr>`).join('')}
</tbody></table>
${options.includeMapping ? `<h2>Column mapping</h2><table><thead><tr><th>File A</th><th>File B</th><th>Confidence</th></tr></thead><tbody>${model.pairs.map((pair) => `<tr><td>${escapeHtml(pair.baseCol)}</td><td>${escapeHtml(pair.compareCol)}</td><td>${escapeHtml(pair.confidence)}</td></tr>`).join('')}</tbody></table>` : ''}
${options.includeSources ? `<h2>Sources</h2><table><thead><tr><th>Side</th><th>File</th><th>Format</th><th>Rows</th><th>Links / fields</th></tr></thead><tbody>${model.sources.map((source) => `<tr><td>${source.side}</td><td>${escapeHtml(source.fileName)}</td><td>${escapeHtml(source.format)}</td><td>${source.rowCount}</td><td>${escapeHtml([...source.links.map((link) => link.label), ...(source.document?.fields ?? []).map((field) => `${field.label}: ${field.value}`)].join(' · '))}</td></tr>`).join('')}</tbody></table>` : ''}
${options.includeSources ? linkedReport(model) : ''}
<h2>Comparison detail</h2>
<table><thead><tr>${detailHead.map((key) => `<th>${escapeHtml(key)}</th>`).join('')}</tr></thead><tbody>
${detail.map((row) => `<tr>${detailHead.map((key) => `<td>${escapeHtml(row[key])}</td>`).join('')}</tr>`).join('')}
</tbody></table>
</body></html>`
}

function printReport(model: DeltaExportModel, options: DeltaExportOptions): boolean {
  const html = printableReport(model, options)
  const win = window.open('', '_blank', 'width=1100,height=800')
  if (!win) return false
  win.opener = null
  win.document.open()
  win.document.write(html)
  win.document.close()
  printWhenReady(win)
  return true
}

export async function exportDelta(model: DeltaExportModel, options: DeltaExportOptions): Promise<boolean> {
  const base = safeName(options.filename)
  if (options.format === 'xlsx') {
    const filename = `${base}.xlsx`
    await downloadAnalysisWorkbook(
      filename,
      buildExportSheets(model, options),
      {
        title: 'Delta Analyst',
        subtitle: `${model.baseName} vs ${model.compareName}`,
        filters: [
          { label: 'Generated', value: model.generatedAt },
          { label: 'Quality', value: `${model.quality.score}/100 (${model.quality.grade})` },
          { label: 'Rows', value: String(options.includeAllRows ? model.outcome.rows.length : model.visibleRows.length) },
        ],
      },
    )
    return true
  }
  if (options.format === 'csv') {
    const rows = buildDetailRows(model, options.includeAllRows ? model.outcome.rows : model.visibleRows)
    downloadBlob(`${base}.csv`, toCSV(rows), 'text/csv;charset=utf-8')
    return true
  }
  if (options.format === 'json') {
    const payload = {
      meta: {
        generatedAt: model.generatedAt,
        cadence: model.cadence,
        baseName: model.baseName,
        compareName: model.compareName,
        candidate: model.candidate,
        options,
      },
      summary: model.outcome.summary,
      quality: model.quality,
      mapping: options.includeMapping ? mappingRows(model) : undefined,
      sources: options.includeSources
        ? model.sources.map((source) => ({
            side: source.side,
            fileName: source.fileName,
            format: source.format,
            rowCount: source.rowCount,
            columnCount: source.columnCount,
            groups: source.groups,
            document: source.document,
            links: source.links,
            linkedRows: source.linkedRows,
          }))
        : undefined,
      rows: options.includeAllRows ? model.outcome.rows : model.visibleRows,
      detail: buildDetailRows(model, options.includeAllRows ? model.outcome.rows : model.visibleRows),
    }
    downloadBlob(`${base}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8')
    return true
  }
  return printReport(model, options)
}
