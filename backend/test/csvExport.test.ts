import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toCSV } from '../../frontend/src/lib/export.ts'

test('toCSV neutralises spreadsheet formula injection', () => {
  const csv = toCSV([{ formula: '=1+1', plus: '+SUM(A1)', minus: '-CMD', safe: -42, text: 'ok' }])
  assert.equal(csv, "formula,plus,minus,safe,text\n'=1+1,'+SUM(A1),'-CMD,-42,ok")
})

test('toCSV still quotes commas and newlines', () => {
  assert.equal(toCSV([{ a: 'x,y', b: 'line\nbreak' }]), 'a,b\n"x,y","line\nbreak"')
})
