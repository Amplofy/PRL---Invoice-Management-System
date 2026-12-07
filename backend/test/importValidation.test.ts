import assert from 'node:assert/strict'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { assertSafeImportRows, createImportFolder, saveImportFile } from '../src/services/importLibrary.js'
import {
  sanitizeFolderName,
  sanitizeImportFileName,
  validateImportFile,
} from '../src/services/importValidation.js'

async function workbookBuffer(rows: unknown[][], formula = false): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Data')
  for (const [index, row] of rows.entries()) {
    if (formula && index === 1) {
      ws.addRow([row[0], { formula: '1+1', result: 2 }])
    } else {
      ws.addRow(row)
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

function minimalPdf(body = 'BT /F1 12 Tf 72 720 Td (Invoice No: INV-100) Tj ET'): Buffer {
  return Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>endobj
4 0 obj<</Length 260>>stream
${body}
endstream
endobj
trailer<</Root 1 0 R>>
%%EOF`)
}

test('valid CSV passes every safety gate', async () => {
  const result = await validateImportFile({
    buffer: Buffer.from('Invoice No,Amount,Date\nINV-001,1000,2026-01-01\nINV-002,2000,2026-01-02\n'),
    originalname: 'invoices.csv',
  })
  assert.equal(result.format, 'csv')
  assert.equal(result.rowCount, 2)
  assert.equal(result.checksumSha256.length, 64)
  assert.ok(result.checks.every((check) => check.status !== 'fail'))
})

test('formula-like CSV cells are rejected before any database write', async () => {
  await assert.rejects(
    () => validateImportFile({
      buffer: Buffer.from('Invoice No,Amount\nINV-001,=cmd|calc\n'),
      originalname: 'evil.csv',
    }),
    (error: Error & { status?: number }) => error.status === 422 && /formula-like/.test(error.message),
  )
})

test('binary data disguised as CSV is rejected', async () => {
  await assert.rejects(
    () => validateImportFile({ buffer: Buffer.from('MZ\u0000\u0001binary'), originalname: 'fake.csv' }),
    (error: Error & { status?: number }) => error.status === 422 && /binary data/.test(error.message),
  )
})

test('a non-ZIP XLSX is rejected', async () => {
  await assert.rejects(
    () => validateImportFile({ buffer: Buffer.from('not a zip'), originalname: 'fake.xlsx' }),
    (error: Error & { status?: number }) => error.status === 422 && /ZIP signature/.test(error.message),
  )
})

test('valid XLSX passes and records rows', async () => {
  const buffer = await workbookBuffer([['Invoice No', 'Amount'], ['INV-001', 1000]])
  const result = await validateImportFile({ buffer, originalname: 'valid.xlsx' })
  assert.equal(result.format, 'xlsx')
  assert.equal(result.rowCount, 1)
  assert.ok(result.checks.some((check) => check.id === 'archive'))
})

test('XLSX formulas are rejected', async () => {
  const buffer = await workbookBuffer([['Invoice No', 'Amount'], ['INV-001', 0]], true)
  await assert.rejects(
    () => validateImportFile({ buffer, originalname: 'formula.xlsx' }),
    (error: Error & { status?: number }) => error.status === 422 && /formulas/.test(error.message),
  )
})

test('PDF active content is rejected', async () => {
  const buffer = Buffer.from('%PDF-1.4\n1 0 obj<</OpenAction 2 0 R>>endobj\n%%EOF')
  await assert.rejects(
    () => validateImportFile({ buffer, originalname: 'active.pdf' }),
    (error: Error & { status?: number }) => error.status === 422 && /automatic actions/.test(error.message),
  )
})

test('a static text PDF is accepted', async () => {
  const result = await validateImportFile({ buffer: minimalPdf(), originalname: 'invoice.pdf' })
  assert.equal(result.format, 'pdf')
  assert.ok(result.checks.some((check) => check.id === 'pdf-active'))
})

test('EICAR test signature is blocked', async () => {
  await assert.rejects(
    () => validateImportFile({
      buffer: Buffer.from('Invoice No\nEICAR-STANDARD-ANTIVIRUS-TEST-FILE\n'),
      originalname: 'eicar.csv',
    }),
    (error: Error & { status?: number }) => error.status === 422 && /EICAR/.test(error.message),
  )
})

test('database-bound rows are checked for formulas and control characters', () => {
  assert.doesNotThrow(() => assertSafeImportRows([{ invoice_no: 'INV-001', amount: -100 }]))
  assert.throws(
    () => assertSafeImportRows([{ invoice_no: 'INV-001', remarks: '=HYPERLINK("http://evil")' }]),
    /formula-like/,
  )
  assert.throws(
    () => assertSafeImportRows([{ invoice_no: 'INV-001', remarks: 'bad\u0000value' }]),
    /control characters/,
  )
})

test('invalid files never reach the storage or database layer', async () => {
  await assert.rejects(
    () => saveImportFile({
      buffer: Buffer.from('Invoice No,Amount\nINV-1,=cmd\n'),
      originalname: 'evil.csv',
      userId: '00000000-0000-0000-0000-000000000001',
    }),
    (error: Error & { status?: number }) => error.status === 422 && /formula-like/.test(error.message),
  )
})

test('unsafe folder names are rejected before a database call', async () => {
  await assert.rejects(
    () => createImportFolder({ name: '..', userId: '00000000-0000-0000-0000-000000000001' }),
    /parent-directory/,
  )
})

test('file and folder names cannot escape their storage paths', () => {
  assert.equal(sanitizeImportFileName('../../etc/passwd.csv'), 'passwd.csv')
  assert.equal(sanitizeFolderName('  Finance / 2026  '), 'Finance 2026')
  assert.throws(() => sanitizeFolderName('..'), /parent-directory/)
  assert.throws(() => sanitizeFolderName(''), /between 1 and 80/)
})
