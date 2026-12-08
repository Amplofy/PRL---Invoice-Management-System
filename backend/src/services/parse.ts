import path from 'node:path'
import { UnsupportedFormatError } from '../middleware/error.js'
import { parseCsv } from './parseCsv.js'
import { parseExcel, parseExcelGroups } from './parseExcel.js'
import { parsePdf, parsePdfBundle, type PdfDocumentInfo } from './parsePdf.js'

export type ParsedFile = {
  rows: Record<string, unknown>[]
  format: 'csv' | 'xlsx' | 'pdf'
}

export type ParsedGroup = {
  name: string
  rows: Record<string, unknown>[]
  warnings?: string[]
  source?: 'table' | 'text' | 'ocr' | 'lines' | 'empty' | 'sheet' | 'csv'
  confidence?: number
  pageNumber?: number
  tableNumber?: number
  textPreview?: string
  truncated?: boolean
}

export type ParsedFileGroups = {
  format: 'csv' | 'xlsx' | 'pdf'
  groups: ParsedGroup[]
  document?: PdfDocumentInfo
}

export async function parseFile(file: {
  buffer: Buffer
  originalname: string
}): Promise<ParsedFile> {
  const ext = path.extname(file.originalname).toLowerCase()
  if (ext === '.csv') return { rows: parseCsv(file.buffer), format: 'csv' }
  if (ext === '.xlsx') {
    return { rows: await parseExcel(file.buffer), format: 'xlsx' }
  }
  if (ext === '.xls') {
    throw new UnsupportedFormatError('Legacy .xls files are not supported. Save the workbook as .xlsx and try again.')
  }
  if (ext === '.pdf') return { rows: await parsePdf(file.buffer), format: 'pdf' }
  throw new UnsupportedFormatError(
    `Unsupported file format "${ext}". Supported: .csv, .xlsx, .pdf`
  )
}

/**
 * Parse a file into one group per worksheet (Excel) or per page (PDF) so the
 * user can pick exactly which sheet/page to compare.
 */
export async function parseFileGroups(file: {
  buffer: Buffer
  originalname: string
}): Promise<ParsedFileGroups> {
  const ext = path.extname(file.originalname).toLowerCase()
  if (ext === '.csv') {
    const rows = parseCsv(file.buffer)
    return { format: 'csv', groups: [{ name: file.originalname, rows, source: 'csv', confidence: 0.99 }] }
  }
  if (ext === '.xlsx') {
    const groups = await parseExcelGroups(file.buffer)
    return {
      format: 'xlsx',
      groups: groups.map((group) => ({
        ...group,
        source: 'sheet' as const,
        confidence: group.rows.length > 0 ? 0.99 : 0.2,
      })),
    }
  }
  if (ext === '.xls') {
    throw new UnsupportedFormatError('Legacy .xls files are not supported. Save the workbook as .xlsx and try again.')
  }
  if (ext === '.pdf') {
    const bundle = await parsePdfBundle(file.buffer)
    return { format: 'pdf', groups: bundle.groups, document: bundle.document }
  }
  throw new UnsupportedFormatError(
    `Unsupported file format "${ext}". Supported: .csv, .xlsx, .pdf`
  )
}
