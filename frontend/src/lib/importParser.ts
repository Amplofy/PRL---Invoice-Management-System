import type { Worksheet } from 'exceljs'
import type { LocalPdfDocument, LocalPdfGroup } from './pdfLocal'
export type { LocalPdfDocument } from './pdfLocal'


export interface ParsedSheet {
  name: string
  rowCount: number
  matrix: unknown[][]
  hiddenCols: string[]
  truncated?: boolean
}

export interface ParsedWorkbook {
  sheets: ParsedSheet[]
}

export interface LocalParsedGroup {
  name: string
  rowCount: number
  rows: Record<string, unknown>[]
  columns: string[]
  warnings?: string[]
  source?: 'table' | 'text' | 'ocr' | 'lines' | 'empty' | 'sheet' | 'csv'
  confidence?: number
  pageNumber?: number
  tableNumber?: number
  textPreview?: string
  truncated?: boolean
}

export interface SourceColumn {
  key: string
  letter: string
  header: string
  hidden: boolean
  duplicate: boolean
  samples: unknown[]
}

export function colLetter(idx: number): string {
  let s = ''
  let n = idx
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s
    n = Math.floor(n / 26) - 1
  }
  return s
}

type ExcelCell = {
  value: unknown
}

function cellValue(cell: ExcelCell): unknown {
  const value = cell.value
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  }
  if (typeof value === 'object') {
    const shaped = value as { richText?: Array<{ text: string }>; text?: string; result?: unknown; error?: unknown }
    if (shaped.richText) return shaped.richText.map((part) => part.text).join('')
    if (shaped.text !== undefined) return shaped.text
    if ('result' in shaped) {
      const result = shaped.result
      if (result === null || result === undefined) return ''
      if (result instanceof Date) return result.toISOString().slice(0, 10)
      return result
    }
    if ('error' in shaped) return ''
  }
  return value
}

const MAX_ROWS = 50_000
const MAX_COLS = 200

function readSheetMatrix(sheet: Worksheet): { matrix: unknown[][]; truncated: boolean } {
  const matrix: unknown[][] = []
  const lastRow = Math.min(sheet.rowCount, MAX_ROWS)
  const lastCol = Math.min(sheet.columnCount, MAX_COLS)
  for (let rowNumber = 1; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const values: unknown[] = []
    for (let col = 1; col <= lastCol; col += 1) values.push(cellValue(row.getCell(col)))
    if (values.every((value) => String(value ?? '').trim() === '')) continue
    matrix.push(values)
  }
  return { matrix, truncated: sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLS }
}

export async function readWorkbook(file: File): Promise<ParsedWorkbook> {
  const buf = await file.arrayBuffer()
  if (isCsvFile(file)) {
    const text = decodeText(buf)
    const matrix = parseCsvMatrix(text).filter((row) => row.some((c) => String(c).trim() !== ''))
    return {
      sheets: [{ name: 'Sheet1', rowCount: matrix.length, matrix, hiddenCols: [] }],
    }
  }
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)
  const sheets: ParsedSheet[] = []
  for (const ws of wb.worksheets) {
    const { matrix, truncated } = readSheetMatrix(ws)
    const hidden: string[] = []
    for (let col = 1; col <= Math.min(ws.columnCount, MAX_COLS); col += 1) {
      if (ws.getColumn(col).hidden) hidden.push(colLetter(col - 1))
    }
    sheets.push({ name: ws.name, rowCount: matrix.length, matrix, hiddenCols: hidden, truncated })
  }
  return { sheets }
}

function isCsvFile(file: File): boolean {
  const n = file.name.toLowerCase()
  if (n.endsWith('.csv') || n.endsWith('.txt')) return true
  return file.type === 'text/csv' || file.type === 'text/plain'
}

function decodeText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf)
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf)
  }
  const text = new TextDecoder('utf-8').decode(buf)
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** Keep CSV cells as original strings so dates are not coerced through timezone. */
export function parseCsvMatrix(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ',') {
      row.push(cur)
      cur = ''
      continue
    }
    if (ch === '\n') {
      row.push(cur)
      rows.push(row)
      row = []
      cur = ''
      continue
    }
    if (ch === '\r') continue
    cur += ch
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur)
    rows.push(row)
  }
  return rows
}

