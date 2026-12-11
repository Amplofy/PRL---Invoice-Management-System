import JSZip from 'jszip'
import type { LocalPdfDocument } from './pdfLocal'
import { colLetter, dataRows, detectHeaderRow, type LocalParsedGroup } from './importParser'
import type { OcrProgress } from './ocr'

export interface ExtractedFile {
  fileName: string
  format: string
  groups: LocalParsedGroup[]
  notes: string[]
  document?: LocalPdfDocument
  textLength?: number
}

export const STUDIO_ACCEPT = '.csv,.tsv,.txt,.json,.xlsx,.xlsm,.pdf,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff,.html,.htm,.docx,.md'

const ROW_CAP = 20_000
const COL_CAP = 200
const HEADER_WORDS = new Set(
  ('invoice inv no number date amount total qty quantity value vendor supplier contract description ' +
    'item product rate price tax status name email phone address category type code id serial po ' +
    'remarks unit currency period month year debit credit balance account reference')
    .split(' ')
    .map((word) => word.replace(/[^a-z0-9]/g, '')),
)

type Cell = unknown
type Matrix = Cell[][]

function cellText(value: Cell): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  return String(value).replace(/\s+/g, ' ').trim()
}
function isBlank(value: Cell): boolean { return cellText(value) === '' }
function isBlankRow(row: Cell[]): boolean { return row.every(isBlank) }
function uniqueName(used: Set<string>, base: string): string {
  let name = base.trim() || 'Table'
  let index = 2
  while (used.has(name)) name = `${base} (${index++})`
  used.add(name)
  return name
}
function trimMatrix(matrix: Matrix): Matrix {
  const rows = matrix.filter((row) => !isBlankRow(row))
  if (rows.length === 0) return []
  let start = Infinity
  let end = -1
  for (const row of rows) row.forEach((cell, index) => { if (!isBlank(cell)) { start = Math.min(start, index); end = Math.max(end, index) } })
  if (end < start) return []
  return rows.map((row) => row.slice(start, end + 1))
}
function splitRegions(matrix: Matrix): Matrix[] {
  let start = 0
  let end = matrix.length
  while (start < end && isBlankRow(matrix[start]!)) start += 1
  while (end > start && isBlankRow(matrix[end - 1]!)) end -= 1
  const trimmed = matrix.slice(start, end)
  if (trimmed.length === 0) return []
  const runs: Array<{ start: number; end: number }> = []
  let runStart = -1
  for (let index = 0; index < trimmed.length; index += 1) {
    if (isBlankRow(trimmed[index]!)) {
      if (runStart >= 0) runs.push({ start: runStart, end: index })
      runStart = -1
    } else if (runStart < 0) runStart = index
  }
  if (runStart >= 0) runs.push({ start: runStart, end: trimmed.length })
  if (runs.length <= 1) return [trimMatrix(trimmed)]
  const regions: Matrix[] = []
  for (const run of runs) {
    const rows = trimMatrix(trimmed.slice(run.start, run.end))
    if (rows.length === 0) continue
    const active = new Set<number>()
    for (const row of rows) row.forEach((cell, index) => { if (!isBlank(cell)) active.add(index) })
    const sorted = [...active].sort((a, b) => a - b)
    let colStart = sorted[0] ?? 0
    let previous = colStart
    for (const col of sorted.slice(1)) {
      if (col - previous > 1) { regions.push(rows.map((row) => row.slice(colStart, previous + 1))); colStart = col }
      previous = col
    }
    if (sorted.length) regions.push(rows.map((row) => row.slice(colStart, previous + 1)))
  }
  return regions
}

