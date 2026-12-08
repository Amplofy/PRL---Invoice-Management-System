import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectImport, detectTypeForColumns, scoreImportType } from '../../frontend/src/lib/importDetect.ts'
import type { ParsedWorkbook, SourceColumn } from '../../frontend/src/lib/importParser.ts'

function col(header: string, samples: unknown[] = []): SourceColumn {
  return { key: header, letter: header.slice(0, 1).toUpperCase(), header, hidden: false, duplicate: false, samples }
}

test('detectTypeForColumns ranks invoice layouts as invoices', () => {
  const columns = [
    col('Invoice No', ['INV-1']),
    col('Invoice Date', ['2026-01-15']),
    col('Contract No', ['C-9']),
    col('Amount', ['1,250.00']),
    col('Remarks', ['ok']),
  ]
  const ranked = detectTypeForColumns(columns)
  assert.equal(ranked[0]?.type, 'invoices')
  assert.equal(ranked[0]?.requiredMapped, 4)
  assert.ok((ranked[0]?.score ?? 0) > 60)
})

test('detectTypeForColumns ranks contract layouts as contracts', () => {
  const columns = [
    col('Contract No', ['C-9']),
    col('Vendor Name', ['Acme']),
    col('Start Date', ['2026-01-01']),
    col('End Date', ['2026-12-31']),
    col('Contract Value', ['100000']),
  ]
  assert.equal(detectTypeForColumns(columns)[0]?.type, 'contracts')
})

test('detectTypeForColumns ranks vendor layouts as vendors', () => {
  const columns = [col('Vendor Name', ['Acme']), col('Email', ['a@example.com'])]
  assert.equal(detectTypeForColumns(columns)[0]?.type, 'vendors')
})

test('detectImport chooses the strongest sheet and target', () => {
  const workbook: ParsedWorkbook = {
    sheets: [
      {
        name: 'Notes',
        rowCount: 1,
        hiddenCols: [],
        matrix: [['Random notes'], ['nothing useful']],
      },
      {
        name: 'Invoices',
        rowCount: 3,
        hiddenCols: [],
        matrix: [
          ['Invoice No', 'Invoice Date', 'Contract No', 'Amount'],
          ['INV-1', '2026-01-15', 'C-9', '1250'],
          ['INV-2', '2026-01-16', 'C-9', '900'],
        ],
      },
    ],
  }
  const detection = detectImport(workbook)
  assert.equal(detection.sheetIndex, 1)
  assert.equal(detection.best?.type, 'invoices')
  assert.equal(detection.best?.headerRow, 0)
  assert.ok(scoreImportType(detection.best!.columns, 'invoices') > 0)
})
