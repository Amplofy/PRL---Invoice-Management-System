import assert from 'node:assert/strict'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { parseCsv } from '../src/services/parseCsv.js'
import { parseExcel, parseExcelGroups } from '../src/services/parseExcel.js'
import { extractPdfFields, parsePdf, parsePdfBundle, parsePdfGroups } from '../src/services/parsePdf.js'
import { parseFile } from '../src/services/parse.js'
import {
  detectHeaderRowIndex,
  inferColumns,
  matrixToRecords,
  mergeGroupRows,
  pickBestGroup,
  splitRepeatedHeaderTables,
  textToMatrix,
  trimTableEdges,
} from '../src/services/parseTable.js'

test('parseCsv parses basic CSV with headers', () => {
  const buf = Buffer.from('name,amount\nABC,100\nXYZ,200\n')
  const rows = parseCsv(buf)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]!.name, 'ABC')
  assert.equal(rows[1]!.amount, '200')
})

test('parseCsv skips empty lines', () => {
  const buf = Buffer.from('a,b\n1,2\n\n3,4\n')
  const rows = parseCsv(buf)
  assert.equal(rows.length, 2)
})

async function workbookBuffer(sheets: Array<{ name: string; rows: unknown[][] }>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name)
    for (const row of sheet.rows) ws.addRow(row)
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

test('parseExcel parses first worksheet', async () => {
  const buf = await workbookBuffer([{ name: 'Sheet1', rows: [['name', 'amount'], ['ABC', 100]] }])
  const rows = await parseExcel(buf)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.name, 'ABC')
})

test('parseExcelGroups keeps every sheet so the user can pick one', async () => {
  const buf = await workbookBuffer([
    { name: 'Alpha', rows: [['a'], [1]] },
    { name: 'Empty', rows: [] },
    { name: 'Beta', rows: [['b'], [2], [3]] },
  ])
  const groups = await parseExcelGroups(buf)
  assert.equal(groups.length, 3)
  assert.equal(groups[0]!.name, 'Alpha')
  assert.equal(groups[1]!.name, 'Empty')
  assert.equal(groups[1]!.rows.length, 0)
  assert.equal(groups[2]!.name, 'Beta')
  assert.equal(groups[2]!.rows.length, 2)
})

test('parseExcel finds a header row below a title banner', async () => {
  const buf = await workbookBuffer([
    {
      name: 'Sheet1',
      rows: [
        ['Monthly statement', '', ''],
        ['Invoice No', 'Amount', 'Date'],
        ['INV-1', '100', '2026-01-01'],
        ['INV-2', '200', '2026-01-02'],
      ],
    },
  ])
  const rows = await parseExcel(buf)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]!['Invoice No'], 'INV-1')
  assert.equal(rows[1]!.Amount, '200')
})

test('matrixToRecords and textToMatrix reconstruct uneven tables', () => {
  const matrix = textToMatrix('Rate    Description    Total\n12.5    Diesel haul    1000\n8      Water          400\n')
  assert.ok(matrix[0]!.length >= 3)
  const idx = detectHeaderRowIndex(matrix)
  assert.equal(idx, 0)
  const rows = matrixToRecords(matrix)
  assert.equal(rows.length, 2)
  assert.ok('Rate' in rows[0]!)
  assert.equal(String(rows[0]!.Rate), '12.5')
})

test('pickBestGroup prefers a real table over a raw dump', () => {
  const best = pickBestGroup([
    { name: 'cover', rows: [{ line: 'a' }, { line: 'b' }, { line: 'c' }] },
    { name: 'ledger', rows: [{ invoice: '1', amount: '10' }, { invoice: '2', amount: '20' }] },
  ])
  assert.equal(best?.name, 'ledger')
})

test('mergeGroupRows unions columns across selected pages', () => {
  const merged = mergeGroupRows([
    { rows: [{ a: 1, b: 2 }], columns: ['a', 'b'] },
    { rows: [{ a: 3, c: 4 }], columns: ['a', 'c'] },
  ])
  assert.deepEqual(merged.columns, ['a', 'b', 'c'])
  assert.equal(merged.rows.length, 2)
  assert.deepEqual(inferColumns(merged.rows).sort(), ['a', 'b', 'c'])
})