function dataLikeRow(row: Cell[]): boolean {
  const values = row.map(cellText).filter(Boolean)
  if (values.length < 2) return false
  const numericOrDate = values.filter((value) =>
    /^[-(]?\s*(?:rs\.?|pkr|usd|inr)?\s*[\d,]+(?:\.\d+)?\s*\)?$/i.test(value) ||
    /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(?:[ T].*)?$/.test(value),
  ).length
  return numericOrDate >= Math.max(2, Math.ceil(values.length * 0.4))
}
function rowsFromMatrix(matrix: Matrix, headerRow: number | null, generic: boolean): Array<Record<string, unknown>> {
  if (generic) {
    const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
    const columns = Array.from({ length: width }, (_, index) => `Column ${colLetter(index)}`)
    return matrix.slice(0, ROW_CAP).map((row) => {
      const record: Record<string, unknown> = {}
      columns.forEach((column, index) => { record[column] = row[index] ?? '' })
      return record
    })
  }
  return dataRows(matrix, headerRow ?? 0).slice(0, ROW_CAP)
}
function groupFromMatrix(matrix: Matrix, name: string, source: LocalParsedGroup['source'], confidence = 0.96, extraWarnings: string[] = []): LocalParsedGroup | null {
  const trimmed = trimMatrix(matrix)
  if (trimmed.length === 0) return null
  const width = trimmed.reduce((max, row) => Math.max(max, row.length), 0)
  if (width === 0) return null
  const headerIdx = detectHeaderRow(trimmed, HEADER_WORDS)
  const generic = dataLikeRow(trimmed[0] ?? []) || trimmed.length === 1
  const rows = rowsFromMatrix(trimmed, headerIdx, generic)
  if (rows.length === 0) return null
  const columns = Object.keys(rows[0] ?? {})
  const defaultShape = {
    headerRow: generic ? null : headerIdx,
    dataStart: generic ? 0 : Math.min(trimmed.length, headerIdx + 1),
    startColumn: 0,
  }
  return {
    name,
    rowCount: rows.length,
    rows,
    columns,
    rawRows: trimmed.slice(0, ROW_CAP + 1),
    shape: defaultShape,
    defaultShape,
    warnings: [...(generic ? ['No clear header was found, so generic column names were used.'] : []), ...extraWarnings].filter(Boolean),
    source,
    confidence,
    textPreview: trimmed.slice(0, 6).map((row) => row.map(cellText).join('\t')).join('\n').slice(0, 900),
  }
}
function paragraphsFromText(text: string, name: string, source: LocalParsedGroup['source']): LocalParsedGroup | null {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const chunks = normalized
    .split(/\n{2,}/)
    .map((chunk) => chunk.split('\n').map((line) => line.trim()).filter(Boolean).join(' '))
    .map((chunk) => chunk.replace(/\s+/g, ' ').trim())
    .filter((chunk) => chunk.length >= 3)
  if (chunks.length === 0) return null
  const rows = chunks.map((chunk) => ({ Paragraph: chunk, Words: chunk.split(/\s+/).filter(Boolean).length }))
  return { name, rowCount: rows.length, rows, columns: ['Paragraph', 'Words'], source, confidence: 0.85, textPreview: chunks.join('\n').slice(0, 900) }
}
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  for (let index = 0; index < src.length; index += 1) {
    const ch = src[index]!
    if (quoted) {
      if (ch === '"') {
        if (src[index + 1] === '"') { value += '"'; index += 1 }
        else quoted = false
      } else value += ch
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === delimiter) { row.push(value); value = ''; continue }
    if (ch === '\n') { row.push(value); rows.push(row); row = []; value = ''; continue }
    if (ch === '\r') continue
    value += ch
  }
  if (value.length > 0 || row.length > 0) { row.push(value); rows.push(row) }
  return rows
}
function decodeText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  const text = new TextDecoder('utf-8').decode(buffer)
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

