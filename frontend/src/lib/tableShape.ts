export interface TableShape {
  headerRow: number | null
  dataStart: number
  startColumn: number
  transpose?: boolean
}

export const DEFAULT_TABLE_SHAPE: TableShape = {
  headerRow: 0,
  dataStart: 1,
  startColumn: 0,
}

function columnLetter(index: number): string {
  let value = ''
  let n = index
  while (n >= 0) {
    value = String.fromCharCode((n % 26) + 65) + value
    n = Math.floor(n / 26) - 1
  }
  return value
}

function text(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  return String(value).replace(/\s+/g, ' ').trim()
}

function isBlankRow(row: unknown[]): boolean {
  return row.every((cell) => text(cell) === '')
}

export function matrixFromRows(rows: Array<Record<string, unknown>>, columns: string[]): unknown[][] {
  return rows.map((row) => columns.map((column) => row[column] ?? ''))
}

export function matrixForGroup(
  rows: Array<Record<string, unknown>>,
  columns: string[],
  shape?: TableShape,
): unknown[][] {
  const data = matrixFromRows(rows, columns)
  if (!shape || shape.headerRow === null || shape.transpose) return data
  const prefix = Array.from({ length: Math.max(0, shape.headerRow) }, () => columns.map(() => ''))
  return [...prefix, columns, ...data]
}

function transpose(matrix: unknown[][]): unknown[][] {
  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  return Array.from({ length: width }, (_, column) =>
    matrix.map((row) => row[column] ?? ''),
  )
}

function uniqueHeader(value: unknown, index: number, used: Set<string>): string {
  const base = text(value) || `Column ${columnLetter(index)}`
  let name = base
  let suffix = 2
  while (used.has(name)) name = `${base} (${suffix++})`
  used.add(name)
  return name
}

export function reshapeMatrix(
  rawRows: unknown[][],
  shape: TableShape,
  fallbackColumns: string[] = [],
): { columns: string[]; rows: Array<Record<string, unknown>> } {
  let matrix = rawRows.map((row) => [...row])
  if (shape.transpose) matrix = transpose(matrix)
  const startColumn = Math.max(0, shape.startColumn || 0)
  if (startColumn > 0) matrix = matrix.map((row) => row.slice(startColumn))
  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  if (width === 0) return { columns: [], rows: [] }

  const headerRow = shape.headerRow === null ? null : Math.max(0, Math.min(matrix.length - 1, shape.headerRow))
  let columns: string[]
  if (headerRow !== null && matrix[headerRow]) {
    const used = new Set<string>()
    columns = Array.from({ length: width }, (_, index) => uniqueHeader(matrix[headerRow]![index], index, used))
  } else {
    const usableFallback = fallbackColumns.length === width ? fallbackColumns : []
    columns = usableFallback.length
      ? usableFallback
      : Array.from({ length: width }, (_, index) => `Column ${columnLetter(index)}`)
  }

  const dataStart = Math.max(0, Math.min(matrix.length, shape.dataStart || 0))
  const rows = matrix
    .slice(dataStart)
    .filter((row) => !isBlankRow(row))
    .map((row) => {
      const record: Record<string, unknown> = {}
      columns.forEach((column, index) => { record[column] = row[index] ?? '' })
      return record
    })
  return { columns, rows }
}

export function shapeFromMatrix(rawRows: unknown[][]): TableShape {
  const width = rawRows.reduce((max, row) => Math.max(max, row.length), 0)
  const first = rawRows[0] ?? []
  const nonEmpty = first.filter((cell) => text(cell) !== '').length
  const looksLikeHeader = nonEmpty >= Math.max(2, Math.ceil(width * 0.5))
  return {
    headerRow: looksLikeHeader ? 0 : null,
    dataStart: looksLikeHeader ? 1 : 0,
    startColumn: 0,
  }
}