export function detectHeaderRow(matrix: unknown[][], aliasSet: Set<string>): number {
  const scan = Math.min(10, matrix.length)
  let bestIdx = 0
  let bestScore = -1
  for (let r = 0; r < scan; r++) {
    const row = matrix[r] ?? []
    let nonEmpty = 0
    let aliasHits = 0
    for (const cell of row) {
      const s = String(cell ?? '').trim()
      if (!s) continue
      nonEmpty++
      const norm = s.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (aliasSet.has(norm)) aliasHits++
    }
    const score = aliasHits * 10 + nonEmpty / Math.max(1, row.length)
    if (score > bestScore) {
      bestScore = score
      bestIdx = r
    }
  }
  return bestIdx
}

export function buildColumns(
  matrix: unknown[][],
  headerRowIdx: number,
  hiddenLetters: string[],
): SourceColumn[] {
  const headerRow = matrix[headerRowIdx] ?? []
  const width = headerRow.length
  const seen = new Map<string, number>()
  const hiddenSet = new Set(hiddenLetters)
  const out: SourceColumn[] = []
  for (let c = 0; c < width; c++) {
    let header = String(headerRow[c] ?? '').trim()
    if (!header) header = `Column ${colLetter(c)}`
    const count = seen.get(header) ?? 0
    seen.set(header, count + 1)
    const key = count === 0 ? header : `${header}_${count + 1}`
    const samples: unknown[] = []
    for (let r = headerRowIdx + 1; r < matrix.length && samples.length < 3; r++) {
      const v = matrix[r]?.[c]
      if (v !== '' && v !== undefined && v !== null) samples.push(v)
    }
    out.push({
      key,
      letter: colLetter(c),
      header,
      hidden: hiddenSet.has(colLetter(c)),
      duplicate: count > 0,
      samples,
    })
  }
  return out
}

export function dataRows(matrix: unknown[][], headerRowIdx: number): Record<string, unknown>[] {
  const cols = matrix[headerRowIdx] ?? []
  const names: string[] = []
  const seen = new Map<string, number>()
  for (let c = 0; c < cols.length; c++) {
    const base = String(cols[c] ?? '').trim() || `Column ${colLetter(c)}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    names.push(n === 0 ? base : `${base}_${n + 1}`)
  }
  return matrix.slice(headerRowIdx + 1).map((row) => {
    const obj: Record<string, unknown> = {}
    names.forEach((name, c) => {
      obj[name] = row?.[c] ?? ''
    })
    return obj
  })
}

/** Browser-side CSV/XLSX/XLS parse used by demo mode (files never leave the device). */
export async function parseLocalGroups(file: File): Promise<{
  fileName: string
  format: 'csv' | 'xlsx' | 'pdf'
  groups: LocalPdfGroup[] | LocalParsedGroup[]
  document?: LocalPdfDocument
}> {
  const name = file.name
  const lower = name.toLowerCase()
  if (lower.endsWith('.pdf')) {
    const { parseLocalPdf } = await import('./pdfLocal')
    return parseLocalPdf(file)
  }
  const wb = await readWorkbook(file)
  const groups = wb.sheets
    .map((s) => {
      const headerRowIdx = detectHeaderRow(s.matrix, new Set())
      const rows = dataRows(s.matrix, headerRowIdx)
      return {
        name: s.name,
        rowCount: rows.length,
        rows,
        columns: rows.length > 0 ? Object.keys(rows[0]!) : [],
        warnings: s.truncated
          ? ['Only the first 50,000 rows and 200 columns were read.']
          : rows.length === 0
            ? ['This sheet is empty.']
            : undefined,
        source: 'sheet' as const,
        confidence: rows.length > 0 ? 0.99 : 0.2,
        truncated: s.truncated,
      }
    })
  if (groups.every((g) => g.rows.length === 0)) throw new Error('No readable rows found in the file')
  return {
    fileName: name,
    format: lower.endsWith('.csv') ? 'csv' : 'xlsx',
    groups,
  }
}
