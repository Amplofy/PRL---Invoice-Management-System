import {
  normalizeKey,
  parseDateLoose,
  parseNumberLoose,
  type ColumnPair,
  type FileProfile,
  type KeyCandidate,
  type VerifyOutcome,
} from './deltaEngine'

export type QualityStatus = 'pass' | 'warn' | 'fail'

export interface QualityCheck {
  id: string
  label: string
  status: QualityStatus
  detail: string
  score: number
  weight: number
}

export interface QualityReport {
  score: number
  grade: 'A' | 'B' | 'C' | 'D'
  checks: QualityCheck[]
  stats: {
    baseRows: number
    compareRows: number
    duplicateBaseKeys: number
    duplicateCompareKeys: number
    blankBaseKeys: number
    blankCompareKeys: number
    mappedEmptyBase: number
    mappedEmptyCompare: number
    typeConflicts: number
  }
}

function keyList(rows: Array<Record<string, unknown>>, cols: string[]): string[] {
  return rows.map((row) => cols.map((col) => normalizeKey(row[col])).join('|'))
}

function duplicateCount(keys: string[]): number {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const key of keys) {
    if (!key) continue
    if (seen.has(key)) duplicates.add(key)
    else seen.add(key)
  }
  return duplicates.size
}

function statusFor(value: number, passAt: number, warnAt: number): QualityStatus {
  if (value >= passAt) return 'pass'
  if (value >= warnAt) return 'warn'
  return 'fail'
}

function scoreFor(status: QualityStatus): number {
  return status === 'pass' ? 100 : status === 'warn' ? 65 : 25
}

