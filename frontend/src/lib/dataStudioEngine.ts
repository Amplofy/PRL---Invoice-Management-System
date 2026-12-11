import { parseDateLoose, parseNumberLoose, normalizeKey, profileFile, type FileProfile } from './deltaEngine'

export type JoinType = 'inner' | 'left' | 'full'
export type PivotAgg = 'sum' | 'avg' | 'count' | 'min' | 'max'
export type JoinParent = 'left' | 'right'
export type JoinMatchMode = 'smart' | 'exact'

export interface ComparePair {
  left: string
  right: string
}

export interface JoinOptions {
  leftRows: Array<Record<string, unknown>>
  rightRows: Array<Record<string, unknown>>
  leftKey: string
  rightKey: string
  joinType: JoinType
  compareColumns: string[]
  comparePairs?: ComparePair[]
  parentSide?: JoinParent
  tolerance?: number
  matchMode?: JoinMatchMode
}

export interface JoinSummary {
  leftRows: number
  rightRows: number
  matched: number
  leftOnly: number
  rightOnly: number
  parentOnly: number
  matchOnly: number
  outputRows: number
  key: string
  parentSide: JoinParent
}

export interface JoinResult {
  rows: Array<Record<string, unknown>>
  columns: string[]
  summary: JoinSummary
}

function valueKey(value: unknown, mode: JoinMatchMode = 'smart'): string {
  if (mode === 'exact') return String(value ?? '').trim().toLowerCase()
  return normalizeKey(value, 'smart')
}

function sameValue(left: unknown, right: unknown, tolerance = 1e-9, mode: JoinMatchMode = 'smart'): boolean {
  const ln = parseNumberLoose(left)
  const rn = parseNumberLoose(right)
  if (ln !== null && rn !== null) return Math.abs(ln - rn) <= tolerance
  return valueKey(left, mode) === valueKey(right, mode) && valueKey(left, mode) !== ''
}

function difference(left: unknown, right: unknown): number | null {
  const ln = parseNumberLoose(left)
  const rn = parseNumberLoose(right)
  if (ln !== null && rn !== null) return Math.round((rn - ln) * 1e6) / 1e6
  const ld = parseDateLoose(left)
  const rd = parseDateLoose(right)
  if (ld !== null && rd !== null) return Math.round((rd - ld) / 86_400_000)
  return null
}

export function joinTables(options: JoinOptions): JoinResult {
  const parentSide = options.parentSide ?? 'left'
  const parentRight = parentSide === 'right'
  const leftRows = parentRight ? options.rightRows : options.leftRows
  const rightRows = parentRight ? options.leftRows : options.rightRows
  const leftKey = parentRight ? options.rightKey : options.leftKey
  const rightKey = parentRight ? options.leftKey : options.rightKey
  const tolerance = options.tolerance ?? 1e-9
  const matchMode = options.matchMode ?? 'smart'
  const pairs: ComparePair[] = (options.comparePairs?.length
    ? options.comparePairs
    : options.compareColumns.map((column) => ({ left: column, right: column }))
  ).map((pair) => parentRight ? { left: pair.right, right: pair.left } : pair)
  const leftColumns = [...new Set(leftRows.flatMap((row) => Object.keys(row)))]
  const rightColumns = [...new Set(rightRows.flatMap((row) => Object.keys(row)))]
  const rightIndex = new Map<string, number[]>()
  rightRows.forEach((row, index) => {
    const key = valueKey(row[rightKey], matchMode)
    if (!key) return
    const list = rightIndex.get(key) ?? []
    list.push(index)
    rightIndex.set(key, list)
  })

  const rows: Array<Record<string, unknown>> = []
  const usedRight = new Set<number>()
  let matched = 0
  let leftOnly = 0
  const leftUsedKeys = new Set<string>()

  for (const left of leftRows) {
    const key = valueKey(left[leftKey], matchMode)
    const matches = key ? rightIndex.get(key) ?? [] : []
    if (matches.length > 0) {
      matched += 1
      leftUsedKeys.add(key)
      for (const index of matches) {
        const right = rightRows[index]!
        usedRight.add(index)
        const record: Record<string, unknown> = { _match: 'matched' }
        for (const column of leftColumns) record[`Parent: ${column}`] = left[column] ?? ''
        for (const column of rightColumns) record[`Match: ${column}`] = right[column] ?? ''
        for (const pair of pairs) {
          const a = left[pair.left]
          const b = right[pair.right]
          const label = pair.left === pair.right ? pair.left : `${pair.left} ↔ ${pair.right}`
          const delta = difference(a, b)
          if (delta !== null) record[`Δ ${label}`] = delta
          record[`Compare ${label}`] = sameValue(a, b, tolerance, matchMode) ? 'same' : 'different'
        }
        rows.push(record)
      }
    } else if (options.joinType !== 'inner') {
      leftOnly += 1
      const record: Record<string, unknown> = { _match: 'parent only' }
      for (const column of leftColumns) record[`Parent: ${column}`] = left[column] ?? ''
      for (const column of rightColumns) record[`Match: ${column}`] = ''
      for (const pair of pairs) {
        const label = pair.left === pair.right ? pair.left : `${pair.left} ↔ ${pair.right}`
        record[`Compare ${label}`] = 'missing'
      }
      rows.push(record)
    }
  }

  let rightOnly = 0
  if (options.joinType === 'full') {
    rightRows.forEach((right, index) => {
      if (usedRight.has(index)) return
      const key = valueKey(right[rightKey], matchMode)
      if (key && leftUsedKeys.has(key)) return
      rightOnly += 1
      const record: Record<string, unknown> = { _match: 'match only' }
      for (const column of leftColumns) record[`Parent: ${column}`] = ''
      for (const column of rightColumns) record[`Match: ${column}`] = right[column] ?? ''
      for (const pair of pairs) {
        const label = pair.left === pair.right ? pair.left : `${pair.left} ↔ ${pair.right}`
        record[`Compare ${label}`] = 'missing'
      }
      rows.push(record)
    })
  }

  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  return {
    rows,
    columns,
    summary: {
      leftRows: options.leftRows.length,
      rightRows: options.rightRows.length,
      matched,
      leftOnly,
      rightOnly,
      parentOnly: leftOnly,
      matchOnly: rightOnly,
      outputRows: rows.length,
      key: `${parentRight ? options.rightKey : options.leftKey} ↔ ${parentRight ? options.leftKey : options.rightKey}`,
      parentSide,
    },
  }
}