async function spreadsheetGroups(file: File): Promise<{ groups: LocalParsedGroup[]; notes: string[] }> {
  const ExcelJS = (await import('exceljs')).default
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await file.arrayBuffer())
  const groups: LocalParsedGroup[] = []
  const notes: string[] = []
  const used = new Set<string>()
  for (const sheet of workbook.worksheets) {
    const matrix: Matrix = []
    const lastRow = Math.min(sheet.rowCount, ROW_CAP + 1)
    const lastCol = Math.min(sheet.columnCount, COL_CAP)
    for (let rowNumber = 1; rowNumber <= lastRow; rowNumber += 1) {
      const row = sheet.getRow(rowNumber)
      const values: Cell[] = []
      for (let col = 1; col <= lastCol; col += 1) {
        const cell = row.getCell(col).value as Cell
        if (cell && typeof cell === 'object') {
          const shaped = cell as { richText?: Array<{ text: string }>; text?: string; result?: unknown }
          if (shaped.richText) values.push(shaped.richText.map((part) => part.text).join(''))
          else if (shaped.text !== undefined) values.push(shaped.text)
          else if ('result' in shaped) values.push(shaped.result ?? '')
          else values.push('')
        } else values.push(cell ?? '')
      }
      matrix.push(values)
    }
    const regions = splitRegions(matrix)
    if (regions.length === 0) { notes.push(`${sheet.name}: no data rows found.`); continue }
    regions.forEach((region, index) => {
      const base = regions.length > 1 ? `${sheet.name} · Table ${index + 1}` : sheet.name
      const group = groupFromMatrix(region, uniqueName(used, base), 'sheet', 0.99)
      if (group) groups.push(group)
    })
    if (sheet.rowCount > ROW_CAP || sheet.columnCount > COL_CAP) notes.push(`${sheet.name}: only the first ${ROW_CAP.toLocaleString()} rows and ${COL_CAP} columns were read.`)
  }
  return { groups, notes }
}

function jsonGroups(text: string, fileName: string): LocalParsedGroup[] {
  const parsed = JSON.parse(text) as unknown
  const groups: LocalParsedGroup[] = []
  const used = new Set<string>()
  const flatten = (value: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> => {
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) flatten(child, prefix ? `${prefix}.${key}` : key, out)
    } else out[prefix || 'Value'] = Array.isArray(value) ? JSON.stringify(value) : value
    return out
  }
  const addRows = (name: string, rows: Array<Record<string, unknown>>, source: LocalParsedGroup['source']) => {
    if (rows.length === 0) return
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    groups.push({ name: uniqueName(used, name), rowCount: rows.length, rows: rows.slice(0, ROW_CAP), columns, source, confidence: 0.98, textPreview: JSON.stringify(rows.slice(0, 3), null, 2).slice(0, 900) })
  }
  const walk = (value: unknown, name: string) => {
    if (Array.isArray(value)) {
      if (value.length === 0) return
      if (Array.isArray(value[0])) {
        const group = groupFromMatrix(value as Matrix, uniqueName(used, name), 'json', 0.98)
        if (group) groups.push(group)
      } else if (value.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
        addRows(name, value.map((item) => flatten(item)), 'json')
      } else {
        addRows(name, value.map((item, index) => ({ Row: index + 1, Value: item })), 'json')
      }
      return
    }
    if (value && typeof value === 'object') {
      const arrays = Object.entries(value as Record<string, unknown>).filter(([, child]) => Array.isArray(child))
      if (arrays.length > 0) for (const [key, child] of arrays) walk(child, `${name} · ${key}`)
      else addRows(name, [flatten(value)], 'json')
      return
    }
    addRows(name, [{ Value: value }], 'json')
  }
  walk(parsed, fileName.replace(/\.[^.]+$/, '') || 'JSON')
  if (groups.length === 0) throw new Error('JSON did not contain any rows or tables')
  return groups
}

function htmlGroups(text: string, fileName: string): LocalParsedGroup[] {
  const doc = new DOMParser().parseFromString(text, 'text/html')
  const groups: LocalParsedGroup[] = []
  const used = new Set<string>()
  const tables = [...doc.querySelectorAll('table')]
  tables.forEach((table, index) => {
    const matrix = [...(table as HTMLTableElement).rows].map((row) => [...row.cells].map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim() ?? ''))
    const base = tables.length > 1 ? `${fileName} · Table ${index + 1}` : fileName
    const group = groupFromMatrix(matrix, uniqueName(used, base), 'html', 0.9)
    if (group) groups.push(group)
  })
  const paragraphs = [...doc.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote, pre')]
    .map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter((value) => value.length >= 3)
  if (paragraphs.length > 0) {
    const rows = paragraphs.map((value) => ({ Paragraph: value, Words: value.split(/\s+/).length }))
    groups.push({ name: uniqueName(used, `${fileName} · paragraphs`), rowCount: rows.length, rows: rows.slice(0, ROW_CAP), columns: ['Paragraph', 'Words'], source: 'html', confidence: 0.88, textPreview: paragraphs.join('\n').slice(0, 900) })
  }
  return groups
}

