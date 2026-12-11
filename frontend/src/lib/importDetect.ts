import { buildColumns, detectHeaderRow, type ParsedWorkbook, type SourceColumn } from './importParser'
import {
  IMPORT_SCHEMAS,
  autoMap,
  type ImportType,
  type MappingState,
} from './importMapping'

export const IMPORT_TARGETS: Array<{ id: ImportType; label: string; hint: string }> = [
  { id: 'invoices', label: 'Invoices', hint: 'Invoice numbers, dates, amounts and contract refs' },
  { id: 'contracts', label: 'Contracts', hint: 'Contract numbers, vendors, values and date windows' },
  { id: 'vendors', label: 'Vendors', hint: 'Vendor names and contact emails' },
]

export interface ImportCandidate {
  type: ImportType
  label: string
  score: number
  headerRow: number
  columns: SourceColumn[]
  mapping: MappingState
  mapped: number
  requiredMapped: number
  requiredTotal: number
  highConfidence: number
}

export interface SheetDetection {
  sheetIndex: number
  sheetName: string
  rowCount: number
  best: ImportCandidate | null
  candidates: ImportCandidate[]
}

export interface ImportDetection {
  best: ImportCandidate | null
  candidates: ImportCandidate[]
  sheetIndex: number
  sheetName: string
  rowCount: number
  sheets: SheetDetection[]
}

function aliasSet(type: ImportType): Set<string> {
  const set = new Set<string>()
  for (const el of IMPORT_SCHEMAS[type]) {
    for (const alias of el.aliases) set.add(alias.toLowerCase().replace(/[^a-z0-9]/g, ''))
  }
  return set
}

function scoreMapping(type: ImportType, mapping: MappingState): Omit<ImportCandidate, 'type' | 'label' | 'headerRow' | 'columns' | 'mapping'> {
  const schema = IMPORT_SCHEMAS[type]
  const mappedEntries = schema
    .map((el) => mapping[el.key])
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry?.columnKey))
  const mapped = mappedEntries.length
  const highConfidence = mappedEntries.filter((entry) => entry.confidence === 'high').length
  const required = schema.filter((el) => el.required)
  const requiredMapped = required.filter((el) => mapping[el.key]?.columnKey).length
  const requiredTotal = required.length
  const coverage = schema.length === 0 ? 0 : mapped / schema.length
  const requiredCoverage = requiredTotal === 0 ? 1 : requiredMapped / requiredTotal
  const highRatio = mapped === 0 ? 0 : highConfidence / mapped
  const absolute = Math.min(mapped / 6, 1) * 0.15 + Math.min(requiredMapped / 3, 1) * 0.1
  const score = Math.round((requiredCoverage * 0.4 + coverage * 0.2 + highRatio * 0.15 + absolute) * 100)
  return { score, mapped, requiredMapped, requiredTotal, highConfidence }
}

export function scoreImportType(columns: SourceColumn[], type: ImportType): number {
  if (columns.length === 0) return 0
  return scoreMapping(type, autoMap(columns, IMPORT_SCHEMAS[type])).score
}

export function detectTypeForColumns(columns: SourceColumn[]): ImportCandidate[] {
  return IMPORT_TARGETS.map((target) => {
    const mapping = autoMap(columns, IMPORT_SCHEMAS[target.id])
    const headerRow = 0
    return {
      type: target.id,
      label: target.label,
      headerRow,
      columns,
      mapping,
      ...scoreMapping(target.id, mapping),
    }
  }).sort((a, b) => b.score - a.score || a.type.localeCompare(b.type))
}

export function detectSheet(workbook: ParsedWorkbook, sheetIndex: number): SheetDetection {
  const sheet = workbook.sheets[sheetIndex]
  const empty: SheetDetection = {
    sheetIndex,
    sheetName: sheet?.name ?? `Sheet ${sheetIndex + 1}`,
    rowCount: 0,
    best: null,
    candidates: [],
  }
  if (!sheet || sheet.matrix.length < 2) return empty

  const candidates: ImportCandidate[] = IMPORT_TARGETS.map((target) => {
    const headerRow = detectHeaderRow(sheet.matrix, aliasSet(target.id))
    const columns = buildColumns(sheet.matrix, headerRow, sheet.hiddenCols)
    const mapping = autoMap(columns, IMPORT_SCHEMAS[target.id])
    return {
      type: target.id,
      label: target.label,
      headerRow,
      columns,
      mapping,
      ...scoreMapping(target.id, mapping),
    }
  }).sort((a, b) => b.score - a.score || a.type.localeCompare(b.type))

  return {
    ...empty,
    rowCount: Math.max(0, sheet.matrix.length - (candidates[0]?.headerRow ?? 0) - 1),
    best: candidates[0] ?? null,
    candidates,
  }
}

export function detectImport(workbook: ParsedWorkbook): ImportDetection {
  const sheets = workbook.sheets.map((_, index) => detectSheet(workbook, index))
  const ranked = sheets
    .filter((sheet) => sheet.best)
    .sort((a, b) => (b.best?.score ?? 0) - (a.best?.score ?? 0))
  const winner = ranked[0]
  return {
    best: winner?.best ?? null,
    candidates: winner?.candidates ?? [],
    sheetIndex: winner?.sheetIndex ?? 0,
    sheetName: winner?.sheetName ?? '',
    rowCount: winner?.rowCount ?? 0,
    sheets,
  }
}
