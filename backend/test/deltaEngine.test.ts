import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  customCandidate,
  keyCandidates,
  normalizeKey,
  parseDateLoose,
  profileFile,
  verify,
  type KeyCandidate,
} from '../../frontend/src/lib/deltaEngine.ts'
import { auditComparison } from '../../frontend/src/lib/deltaQuality.ts'
import { applyLinks, buildLink } from '../../frontend/src/lib/deltaLinks.ts'
import { buildDetailRows, type DeltaExportModel } from '../../frontend/src/lib/deltaExport.ts'

const BASE = [
  { 'Invoice No': 'INV-001', Qty: '100', Amount: '1,000.00', Date: '2026-01-01' },
  { 'Invoice No': 'INV-002', Qty: '200', Amount: '2,000.00', Date: '2026-01-03' },
  { 'Invoice No': 'INV-003', Qty: '300', Amount: '3,000.00', Date: '2026-01-05' },
]

const COMPARE = [
  { Invoice: 'INV 001', Qty: '101', Amount: '1000', Date: '2026-01-02' },
  { Invoice: 'INV 002', Qty: '200', Amount: '2000', Date: '2026-01-03' },
  { Invoice: 'INV 003', Qty: '300', Amount: '3000', Date: '2026-01-05' },
]

function prepared() {
  const columnsA = Object.keys(BASE[0]!)
  const columnsB = Object.keys(COMPARE[0]!)
  const bp = profileFile(BASE, columnsA)
  const cp = profileFile(COMPARE, columnsB)
  return { columnsA, columnsB, bp, cp }
}

test('smart key normalisation tolerates invoice punctuation and spacing', () => {
  assert.equal(normalizeKey('INV-001'), normalizeKey('INV 001'))
  assert.notEqual(normalizeKey('INV-001', 'strict'), normalizeKey('INV 001', 'strict'))
})

test('key discovery aligns formatted invoice numbers on the smart key', () => {
  const { bp, cp } = prepared()
  const candidates = keyCandidates(BASE, COMPARE, bp, cp, 'smart')
  const exact = candidates.find((candidate) => candidate.strategy === 'exact' && candidate.baseCols[0] === 'Invoice No')
  assert.ok(exact)
  assert.equal(exact.matchRate, 1)
})

test('strict keys do not align formatted invoice numbers', () => {
  const smart = customCandidate(BASE, COMPARE, 'exact', ['Invoice No'], ['Invoice'], 'smart')
  const strict = customCandidate(BASE, COMPARE, 'exact', ['Invoice No'], ['Invoice'], 'strict')
  assert.equal(smart.matchRate, 1)
  assert.equal(strict.matchRate, 0)
})

test('verification reports numeric delta, percentage and date delta', () => {
  const { bp, cp } = prepared()
  const candidate = customCandidate(BASE, COMPARE, 'exact', ['Invoice No'], ['Invoice'], 'smart')
  const outcome = verify(
    BASE,
    COMPARE,
    bp,
    cp,
    candidate,
    [
      { baseCol: 'Qty', compareCol: 'Qty', targetUnit: 'auto' },
      { baseCol: 'Date', compareCol: 'Date', targetUnit: 'auto' },
    ],
    { numericTolerance: 0, dateToleranceDays: 0, keyMode: 'smart' },
    [],
  )
  assert.equal(outcome.summary.mismatchRows, 1)
  const first = outcome.rows[0]!
  const qty = first.cells.find((cell) => cell.column === 'Qty')!
  assert.equal(qty.delta, 1)
  assert.equal(Math.round(qty.deltaPct! * 100) / 100, 1)
  const date = first.cells.find((cell) => cell.column === 'Date')!
  assert.equal(date.deltaDays, 1)
})

test('date parsing accepts numeric, named and hyphenated month formats', () => {
  const expected = Date.UTC(2026, 5, 10)
  assert.equal(parseDateLoose('10-Jun-2026'), expected)
  assert.equal(parseDateLoose('10 Jun 2026'), expected)
  assert.equal(parseDateLoose('Jun 10, 2026'), expected)
  assert.equal(parseDateLoose('INV-001'), null)
  assert.equal(parseDateLoose('SM-09-26'), null)
})

test('date tolerance accepts a one-day drift', () => {
  const { bp, cp } = prepared()
  const candidate = customCandidate(BASE, COMPARE, 'exact', ['Invoice No'], ['Invoice'], 'smart')
  const outcome = verify(
    BASE,
    COMPARE,
    bp,
    cp,
    candidate,
    [{ baseCol: 'Date', compareCol: 'Date', targetUnit: 'auto' }],
    { numericTolerance: 0, dateToleranceDays: 1, keyMode: 'smart' },
    [],
  )
  assert.equal(outcome.summary.mismatchRows, 0)
  assert.equal(outcome.rows[0]!.status, 'match')
})

