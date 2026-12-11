import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPoSerial } from '../src/services/poSerial.js'

const fixed = new Date('2026-07-04T05:06:07.890Z')

test('formats the default timestamp serial', () => {
  assert.equal(formatPoSerial('{prefix}{timestamp}', 'PO-', fixed), 'PO-1783141567890')
})

test('expands every documented token', () => {
  assert.equal(
    formatPoSerial('{prefix}{YYYY}/{YY}/{MM}/{DD}-{HH}{mm}{ss}', 'PAY-', fixed),
    'PAY-2026/26/07/04-050607',
  )
})

test('keeps literal text and falls back for an empty pattern', () => {
  assert.equal(formatPoSerial('PO-{YYYY}-{MM}', 'IGNORED-', fixed), 'PO-2026-07')
  assert.equal(formatPoSerial('   ', 'PO-', fixed), `PO-${fixed.getTime()}`)
})