function insideTable(node: Node): boolean {
  let current: Node | null = node.parentNode
  while (current) {
    if (current.nodeName.toLowerCase().endsWith('tbl')) return true
    current = current.parentNode
  }
  return false
}

async function docxGroups(file: File): Promise<{ groups: LocalParsedGroup[]; notes: string[] }> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const xml = await zip.file('word/document.xml')?.async('text')
  if (!xml) throw new Error('DOCX has no word/document.xml')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const groups: LocalParsedGroup[] = []
  const used = new Set<string>()
  const tables = [...doc.getElementsByTagName('w:tbl')]
  tables.forEach((table, index) => {
    const matrix: Matrix = [...table.getElementsByTagName('w:tr')].map((row) =>
      [...row.getElementsByTagName('w:tc')].map((cell) =>
        [...cell.getElementsByTagName('w:t')].map((node) => node.textContent ?? '').join('').replace(/\s+/g, ' ').trim(),
      ),
    )
    const base = tables.length > 1 ? `${file.name} · Table ${index + 1}` : file.name
    const group = groupFromMatrix(matrix, uniqueName(used, base), 'docx', 0.9)
    if (group) groups.push(group)
  })
  const paragraphs = [...doc.getElementsByTagName('w:p')]
    .filter((node) => !insideTable(node))
    .map((node) => [...node.getElementsByTagName('w:t')].map((part) => part.textContent ?? '').join('').replace(/\s+/g, ' ').trim())
    .filter((value) => value.length >= 3)
  if (paragraphs.length > 0) {
    const rows = paragraphs.map((value) => ({ Paragraph: value, Words: value.split(/\s+/).length }))
    groups.push({ name: uniqueName(used, `${file.name} · paragraphs`), rowCount: rows.length, rows: rows.slice(0, ROW_CAP), columns: ['Paragraph', 'Words'], source: 'docx', confidence: 0.9, textPreview: paragraphs.join('\n').slice(0, 900) })
  }
  return { groups, notes: groups.length ? [] : ['No readable tables or paragraphs were found in this DOCX.'] }
}

function markdownGroups(text: string, fileName: string): LocalParsedGroup[] {
  const groups: LocalParsedGroup[] = []
  const used = new Set<string>()
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const paragraphLines: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim()
    if (!line.includes('|') || index + 1 >= lines.length || !/^\|?\s*:?-{3,}/.test(lines[index + 1]!.trim())) {
      if (line) paragraphLines.push(line)
      continue
    }
    const tableLines: string[] = [line]
    let cursor = index + 1
    while (cursor < lines.length && lines[cursor]!.includes('|')) { tableLines.push(lines[cursor]!.trim()); cursor += 1 }
    index = cursor - 1
    const matrix = tableLines.filter((_, rowIndex) => rowIndex !== 1).map((row) => row.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()))
    const group = groupFromMatrix(matrix, uniqueName(used, `${fileName} · Table ${groups.length + 1}`), 'md', 0.9)
    if (group) groups.push(group)
  }
  if (paragraphLines.length > 0) {
    const rows = paragraphLines.map((value) => ({ Paragraph: value, Words: value.split(/\s+/).length }))
    groups.push({ name: uniqueName(used, `${fileName} · paragraphs`), rowCount: rows.length, rows: rows.slice(0, ROW_CAP), columns: ['Paragraph', 'Words'], source: 'md', confidence: 0.85, textPreview: paragraphLines.join('\n').slice(0, 900) })
  }
  return groups
}