export function auditComparison(input: {
  baseRows: Array<Record<string, unknown>>
  compareRows: Array<Record<string, unknown>>
  baseProfile: FileProfile
  compareProfile: FileProfile
  candidate: KeyCandidate
  outcome: VerifyOutcome
  pairs: ColumnPair[]
  sourceConfidence?: number
  linkCoverage?: { matched: number; total: number }
}): QualityReport {
  const { baseRows, compareRows, baseProfile, compareProfile, candidate, pairs } = input
  const baseKeys = keyList(baseRows, candidate.baseCols)
  const compareKeys = keyList(compareRows, candidate.compareCols)
  const blankBaseKeys = baseKeys.filter((key) => !key).length
  const blankCompareKeys = compareKeys.filter((key) => !key).length
  const duplicateBaseKeys = duplicateCount(baseKeys)
  const duplicateCompareKeys = duplicateCount(compareKeys)

  const mappedBase = pairs.map((pair) => baseRows.filter((row) => String(row[pair.baseCol] ?? '').trim() !== '').length)
  const mappedCompare = pairs.map((pair) => compareRows.filter((row) => String(row[pair.compareCol] ?? '').trim() !== '').length)
  const mappedEmptyBase = mappedBase.reduce((sum, count) => sum + (baseRows.length - count), 0)
  const mappedEmptyCompare = mappedCompare.reduce((sum, count) => sum + (compareRows.length - count), 0)

  const typeConflicts = pairs.filter((pair) => {
    const baseKind = baseProfile.columns.find((column) => column.name === pair.baseCol)?.kind
    const compareKind = compareProfile.columns.find((column) => column.name === pair.compareCol)?.kind
    return Boolean(baseKind && compareKind && baseKind !== compareKind && baseKind !== 'text' && compareKind !== 'text')
  }).length

  const baseCoverage = baseRows.length === 0 ? 0 : (baseRows.length - blankBaseKeys) / baseRows.length
  const compareCoverage = compareRows.length === 0 ? 0 : (compareRows.length - blankCompareKeys) / compareRows.length
  const keyCoverage = Math.min(baseCoverage, compareCoverage)
  const duplicateRate =
    baseRows.length + compareRows.length === 0
      ? 0
      : (duplicateBaseKeys + duplicateCompareKeys) / Math.max(1, baseKeys.length + compareKeys.length)
  const fillRate =
    baseRows.length + compareRows.length === 0
      ? 0
      : 1 -
        (mappedEmptyBase + mappedEmptyCompare) /
          Math.max(1, baseRows.length * pairs.length + compareRows.length * pairs.length)
  const rowParity =
    Math.max(baseRows.length, compareRows.length) === 0
      ? 0
      : Math.min(baseRows.length, compareRows.length) / Math.max(baseRows.length, compareRows.length)
  const sourceConfidence = input.sourceConfidence ?? 1

  const checks: QualityCheck[] = []
  const add = (check: QualityCheck) => checks.push(check)

  const keyCheck = statusFor(keyCoverage, 0.98, 0.9)
  add({
    id: 'key-coverage',
    label: 'Key coverage',
    status: keyCheck,
    detail: `${Math.round(keyCoverage * 100)}% of rows have a usable matching key (${blankBaseKeys} blank in A, ${blankCompareKeys} blank in B).`,
    score: scoreFor(keyCheck),
    weight: 1.4,
  })

  const duplicateCheck = duplicateRate <= 0.001 ? 'pass' : duplicateRate <= 0.03 ? 'warn' : 'fail'
  add({
    id: 'duplicate-keys',
    label: 'Duplicate keys',
    status: duplicateCheck,
    detail:
      duplicateBaseKeys + duplicateCompareKeys === 0
        ? 'No duplicate keys found on either side.'
        : `${duplicateBaseKeys} duplicate key(s) in A and ${duplicateCompareKeys} in B can make row matching ambiguous.`,
    score: scoreFor(duplicateCheck),
    weight: 1.2,
  })

  const alignment = candidate.matchRate
  const alignmentCheck = statusFor(alignment, 0.95, 0.75)
  add({
    id: 'alignment',
    label: 'Row alignment',
    status: alignmentCheck,
    detail: `${Math.round(alignment * 100)}% of A rows aligned to B using ${candidate.strategy} matching (${input.outcome.summary.mismatchRows} row(s) with deltas).`,
    score: scoreFor(alignmentCheck),
    weight: 1.5,
  })

  const parityCheck = statusFor(rowParity, 0.9, 0.6)
  add({
    id: 'row-parity',
    label: 'Row count parity',
    status: parityCheck,
    detail: `A has ${baseRows.length} rows, B has ${compareRows.length} rows.`,
    score: scoreFor(parityCheck),
    weight: 0.8,
  })

  const fillCheck = statusFor(fillRate, 0.9, 0.65)
  add({
    id: 'mapped-fill',
    label: 'Mapped value completeness',
    status: fillCheck,
    detail: `${Math.round(fillRate * 100)}% of mapped cells contain a value.`,
    score: scoreFor(fillCheck),
    weight: 0.9,
  })

  if (pairs.length === 0) {
    add({
      id: 'pair-coverage',
      label: 'Comparison columns',
      status: 'fail',
      detail: 'No column pairs are mapped, so only row presence is being checked.',
      score: scoreFor('fail'),
      weight: 1,
    })
  } else {
    add({
      id: 'pair-coverage',
      label: 'Comparison columns',
      status: pairs.length >= 2 ? 'pass' : 'warn',
      detail: `${pairs.length} column pair(s) mapped for value verification.`,
      score: scoreFor(pairs.length >= 2 ? 'pass' : 'warn'),
      weight: 0.7,
    })
  }

  if (typeConflicts > 0) {
    add({
      id: 'type-conflicts',
      label: 'Type consistency',
      status: 'warn',
      detail: `${typeConflicts} mapped pair(s) mix incompatible value types.`,
      score: scoreFor('warn'),
      weight: 0.8,
    })
  } else {
    add({
      id: 'type-conflicts',
      label: 'Type consistency',
      status: 'pass',
      detail: 'Mapped columns use compatible value types.',
      score: scoreFor('pass'),
      weight: 0.6,
    })
  }

  const extractionCheck = statusFor(sourceConfidence, 0.85, 0.6)
  add({
    id: 'extraction-confidence',
    label: 'Source extraction confidence',
    status: extractionCheck,
    detail:
      sourceConfidence >= 1
        ? 'Structured spreadsheet/CSV sources — no extraction risk detected.'
        : `${Math.round(sourceConfidence * 100)}% average confidence for the selected PDF table(s).`,
    score: scoreFor(extractionCheck),
    weight: 1,
  })

  if (input.linkCoverage && input.linkCoverage.total > 0) {
    const coverage = input.linkCoverage.matched / input.linkCoverage.total
    const linkCheck = statusFor(coverage, 0.95, 0.7)
    add({
      id: 'linked-data-coverage',
      label: 'Linked data coverage',
      status: linkCheck,
      detail: `${input.linkCoverage.matched} of ${input.linkCoverage.total} rows received linked values.`,
      score: scoreFor(linkCheck),
      weight: 0.6,
    })
  }

  const totalWeight = checks.reduce((sum, check) => sum + check.weight, 0)
  const score = Math.round(checks.reduce((sum, check) => sum + check.score * check.weight, 0) / Math.max(1, totalWeight))
  const grade: QualityReport['grade'] = score >= 90 ? 'A' : score >= 78 ? 'B' : score >= 62 ? 'C' : 'D'

  return {
    score,
    grade,
    checks,
    stats: {
      baseRows: baseRows.length,
      compareRows: compareRows.length,
      duplicateBaseKeys,
      duplicateCompareKeys,
      blankBaseKeys,
      blankCompareKeys,
      mappedEmptyBase,
      mappedEmptyCompare,
      typeConflicts,
    },
  }
}

export function outlierSummary(rows: Array<Record<string, unknown>>, column: string): { count: number; min: number | null; max: number | null } {
  const values = rows
    .map((row) => parseNumberLoose(row[column]))
    .filter((value): value is number => value !== null)
  if (values.length === 0) return { count: 0, min: null, max: null }
  const sorted = [...values].sort((a, b) => a - b)
  const q1 = sorted[Math.floor(sorted.length * 0.25)] ?? sorted[0]!
  const q3 = sorted[Math.floor(sorted.length * 0.75)] ?? sorted[sorted.length - 1]!
  const iqr = q3 - q1
  const low = q1 - iqr * 1.5
  const high = q3 + iqr * 1.5
  return {
    count: values.filter((value) => value < low || value > high).length,
    min: Math.min(...values),
    max: Math.max(...values),
  }
}

export function dateSpan(rows: Array<Record<string, unknown>>, column: string): { from: string | null; to: string | null } {
  const dates = rows
    .map((row) => parseDateLoose(row[column]))
    .filter((value): value is number => value !== null)
  if (dates.length === 0) return { from: null, to: null }
  return {
    from: new Date(Math.min(...dates)).toISOString().slice(0, 10),
    to: new Date(Math.max(...dates)).toISOString().slice(0, 10),
  }
}
