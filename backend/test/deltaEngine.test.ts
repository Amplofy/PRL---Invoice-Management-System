import assert from 'node:assert/strict'
import { test } from 'node:test'
import { customCandidate, keyCandidates, normalizeKey, parseDateLoose, profileFile } from '../../frontend/src/lib/deltaEngine.ts'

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
  return { columnsA, columnsB, bp: profileFile(BASE, columnsA), cp: profileFile(COMPARE, columnsB) }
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

test('date parsing accepts numeric, named and hyphenated month formats', () => {
  const expected = Date.UTC(2026, 5, 10)
  assert.equal(parseDateLoose('10-Jun-2026'), expected)
  assert.equal(parseDateLoose('10 Jun 2026'), expected)
  assert.equal(parseDateLoose('Jun 10, 2026'), expected)
  assert.equal(parseDateLoose('INV-001'), null)
  assert.equal(parseDateLoose('SM-09-26'), null)
})

test('profiling detects numeric columns and fill rates', () => {
  const profile = profileFile(BASE, Object.keys(BASE[0]!))
  const amount = profile.columns.find((column) => column.name === 'Amount')
  const qty = profile.columns.find((column) => column.name === 'Qty')
  assert.equal(amount?.kind, 'number')
  assert.equal(qty?.kind, 'number')
  assert.equal(amount?.fillRate, 1)
})
