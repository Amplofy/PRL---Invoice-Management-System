import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  buildColumns,
  dataRows,
  detectHeaderRow,
  type LocalParsedGroup,
} from './importParser'

export interface LocalPdfField {
  label: string
  value: string
  kind: 'id' | 'date' | 'amount' | 'text'
  confidence: number
}

export interface LocalPdfDocument {
  pageCount: number
  pagesWithText: number
  pagesScanned: number[]
  pagesOcred: number[]
  tableCount: number
  textLength: number
  fields: LocalPdfField[]
}

export interface LocalPdfGroup extends LocalParsedGroup {
  source: 'table' | 'text' | 'lines' | 'empty'
  confidence: number
  pageNumber: number
  tableNumber?: number
  textPreview?: string
}

export interface LocalPdfResult {
  fileName: string
  format: 'pdf'
  groups: LocalPdfGroup[]
  document: LocalPdfDocument
}

type TextItemLike = {
  str: string
  transform: number[]
  width: number
  height: number
}

type TextLine = {
  y: number
  height: number
  items: TextItemLike[]
  cells: string[]
}

const HEADER_ALIASES = new Set(
  (
    'invoice inv no number date amount total qty quantity value vendor supplier surveyor contract po ' +
    'description desc item product rate price tax ntn remarks status tanker trip volume temperature dip'
  )
    .split(' ')
    .map((s) => s.replace(/[^a-z0-9]/g, '')),
)

function median(values: number[]): number {
  if (values.length === 0) return 10
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 10
}

function lineCells(items: TextItemLike[]): string[] {
  if (items.length === 0) return []
  const sorted = [...items].sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0))
  const heights = sorted.map((item) => Math.abs(item.height || 10))
  const gapLimit = Math.max(4.5, median(heights) * 0.55)
  const cells: string[] = []
  let current = ''
  let previousEnd = Number.NEGATIVE_INFINITY
  for (const item of sorted) {
    const text = item.str.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const x = item.transform[4] ?? 0
    const width = Math.max(0, item.width || 0)
    const gap = x - previousEnd
    if (current && gap > gapLimit) {
      cells.push(current)
      current = text
    } else {
      current = current ? `${current} ${text}` : text
    }
    previousEnd = x + width
  }
  if (current) cells.push(current)
  return cells
}

function groupLines(items: TextItemLike[]): TextLine[] {
  if (items.length === 0) return []
  const heights = items.map((item) => Math.abs(item.height || 10))
  const tolerance = Math.max(2, median(heights) * 0.4)
  const buckets: Array<{ y: number; items: TextItemLike[] }> = []
  for (const item of items) {
    const y = item.transform[5] ?? 0
    const bucket = buckets.find((b) => Math.abs(b.y - y) <= tolerance)
    if (bucket) bucket.items.push(item)
    else buckets.push({ y, items: [item] })
  }
  buckets.sort((a, b) => b.y - a.y)
  return buckets
    .map((bucket) => ({
      y: bucket.y,
      height: median(bucket.items.map((item) => Math.abs(item.height || 10))),
      items: bucket.items,
      cells: lineCells(bucket.items),
    }))
    .filter((line) => line.cells.length > 0)
}

function splitBlocks(lines: TextLine[]): TextLine[][] {
  if (lines.length === 0) return []
  const gapLimit = Math.max(20, median(lines.map((line) => line.height)) * 2.4)
  const blocks: TextLine[][] = []
  let current: TextLine[] = []
  for (const line of lines) {
    const previous = current[current.length - 1]
    if (previous && previous.y - line.y > gapLimit) {
      if (current.length > 0) blocks.push(current)
      current = []
    }
    current.push(line)
  }
  if (current.length > 0) blocks.push(current)
  return blocks.filter((block) => block.length >= 2 && Math.max(...block.map((line) => line.cells.length)) >= 2)
}

function confidenceFor(rows: number, cols: number, hasKnownHeader: boolean, warnings: string[]): number {
  const base = 0.48 + (hasKnownHeader ? 0.14 : 0) + Math.min(rows / 30, 0.2) + Math.min(cols / 10, 0.12)
  const value = base - (warnings.length > 0 ? 0.08 : 0)
  return Math.round(Math.min(0.97, Math.max(0.15, value)) * 100) / 100
}

function tableFromBlock(block: TextLine[]): { rows: Record<string, unknown>[]; columns: string[]; confidence: number; warnings: string[] } | null {
  const width = Math.max(...block.map((line) => line.cells.length))
  if (width < 2) return null
  const matrix = block.map((line) => {
    const cells = [...line.cells]
    while (cells.length < width) cells.push('')
    return cells
  })
  const headerIdx = detectHeaderRow(matrix, HEADER_ALIASES)
  const headerCells = matrix[headerIdx] ?? []
  const known = headerCells.some((cell) => HEADER_ALIASES.has(String(cell).toLowerCase().replace(/[^a-z0-9]/g, '')))
  const rows = dataRows(matrix, headerIdx)
  if (rows.length === 0) return null
  const columns = buildColumns(matrix, headerIdx, []).map((column) => column.key)
  const warnings: string[] = []
  if (!known) warnings.push('Header row was inferred; check the column names.')
  if (columns.length < 3) warnings.push('Only a few columns were detected on this table.')
  return {
    rows,
    columns,
    confidence: confidenceFor(rows.length, columns.length, known, warnings),
    warnings,
  }
}