export interface PivotOptions {
  rows: Array<Record<string, unknown>>
  rowField: string
  columnField: string | null
  valueField: string | null
  agg: PivotAgg
  maxColumns?: number
}

export interface PivotResult {
  rows: Array<Record<string, unknown>>
  columns: string[]
  rowField: string
  columnField: string | null
  valueField: string | null
  agg: PivotAgg
  groups: number
}

function aggregate(values: number[], agg: PivotAgg): number {
  if (agg === 'count') return values.length
  if (values.length === 0) return 0
  if (agg === 'sum') return values.reduce((sum, value) => sum + value, 0)
  if (agg === 'avg') return values.reduce((sum, value) => sum + value, 0) / values.length
  if (agg === 'min') return Math.min(...values)
  return Math.max(...values)
}

export function pivotTable(options: PivotOptions): PivotResult {
  const { rows, rowField, columnField, valueField, agg } = options
  const maxColumns = options.maxColumns ?? 30
  const columnKeys = columnField
    ? [...new Set(rows.map((row) => String(row[columnField] ?? '(blank)').trim() || '(blank)'))].sort()
    : []
  const shownColumns = columnKeys.slice(0, maxColumns)
  const buckets = new Map<string, Map<string, number[]>>()
  for (const row of rows) {
    const rowKey = String(row[rowField] ?? '(blank)').trim() || '(blank)'
    const colKey = columnField ? String(row[columnField] ?? '(blank)').trim() || '(blank)' : 'Value'
    const numeric = valueField ? parseNumberLoose(row[valueField]) : 1
    if (agg !== 'count' && numeric === null) continue
    const value = agg === 'count' ? 1 : numeric!
    let byColumn = buckets.get(rowKey)
    if (!byColumn) { byColumn = new Map(); buckets.set(rowKey, byColumn) }
    const list = byColumn.get(colKey) ?? []
    list.push(value)
    byColumn.set(colKey, list)
  }
  const outputRows: Array<Record<string, unknown>> = []
  for (const [rowKey, byColumn] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
    const record: Record<string, unknown> = { [rowField]: rowKey }
    let totalValues: number[] = []
    for (const colKey of shownColumns) {
      const values = byColumn.get(colKey) ?? []
      record[colKey] = aggregate(values, agg)
      totalValues = totalValues.concat(values)
    }
    if (columnField) {
      for (const [colKey, values] of byColumn) if (!shownColumns.includes(colKey)) totalValues = totalValues.concat(values)
    }
    record.Total = aggregate(totalValues, agg)
    outputRows.push(record)
  }
  const columns = [rowField, ...(columnField ? shownColumns : ['Value']), 'Total']
  return { rows: outputRows, columns, rowField, columnField, valueField, agg, groups: outputRows.length }
}

export interface StudioInsight {
  label: string
  value: string
  detail?: string
  tone?: 'ok' | 'warn' | 'info'
}

