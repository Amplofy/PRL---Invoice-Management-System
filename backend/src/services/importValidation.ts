import { createHash } from 'node:crypto'
import path from 'node:path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { HttpError } from '../middleware/error.js'
import { parseFileGroups, type ParsedGroup } from './parse.js'

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024
const MAX_CSV_ROWS = 100_000
const MAX_COLUMNS = 200
const MAX_CELL_CHARS = 32_000
const MAX_ZIP_ENTRIES = 250
const MAX_UNCOMPRESSED_BYTES = 120 * 1024 * 1024
const MAX_COMPRESSION_RATIO = 120
const MAX_FOLDER_DEPTH = 8

const ALLOWED_EXTENSIONS = new Set(['.csv', '.xlsx', '.pdf'])
const DANGEROUS_ZIP_ENTRIES = [
  /(^|\/)vbaProject\.bin$/i,
  /(^|\/)xl\/embeddings\//i,
  /(^|\/)xl\/externalLinks\//i,
  /(^|\/)xl\/activeX\//i,
  /(^|\/)xl\/ctrlProps\//i,
  /(^|\/)xl\/macrosheets\//i,
  /(^|\/)customUI\//i,
  /(^|\/)docProps\/custom\.xml$/i,
]

export type ImportFileFormat = 'csv' | 'xlsx' | 'pdf'
export type ValidationStatus = 'pass' | 'warn' | 'fail'

export interface ImportFileCheck {
  id: string
  label: string
  status: ValidationStatus
  detail: string
}

export interface ImportFileValidation {
  fileName: string
  originalName: string
  format: ImportFileFormat
  mimeType: string
  sizeBytes: number
  checksumSha256: string
  rowCount: number
  columnCount: number
  groups: Array<{
    name: string
    rowCount: number
    columnCount: number
    source?: string
    confidence?: number
    pageNumber?: number
    tableNumber?: number
    warnings?: string[]
  }>
  checks: ImportFileCheck[]
  warnings: string[]
}

function reject(message: string): never {
  throw new HttpError(422, message)
}

export function sanitizeImportFileName(name: string): string {
  const base = path.basename(String(name ?? '').replace(/\\/g, '/')).normalize('NFKC')
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
  if (!cleaned || cleaned === '.' || cleaned === '..') reject('The file name is not valid.')
  return cleaned
}

export function sanitizeFolderName(name: string): string {
  const cleaned = String(name ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || cleaned.length > 80) reject('Folder names must be between 1 and 80 characters.')
  if (cleaned === '.' || cleaned === '..' || cleaned.includes('..')) reject('Folder names cannot contain parent-directory references.')
  return cleaned
}

export function assertFolderDepth(pathValue: string): void {
  if (pathValue.split('/').filter(Boolean).length > MAX_FOLDER_DEPTH) {
    reject(`Folders can be nested at most ${MAX_FOLDER_DEPTH} levels deep.`)
  }
}

function check(id: string, label: string, status: ValidationStatus, detail: string): ImportFileCheck {
  return { id, label, status, detail }
}

function decodeText(buffer: Buffer): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    reject('The file is not valid UTF-8 text. Save it as UTF-8 CSV and try again.')
  }
  if (text.includes('\u0000')) reject('The file contains binary data and is not a valid CSV.')
  if (/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
    reject('The file contains control characters and is not a valid CSV.')
  }
  return text
}

function formulaLike(value: unknown): boolean {
  const text = String(value ?? '').trim()
  if (!text) return false
  if (/^[=+@]/.test(text)) return true
  return /^-[A-Za-z(]/.test(text)
}

function assertNoFormulaInjection(rows: Record<string, unknown>[], source: string): void {
  for (const [rowIndex, row] of rows.entries()) {
    for (const [column, value] of Object.entries(row)) {
      if (formulaLike(value)) {
        reject(`${source} row ${rowIndex + 1}, column "${column}" contains a formula-like value. Import plain values only.`)
      }
    }
  }
}

function assertCellLimits(rows: Record<string, unknown>[], source: string): void {
  if (rows.length > MAX_CSV_ROWS) reject(`${source} contains more than ${MAX_CSV_ROWS.toLocaleString()} rows.`)
  const columns = new Set<string>()
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      columns.add(column)
      if (String(value ?? '').length > MAX_CELL_CHARS) {
        reject(`${source} contains a cell longer than ${MAX_CELL_CHARS.toLocaleString()} characters.`)
      }
    }
  }
  if (columns.size > MAX_COLUMNS) reject(`${source} contains more than ${MAX_COLUMNS} columns.`)
}

