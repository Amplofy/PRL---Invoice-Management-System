import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { buildArchiveFileName } from '../src/services/archiveNaming.js'

test('archive names follow serial, invoice, report and entry date order', () => {
  assert.equal(
    buildArchiveFileName(
      { serialNo: '010 - 26', invoiceNo: 'AM-2026-6001', reportNo: '', entryDate: '2026-12-11' },
      'scan.pdf',
    ),
    '010-26-AM-2026-6001.pdf',
  )
  assert.equal(
    buildArchiveFileName(
      { serialNo: '010-26', reportNo: 'RPT-001', entryDate: '2026-12-11' },
      'summary.XLSX',
    ),
    '010-26-RPT-001.xlsx',
  )
})

test('archive names remove path separators and unsafe characters', () => {
  const name = buildArchiveFileName(
    { serialNo: '../010/26', invoiceNo: 'A:B*C?', entryDate: '2026-12-11' },
    'invoice.pdf',
  )
  assert.equal(name, '010-26-A-B-C.pdf')
  assert.equal(name.includes('/'), false)
  assert.equal(name.includes('..'), false)
})

test('archive store writes into the configured root and rejects traversal', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'prl-archive-'))
  process.env.ARCHIVE_ROOT = root
  try {
    const store = await import('../src/services/archiveStore.js')
    const browse = await store.browseArchive('')
    assert.ok(browse.folders.some((folder) => folder.path === 'Invoices'))

    const saved = await store.saveArchiveFiles({
      files: [{ buffer: Buffer.from('invoice body'), originalname: 'scan.pdf' }],
      folderPath: 'Invoices',
      meta: { serialNo: '010-26', invoiceNo: 'AM-2026-6001', entryDate: '2026-12-11' },
    })
    assert.equal(saved.folderPath, 'Invoices')
    assert.equal(saved.files[0]?.name, '010-26-AM-2026-6001.pdf')

    const after = await store.browseArchive('Invoices')
    assert.ok(after.files.some((file) => file.name === saved.files[0]?.name))

    await assert.rejects(
      () => store.browseArchive('../../etc'),
      (error: Error & { status?: number }) => error.status === 400,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
    delete process.env.ARCHIVE_ROOT
  }
})
