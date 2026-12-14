import assert from 'node:assert/strict'
import test from 'node:test'
import { buildArchiveFileName } from '../src/lib/archiveNaming.ts'

test('archive preview uses serial, invoice, report and entry date', () => {
  assert.equal(
    buildArchiveFileName(
      { serialNo: '010 - 26', invoiceNo: 'AM-2026-6001', reportNo: '', entryDate: '2026-12-11' },
      'scan.pdf',
    ),
    '010-26-AM-2026-6001.pdf',
  )
})

test('archive preview sanitizes unsafe name characters', () => {
  assert.equal(
    buildArchiveFileName(
      { serialNo: '../010/26', invoiceNo: 'A:B*C?', entryDate: '2026-12-11' },
      'invoice.pdf',
    ),
    '010-26-A-B-C.pdf',
  )
})