function scanEicar(buffer: Buffer): void {
  if (buffer.includes(Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE', 'ascii'))) {
    reject('The upload contains the EICAR antivirus test signature and was blocked.')
  }
}

function scanPdfForActiveContent(buffer: Buffer): void {
  const text = buffer.toString('latin1')
  if (!text.slice(0, 1024).includes('%PDF-')) reject('The file is not a valid PDF.')
  if (!text.trimEnd().endsWith('%%EOF')) reject('The PDF is truncated or corrupt.')
  const active = [
    ['/Encrypt', 'encrypted PDFs'],
    ['/JavaScript', 'JavaScript'],
    ['/JS', 'JavaScript'],
    ['/Launch', 'launch actions'],
    ['/EmbeddedFile', 'embedded files'],
    ['/OpenAction', 'automatic actions'],
    ['/AA', 'additional actions'],
    ['/RichMedia', 'rich media'],
    ['/XFA', 'XFA forms'],
  ] as const
  for (const [token, label] of active) {
    if (new RegExp(token.replace('/', '\\/') + '\\b', 'i').test(text)) {
      reject(`The PDF contains ${label}. Only static, data-only PDFs can be imported.`)
    }
  }
}

async function inspectXlsx(buffer: Buffer): Promise<{ entries: number; uncompressed: number }> {
  if (!(buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07))) {
    reject('The file is not a valid XLSX workbook (bad ZIP signature).')
  }
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buffer, { checkCRC32: true })
  } catch {
    reject('The XLSX workbook is corrupt or is not a ZIP-based workbook.')
  }
  const entries = Object.values(zip.files).filter((entry) => !entry.dir)
  if (entries.length > MAX_ZIP_ENTRIES) reject('The XLSX workbook contains too many internal files.')
  let uncompressed = 0
  for (const entry of entries) {
    if (entry.name.includes('..') || entry.name.startsWith('/')) reject('The XLSX workbook contains an unsafe internal path.')
    if (DANGEROUS_ZIP_ENTRIES.some((pattern) => pattern.test(entry.name))) {
      reject('The XLSX workbook contains macros, external links or embedded objects and was blocked.')
    }
    const rawSize = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize
    if (typeof rawSize === 'number') {
      uncompressed += rawSize
      if (rawSize > MAX_UNCOMPRESSED_BYTES) reject('The XLSX workbook expands to an unsafe size.')
    }
  }
  if (uncompressed > MAX_UNCOMPRESSED_BYTES) reject('The XLSX workbook expands to an unsafe size (possible ZIP bomb).')
  if (buffer.length > 0 && uncompressed / buffer.length > MAX_COMPRESSION_RATIO) {
    reject('The XLSX workbook has an unsafe compression ratio (possible ZIP bomb).')
  }
  if (!zip.file('[Content_Types].xml') || !zip.file('xl/workbook.xml')) {
    reject('The XLSX workbook is missing required internal parts.')
  }
  return { entries: entries.length, uncompressed }
}

async function assertNoWorkbookFormulas(buffer: Buffer): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0])
  for (const sheet of workbook.worksheets) {
    if (sheet.rowCount > MAX_CSV_ROWS || sheet.columnCount > MAX_COLUMNS) {
      reject(`Sheet "${sheet.name}" exceeds the ${MAX_CSV_ROWS.toLocaleString()} row / ${MAX_COLUMNS} column limit.`)
    }
    sheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const value = cell.value as { formula?: unknown } | null
        if (cell.type === ExcelJS.ValueType.Formula || (value && typeof value === 'object' && 'formula' in value)) {
          reject(`Sheet "${sheet.name}" contains formulas. Paste values before importing.`)
        }
      })
    })
  }
}

