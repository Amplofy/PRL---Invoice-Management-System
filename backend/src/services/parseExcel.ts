import ExcelJS from 'exceljs'
import { matrixToRecords, pickBestGroup, uniqueGroupName } from './parseTable.js'

const MAX_ROWS = 50_000
const MAX_COLS = 200

export interface ParsedSheet {
  name: string
  rows: Record<string, unknown>[]
  warnings?: string[]
}

function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  }
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('')
    if ('text' in value) return String(value.text ?? '')
    if ('result' in value) {
      const result = value.result
      if (result === null || result === undefined) return ''
      if (result instanceof Date) return result.toISOString().slice(0, 10)
      return String(result)
    }
    if ('error' in value) return ''
  }
  return String(value)
}

function sheetMatrix(sheet: ExcelJS.Worksheet): { matrix: string[][]; truncated: boolean } {
  const matrix: string[][] = []
  const lastRow = Math.min(sheet.rowCount, MAX_ROWS)
  const lastCol = Math.min(sheet.columnCount, MAX_COLS)
  for (let rowNumber = 1; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const values: string[] = []
    for (let col = 1; col <= lastCol; col += 1) values.push(cellText(row.getCell(col)))
    if (values.every((value) => value.trim() === '')) continue
    matrix.push(values)
  }
  return { matrix, truncated: sheet.rowCount > MAX_ROWS || sheet.columnCount > MAX_COLS }
}

export async function parseExcel(buffer: Buffer): Promise<Record<string, unknown>[]> {
  const groups = await parseExcelGroups(buffer)
  const best = pickBestGroup(groups.filter((group) => group.rows.length > 0))
  return best ? best.rows : groups[0]?.rows ?? []
}

/** Parse every worksheet into its own group so the user can pick the sheet. */
export async function parseExcelGroups(buffer: Buffer): Promise<ParsedSheet[]> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0])
  const used = new Map<string, number>()
  const groups: ParsedSheet[] = []
  for (const sheet of workbook.worksheets) {
    const parsed = sheetMatrix(sheet)
    const rows = matrixToRecords(parsed.matrix)
    const warnings: string[] = []
    if (rows.length === 0) warnings.push('This sheet is empty.')
    if (parsed.truncated) warnings.push(`Only the first ${MAX_ROWS.toLocaleString()} rows and ${MAX_COLS} columns were read.`)
    groups.push({
      name: uniqueGroupName(sheet.name || 'Sheet', used),
      rows,
      warnings: warnings.length ? warnings : undefined,
    })
  }
  return groups
}