async function textGroups(file: File): Promise<{ groups: LocalParsedGroup[]; notes: string[] }> {
  const text = decodeText(await file.arrayBuffer())
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.md')) return { groups: markdownGroups(text, file.name), notes: [] }
  const firstLines = text.split('\n').filter((line) => line.trim()).slice(0, 20)
  const tabRows = firstLines.filter((line) => line.split('\t').length >= 2).length
  const commaRows = firstLines.filter((line) => line.split(',').length >= 2).length
  const firstTab = (firstLines[0]?.split('\t').length ?? 1) >= 2
  const firstComma = (firstLines[0]?.split(',').length ?? 1) >= 2
  const delimiter = lower.endsWith('.tsv') || (tabRows >= 2 && firstTab) ? '\t' : commaRows >= 2 && firstComma ? ',' : null
  if (!delimiter) {
    const paragraphs = paragraphsFromText(text, file.name, 'text')
    return { groups: paragraphs ? [paragraphs] : [], notes: paragraphs ? [] : ['No readable text was found.'] }
  }
  const matrix = parseDelimited(text, delimiter)
  const regions = splitRegions(matrix)
  if (regions.length === 0) {
    const paragraphs = paragraphsFromText(text, file.name, 'text')
    return { groups: paragraphs ? [paragraphs] : [], notes: [] }
  }
  const groups: LocalParsedGroup[] = []
  const used = new Set<string>()
  regions.forEach((region, index) => {
    const base = regions.length > 1 ? `${file.name} · Table ${index + 1}` : file.name
    const group = groupFromMatrix(region, uniqueName(used, base), lower.endsWith('.csv') ? 'csv' : 'tsv', 0.96)
    if (group) groups.push(group)
  })
  return { groups, notes: [] }
}

export async function extractAnyFile(file: File, onProgress?: (progress: OcrProgress) => void): Promise<ExtractedFile> {
  const lower = file.name.toLowerCase()
  const notes: string[] = []
  let groups: LocalParsedGroup[] = []
  let format = lower.split('.').pop() || 'file'
  let document: LocalPdfDocument | undefined
  let textLength: number | undefined

  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    const { parseLocalPdf } = await import('./pdfLocal')
    const parsed = await parseLocalPdf(file, onProgress)
    groups = parsed.groups
    document = parsed.document
    textLength = parsed.document.textLength
    format = 'pdf'
    if (parsed.document.pagesOcred.length > 0) notes.push(`OCR read ${parsed.document.pagesOcred.length} scanned page(s).`)
  } else if (/\.(?:png|jpe?g|webp|bmp|tiff?)$/i.test(lower) || file.type.startsWith('image/')) {
    const { parseLocalImage } = await import('./pdfLocal')
    const parsed = await parseLocalImage(file, onProgress)
    groups = parsed.groups
    document = parsed.document
    textLength = parsed.document.textLength
    format = 'image'
    notes.push('OCR read the image locally. Verify extracted text before relying on it.')
  } else if (/\.(?:xlsx|xlsm)$/i.test(lower)) {
    const parsed = await spreadsheetGroups(file)
    groups = parsed.groups
    notes.push(...parsed.notes)
    format = 'xlsx'
  } else if (lower.endsWith('.json')) {
    groups = jsonGroups(await file.text(), file.name)
    format = 'json'
  } else if (/\.(?:html|htm)$/i.test(lower)) {
    groups = htmlGroups(await file.text(), file.name)
    format = 'html'
  } else if (lower.endsWith('.docx')) {
    const parsed = await docxGroups(file)
    groups = parsed.groups
    notes.push(...parsed.notes)
    format = 'docx'
  } else if (/\.(?:csv|tsv|txt|md)$/i.test(lower) || file.type.startsWith('text/')) {
    const parsed = await textGroups(file)
    groups = parsed.groups
    notes.push(...parsed.notes)
    format = lower.split('.').pop() || 'text'
  } else if (lower.endsWith('.xls')) {
    throw new Error('Legacy .xls is not supported. Save it as .xlsx or .csv and try again.')
  } else {
    throw new Error(`Unsupported format "${file.name}". Use CSV, TSV, XLSX, XLSM, JSON, TXT, MD, HTML, DOCX, PDF or an image.`)
  }

  const used = new Set<string>()
  groups = groups
    .filter((group) => group.rows.length > 0 || group.textPreview)
    .map((group) => ({ ...group, name: uniqueName(used, group.name), rowCount: group.rows.length }))
  if (groups.length === 0) throw new Error(`No readable tables or text were found in ${file.name}`)
  return { fileName: file.name, format, groups, notes, document, textLength }
}