const FIELD_RULES: Array<{ label: string; kind: LocalPdfField['kind']; test: RegExp }> = [
  { label: 'Invoice no', kind: 'id', test: /invoice\s*(?:no\.?|number|num|#|id)(?=\s|[:#-]|$)/i },
  { label: 'Invoice date', kind: 'date', test: /(?:invoice\s*)?date/i },
  { label: 'Service period', kind: 'date', test: /(?:service|period|month)\b/i },
  { label: 'Contract / PO', kind: 'id', test: /(?:contract|agreement|purchase\s*order|\bpo\b)/i },
  { label: 'Vendor / surveyor', kind: 'text', test: /(?:vendor|supplier|surveyor|contractor|party)/i },
  { label: 'Amount', kind: 'amount', test: /(?:grand\s*total|total\s*amount|amount\s*due|total|amount|value)/i },
  { label: 'Tax / NTN', kind: 'text', test: /(?:tax|ntn|gst)/i },
]

function extractFields(text: string): LocalPdfField[] {
  const out: LocalPdfField[] = []
  const seen = new Set<string>()
  const push = (field: LocalPdfField) => {
    const value = field.value.replace(/\s+/g, ' ').trim()
    const key = field.label.toLowerCase()
    if (!value || seen.has(key)) return
    if (/^(?:page\b|amount|date|qty|quantity|description|invoice\s*no\.?)$/i.test(value)) return
    seen.add(key)
    out.push({ ...field, value: value.slice(0, 160) })
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.length > 220) continue
    const kv = line.match(/^([A-Za-z][A-Za-z0-9 /&()#._-]{2,42})\s*[:-]\s*(.+)$/)
    if (!kv) continue
    if (/page\b/i.test(kv[1]!) || /^tax\s*invoice$/i.test(kv[1]!.trim())) continue
    const rule = FIELD_RULES.find((r) => r.test.test(kv[1]!))
    if (rule) push({ label: rule.label, kind: rule.kind, value: kv[2]!, confidence: 0.9 })
  }
  return out.slice(0, 12)
}

export async function parseLocalPdf(file: File): Promise<LocalPdfResult> {
  const buffer = await file.arrayBuffer()
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer) })
  const pdf = await task.promise

  try {
    const groups: LocalPdfGroup[] = []
    const scannedPages: number[] = []
    const allText: string[] = []
    let pagesWithText = 0

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const items: TextItemLike[] = content.items.flatMap((item) => {
        if (!('str' in item) || !item.str.trim()) return []
        return [{
          str: item.str,
          transform: item.transform,
          width: item.width ?? 0,
          height: item.height ?? 10,
        }]
      })
      const lines = groupLines(items)
      const pageText = lines.map((line) => line.cells.join('\t')).join('\n')
      if (pageText.trim()) {
        pagesWithText += 1
        allText.push(pageText)
      } else {
        scannedPages.push(pageNumber)
      }

      const blocks = splitBlocks(lines)
      if (blocks.length === 0) {
        groups.push({
          name: `Page ${pageNumber}`,
          rowCount: 0,
          rows: [],
          columns: [],
          warnings: [
            pageText.trim()
              ? 'No table structure found on this page.'
              : 'No selectable text on this page. It may be a scan; use the signed-in PDF service for OCR.',
          ],
          source: 'empty',
          confidence: 0.1,
          pageNumber,
          textPreview: pageText.slice(0, 600),
        })
        continue
      }

      blocks.forEach((block, index) => {
        const table = tableFromBlock(block)
        const preview = block.map((line) => line.cells.join('\t')).join('\n').slice(0, 600)
        if (!table) {
          groups.push({
            name: blocks.length > 1 ? `Page ${pageNumber} · table ${index + 1}` : `Page ${pageNumber}`,
            rowCount: 0,
            rows: [],
            columns: [],
            warnings: ['No readable rows found in this table block.'],
            source: 'lines',
            confidence: 0.2,
            pageNumber,
            tableNumber: blocks.length > 1 ? index + 1 : undefined,
            textPreview: preview,
          })
          return
        }
        groups.push({
          name: blocks.length > 1 ? `Page ${pageNumber} · table ${index + 1}` : `Page ${pageNumber}`,
          rowCount: table.rows.length,
          rows: table.rows,
          columns: table.columns,
          warnings: table.warnings.length ? table.warnings : undefined,
          source: 'table',
          confidence: table.confidence,
          pageNumber,
          tableNumber: blocks.length > 1 ? index + 1 : undefined,
          textPreview: preview,
        })
      })
    }

    const text = allText.join('\n')
    return {
      fileName: file.name,
      format: 'pdf',
      groups,
      document: {
        pageCount: pdf.numPages,
        pagesWithText,
        pagesScanned: scannedPages,
        pagesOcred: [],
        tableCount: groups.filter((group) => group.rows.length > 0).length,
        textLength: text.replace(/\s+/g, ' ').trim().length,
        fields: extractFields(text),
      },
    }
  } finally {
    await task.destroy()
  }
}