test('parsePdf extracts rows from tabular text PDF', async () => {
  const buf = Buffer.from(
    `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>endobj
4 0 obj<</Length 200>>stream
BT /F1 12 Tf 72 720 Td (invoice    amount    date) Tj
0 -20 Td (INV-001    1000      2026-01-01) Tj
0 -20 Td (INV-002    2000      2026-01-02) Tj
ET
endstream
endobj
trailer<</Root 1 0 R>>
%%EOF
`.trim()
  )
  const rows = await parsePdf(buf)
  assert.ok(rows.length >= 2, `expected >= 2 rows, got ${rows.length}`)
  const first = Object.values(rows[0]!)
  assert.ok(
    first.some((v) => String(v).includes('INV-001')),
    `expected INV-001 in row, got ${JSON.stringify(first)}`
  )
})

test('parsePdfGroups exposes every page for user selection', async () => {
  const buf = Buffer.from(
    `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>endobj
4 0 obj<</Length 200>>stream
BT /F1 12 Tf 72 720 Td (invoice    amount    date) Tj
0 -20 Td (INV-001    1000      2026-01-01) Tj
0 -20 Td (INV-002    2000      2026-01-02) Tj
ET
endstream
endobj
trailer<</Root 1 0 R>>
%%EOF
`.trim(),
  )
  const groups = await parsePdfGroups(buf)
  assert.ok(groups.length >= 1, 'expected at least one page group')
  assert.match(groups[0]!.name, /Page /)
})

test('trimTableEdges drops single-cell title and footer lines', () => {
  const trimmed = trimTableEdges([
    ['Monthly statement'],
    ['Invoice', 'Amount', 'Date'],
    ['INV-1', '100', '2026-01-01'],
    ['Page 1 of 1'],
  ])
  assert.equal(trimmed[0]![0], 'Invoice')
  assert.equal(trimmed[trimmed.length - 1]![0], 'INV-1')
})

test('splitRepeatedHeaderTables splits stacked tables that repeat the header', () => {
  const tables = splitRepeatedHeaderTables([
    ['Invoice', 'Amount'],
    ['INV-1', '100'],
    ['INV-2', '200'],
    ['Invoice', 'Amount'],
    ['INV-3', '300'],
  ])
  assert.equal(tables.length, 2)
  assert.equal(tables[0]!.length, 3)
  assert.equal(tables[1]!.length, 2)
  assert.equal(tables[1]![1]![0], 'INV-3')
})

test('parseFile dispatches by extension', async () => {
  const csv = await parseFile({ buffer: Buffer.from('a\n1\n'), originalname: 'x.csv' })
  assert.equal(csv.format, 'csv')
  const bad = parseFile({ buffer: Buffer.from('x'), originalname: 'x.txt' })
  await assert.rejects(bad, /Unsupported/)
})


test('extractPdfFields reads labelled invoice information without inventing values', () => {
  const fields = extractPdfFields(`
    Tax Invoice
    Invoice No: INV-2026-0042
    Invoice Date: 2026-02-14
    Contract No: SM-09-26
    Vendor: M/s Delta Marine Services
    Grand Total: 1,245,600.00
  `)
  const byLabel = new Map(fields.map((field) => [field.label, field.value]))
  assert.equal(byLabel.get('Invoice no'), 'INV-2026-0042')
  assert.equal(byLabel.get('Invoice date'), '2026-02-14')
  assert.equal(byLabel.get('Contract / PO'), 'SM-09-26')
  assert.equal(byLabel.get('Vendor / surveyor'), 'M/s Delta Marine Services')
  assert.equal(byLabel.get('Amount'), '1,245,600.00')
})

test('extractPdfFields ignores page titles and table headers', () => {
  const fields = extractPdfFields(`
    Tax Invoice - Page 1
    Invoice No Amount Date
    INV-001 1000 2026-01-01
  `)
  assert.equal(fields.length, 0)
})

test('parsePdfBundle exposes extraction method, confidence and document insights', async () => {
  const buf = Buffer.from(
    `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>endobj
4 0 obj<</Length 260>>stream
BT /F1 12 Tf 72 720 Td (Invoice No: INV-100) Tj
0 -20 Td (invoice    amount    date) Tj
0 -20 Td (INV-001    1000      2026-01-01) Tj
0 -20 Td (INV-002    2000      2026-01-02) Tj
ET
endstream
endobj
trailer<</Root 1 0 R>>
%%EOF
`.trim(),
  )
  const bundle = await parsePdfBundle(buf)
  assert.equal(bundle.document.pageCount, 1)
  assert.ok(bundle.document.textLength > 0)
  assert.ok(bundle.document.fields.some((field) => field.label === 'Invoice no'))
  assert.ok(bundle.groups.length >= 1)
  assert.ok(typeof bundle.groups[0]!.confidence === 'number')
  assert.ok(bundle.groups[0]!.source === 'table' || bundle.groups[0]!.source === 'text' || bundle.groups[0]!.source === 'lines')
})