test('duplicate keys stay deterministic and unmatched rows are reported', () => {
  const base = [
    { id: 'A1', value: '1' },
    { id: 'A1', value: '2' },
  ]
  const compare = [{ id: 'A1', value: '1' }]
  const bp = profileFile(base, ['id', 'value'])
  const cp = profileFile(compare, ['id', 'value'])
  const candidate = customCandidate(base, compare, 'exact', ['id'], ['id'], 'smart')
  const outcome = verify(
    base,
    compare,
    bp,
    cp,
    candidate,
    [{ baseCol: 'value', compareCol: 'value', targetUnit: 'auto' }],
    { numericTolerance: 0, dateToleranceDays: 0, keyMode: 'smart' },
    [],
  )
  assert.equal(outcome.summary.missingInCompare, 1)
  assert.equal(outcome.summary.matchedRows, 1)
})

test('quality audit flags duplicate keys and reports a score', () => {
  const base = [
    { id: 'A1', value: '1' },
    { id: 'A1', value: '2' },
    { id: '', value: '3' },
  ]
  const compare = [{ id: 'A1', value: '1' }]
  const bp = profileFile(base, ['id', 'value'])
  const cp = profileFile(compare, ['id', 'value'])
  const candidate: KeyCandidate = customCandidate(base, compare, 'exact', ['id'], ['id'], 'smart')
  const outcome = verify(
    base,
    compare,
    bp,
    cp,
    candidate,
    [{ baseCol: 'value', compareCol: 'value', targetUnit: 'auto' }],
    { numericTolerance: 0, dateToleranceDays: 0, keyMode: 'smart' },
    [],
  )
  const quality = auditComparison({
    baseRows: base,
    compareRows: compare,
    baseProfile: bp,
    compareProfile: cp,
    candidate,
    outcome,
    pairs: [{ baseCol: 'value', compareCol: 'value', confidence: 'high' }],
  })
  assert.ok(quality.score < 90)
  assert.equal(quality.stats.duplicateBaseKeys, 1)
  assert.equal(quality.stats.blankBaseKeys, 1)
  assert.equal(quality.checks.find((check) => check.id === 'duplicate-keys')?.status, 'fail')
})

test('linked data left-joins by normalised key and tracks coverage', () => {
  const base = [{ id: 'INV-001', qty: 1 }, { id: 'INV-002', qty: 2 }]
  const link = buildLink('A', {
    label: 'Tank dips',
    fileName: 'dips.csv',
    format: 'csv',
    groupName: 'Sheet1',
    baseKey: 'id',
    linkKey: 'Invoice',
    columns: ['Dip'],
    rows: [
      { Invoice: 'INV 001', Dip: 12.5 },
      { Invoice: 'INV 002', Dip: 13.1 },
    ],
  })
  const linked = applyLinks(base, ['id', 'qty'], [link])
  assert.equal(linked.rows[0]!['Tank dips · Dip'], 12.5)
  assert.equal(linked.links[0]!.matched, 2)
  assert.equal(linked.links[0]!.unmatched, 0)
})

test('export detail rows include exact, normalised and delta values', () => {
  const { bp, cp } = prepared()
  const candidate = customCandidate(BASE, COMPARE, 'exact', ['Invoice No'], ['Invoice'], 'smart')
  const pairs = [{ baseCol: 'Qty', compareCol: 'Qty', confidence: 'high' as const }]
  const outcome = verify(
    BASE,
    COMPARE,
    bp,
    cp,
    candidate,
    [{ baseCol: 'Qty', compareCol: 'Qty', targetUnit: 'auto' }],
    { numericTolerance: 0, dateToleranceDays: 0, keyMode: 'smart' },
    [],
  )
  const quality = auditComparison({
    baseRows: BASE,
    compareRows: COMPARE,
    baseProfile: bp,
    compareProfile: cp,
    candidate,
    outcome,
    pairs,
  })
  const model: DeltaExportModel = {
    baseName: 'a.xlsx',
    compareName: 'b.pdf',
    generatedAt: '2026-01-01T00:00:00.000Z',
    cadence: 'Weekly review',
    candidate,
    pairs,
    outcome,
    quality,
    sources: [],
    visibleRows: outcome.rows,
  }
  const detail = buildDetailRows(model, outcome.rows)
  assert.equal(detail.length, 3)
  assert.equal(detail[0]!['File A'], '100')
  assert.equal(detail[0]!['File B'], '101')
  assert.equal(detail[0]!.Delta, 1)
  assert.equal(detail[0]!['Delta %'], 1)
})