export interface StudioIntelligence {
  insights: StudioInsight[]
  suggestions: string[]
  numericTotals: Array<{ column: string; total: number }>
  topCategories: Array<{ column: string; value: string; count: number }>
  duplicateKey: { column: string; count: number } | null
  dateRange: { column: string; from: string; to: string } | null
  fillRate: number
}

export function buildIntelligence(rows: Array<Record<string, unknown>>, columns: string[], profile: FileProfile): StudioIntelligence {
  const insights: StudioInsight[] = []
  const suggestions: string[] = []
  const numericTotals: Array<{ column: string; total: number }> = []
  const topCategories: Array<{ column: string; value: string; count: number }> = []
  const dataColumns = columns.filter((column) => !column.startsWith('_') && column !== 'Total')
  const fillRate = dataColumns.length === 0 || rows.length === 0 ? 0 : dataColumns.reduce((sum, column) => {
    const filled = rows.filter((row) => String(row[column] ?? '').trim() !== '').length
    return sum + filled / rows.length
  }, 0) / dataColumns.length
  insights.push({ label: 'Rows', value: rows.length.toLocaleString(), detail: `${dataColumns.length} columns`, tone: 'info' })
  insights.push({ label: 'Fill rate', value: `${Math.round(fillRate * 100)}%`, detail: 'Non-empty cells across all columns', tone: fillRate >= 0.8 ? 'ok' : 'warn' })

  const numeric = profile.columns.filter((column) => column.kind === 'number' && dataColumns.includes(column.name)).slice(0, 3)
  for (const column of numeric) {
    const total = rows.reduce((sum, row) => sum + (parseNumberLoose(row[column.name]) ?? 0), 0)
    numericTotals.push({ column: column.name, total })
    insights.push({ label: `Σ ${column.name}`, value: total.toLocaleString(undefined, { maximumFractionDigits: 2 }), detail: `${column.fillRate * 100 | 0}% filled`, tone: 'ok' })
  }

  const category = profile.columns.find((column) => column.kind === 'text' && dataColumns.includes(column.name) && column.uniqueRatio > 0 && column.uniqueRatio < 0.6)
  if (category) {
    const counts = new Map<string, number>()
    for (const row of rows) {
      const value = String(row[category.name] ?? '').trim() || '(blank)'
      counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    for (const [value, count] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) topCategories.push({ column: category.name, value, count })
    if (topCategories.length) insights.push({ label: `Top ${category.name}`, value: topCategories[0]!.value, detail: `${topCategories[0]!.count} row(s)`, tone: 'info' })
    suggestions.push(`Pivot ${numeric[0]?.name ?? 'row count'} by ${category.name}`)
  }

  let duplicateKey: { column: string; count: number } | null = null
  const idColumn = profile.columns.find((column) => column.idLike && dataColumns.includes(column.name))
  if (idColumn) {
    const counts = new Map<string, number>()
    for (const row of rows) {
      const key = valueKey(row[idColumn.name])
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const duplicates = [...counts.values()].filter((count) => count > 1).reduce((sum, count) => sum + count, 0)
    if (duplicates > 0) {
      duplicateKey = { column: idColumn.name, count: duplicates }
      insights.push({ label: 'Duplicate keys', value: duplicates.toLocaleString(), detail: idColumn.name, tone: 'warn' })
      suggestions.push(`Find duplicate ${idColumn.name}`)
    }
  }

  let dateRange: StudioIntelligence['dateRange'] = null
  const dateColumn = profile.columns.find((column) => column.kind === 'date' && dataColumns.includes(column.name))
  if (dateColumn) {
    const values = rows.map((row) => parseDateLoose(row[dateColumn.name])).filter((value): value is number => value !== null)
    if (values.length) {
      dateRange = { column: dateColumn.name, from: new Date(Math.min(...values)).toISOString().slice(0, 10), to: new Date(Math.max(...values)).toISOString().slice(0, 10) }
      insights.push({ label: 'Date range', value: `${dateRange.from} → ${dateRange.to}`, detail: dateColumn.name, tone: 'info' })
      suggestions.push(`Extract month from ${dateColumn.name}`)
    }
  }

  if (numeric.length && category) suggestions.push(`Rank ${category.name} by ${numeric[0]!.name}`)
  if (numeric.length) suggestions.push(`Add a calculated margin or variance column`)
  suggestions.push('Compare two tables by a shared key')
  suggestions.push('Profile every column for type and fill issues')
  return { insights, suggestions: [...new Set(suggestions)].slice(0, 8), numericTotals, topCategories, duplicateKey, dateRange, fillRate }
}

export function profileFor(rows: Array<Record<string, unknown>>, columns: string[]): FileProfile {
  return profileFile(rows, columns.filter((column) => !column.startsWith('_')))
}