function groupSummary(groups: ParsedGroup[]): ImportFileValidation['groups'] {
  return groups.map((group) => ({
    name: group.name,
    rowCount: group.rows.length,
    columnCount: Object.keys(group.rows[0] ?? {}).length,
    source: group.source,
    confidence: group.confidence,
    pageNumber: group.pageNumber,
    tableNumber: group.tableNumber,
    warnings: group.warnings,
  }))
}

export async function validateImportFile(input: {
  buffer: Buffer
  originalname: string
}): Promise<ImportFileValidation> {
  const originalName = String(input.originalname ?? '')
  const fileName = sanitizeImportFileName(originalName)
  const ext = path.extname(fileName).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    reject(`Unsupported file format "${ext || 'unknown'}". Supported: .csv, .xlsx, .pdf`)
  }
  const buffer = input.buffer
  if (!buffer || buffer.length === 0) reject('The uploaded file is empty.')
  if (buffer.length > MAX_IMPORT_BYTES) reject(`The file exceeds the ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB limit.`)
  scanEicar(buffer)

  const checks: ImportFileCheck[] = [
    check('filename', 'File name safety', 'pass', `Sanitised as "${fileName}".`),
    check('size', 'File size', 'pass', `${(buffer.length / 1024).toFixed(1)} KB is within the 20 MB limit.`),
  ]
  const warnings: string[] = []
  let format: ImportFileFormat
  let mimeType: string

  if (ext === '.csv') {
    format = 'csv'
    mimeType = 'text/csv'
    const text = decodeText(buffer)
    if (text.trim().length === 0) reject('The CSV file is empty.')
    checks.push(check('signature', 'Text file signature', 'pass', 'Valid UTF-8 text with no binary or control characters.'))
  } else if (ext === '.xlsx') {
    format = 'xlsx'
    mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    const archive = await inspectXlsx(buffer)
    checks.push(check('archive', 'Archive safety', 'pass', `${archive.entries} internal files, ${(archive.uncompressed / 1024 / 1024).toFixed(1)} MB uncompressed.`))
    await assertNoWorkbookFormulas(buffer)
    checks.push(check('macros', 'Macros and embedded objects', 'pass', 'No macros, external links or embedded objects found.'))
  } else {
    format = 'pdf'
    mimeType = 'application/pdf'
    scanPdfForActiveContent(buffer)
    checks.push(check('pdf-active', 'PDF active content', 'pass', 'No JavaScript, embedded files, launch actions or encryption found.'))
  }

  let parsed
  try {
    parsed = await parseFileGroups({ buffer, originalname: fileName })
  } catch (error) {
    reject(`The file could not be parsed safely: ${(error as Error).message}`)
  }
  if (parsed.groups.length === 0) reject('No readable table or page was found in the file.')
  const rows = parsed.groups.flatMap((group) => group.rows)
  if (rows.length === 0) reject('The file contains no readable data rows.')
  assertCellLimits(rows, format === 'pdf' ? 'The PDF' : 'The file')
  assertNoFormulaInjection(rows, format === 'pdf' ? 'The PDF' : 'The file')
  checks.push(check('parse', 'Content parsing', 'pass', `${rows.length.toLocaleString()} rows across ${parsed.groups.length} group(s).`))
  checks.push(check('formulas', 'Formula injection safety', 'pass', 'No formula-like values or executable content found.'))

  const groupWarnings = parsed.groups.flatMap((group) => group.warnings ?? [])
  warnings.push(...groupWarnings)
  if (groupWarnings.length > 0) checks.push(check('warnings', 'Extraction warnings', 'warn', `${groupWarnings.length} warning(s) recorded.`))

  return {
    fileName,
    originalName,
    format,
    mimeType,
    sizeBytes: buffer.length,
    checksumSha256: createHash('sha256').update(buffer).digest('hex'),
    rowCount: rows.length,
    columnCount: Object.keys(rows[0] ?? {}).length,
    groups: groupSummary(parsed.groups),
    checks,
    warnings,
  }
}
