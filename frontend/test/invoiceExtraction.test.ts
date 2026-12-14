import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseAmountValue,
  parseDateValue,
  parsePeriodValue,
  scanLabeledLine,
} from '../src/lib/invoiceText.ts'
import {
  buildInvoiceExtraction,
  extractInvoiceFromText,
  type InvoiceExtractionOptions,
} from '../src/lib/invoiceExtraction.ts'
import type { ExtractedFile } from '../src/lib/universalExtract.ts'

const contracts: InvoiceExtractionOptions['contracts'] = [
  {
    id: 'contract-1',
    contract_no: 'PRL/CNT/2026/014',
    value: 1_000_000,
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    vendor: 'M/s Abdul Moiz Enterprises',
    service: 'Survey',
    status: 'Open',
    services: [
      { t1: 'Operations', t2: 'Survey', t3: 'Draft Survey' },
      { t1: 'Operations', t2: 'Survey', t3: 'Waiting Charges' },
    ],
  },
]

const matrix: InvoiceExtractionOptions['matrix'] = [
  {
    id: 'matrix-1',
    t1: 'Operations',
    t2: 'Survey',
    t3: 'Draft Survey',
    cost_element: 'OPEX-SURVEY',
    tanker_required: true,
    trips: true,
    locations: ['Port Qasim'],
    product_id: 'product-1',
    product_name: 'Draft Survey',
    product_code: 'DS-01',
  },
  {
    id: 'matrix-2',
    t1: 'Operations',
    t2: 'Survey',
    t3: 'Waiting Charges',
    cost_element: 'OPEX-WAITING',
    tanker_required: false,
    trips: false,
    locations: ['Port Qasim'],
    product_id: 'product-2',
    product_name: 'Waiting Charges',
    product_code: 'WC-01',
  },
]

const baseOptions: InvoiceExtractionOptions = {
  contracts,
  matrix,
  existingInvoices: [],
  today: '2026-11-24',
}

function invoiceFile(text: string, confidence = 0.9): ExtractedFile {
  return {
    fileName: 'invoice-scan.pdf',
    format: 'pdf',
    groups: [
      {
        name: 'Page 1',
        rowCount: text.split(/\r?\n/).length,
        rows: [],
        columns: ['Paragraph'],
        source: 'text',
        confidence,
        textPreview: text.slice(0, 900),
      },
    ],
    notes: [],
    textLength: text.length,
    document: {
      pageCount: 1,
      pagesWithText: 0,
      pagesScanned: [1],
      pagesOcred: [1],
      tableCount: 0,
      textLength: text.length,
      fields: [],
      text,
      ocrConfidence: confidence,
      ocrEngine: 'tesseract',
    },
  }
}

test('parses money, dates and service periods without assuming one layout', () => {
  assert.equal(parseAmountValue('Rs. 1,234.50'), 1234.5)
  assert.equal(parseAmountValue('(2,500.00)'), -2500)
  assert.deepEqual(parseDateValue('05-06-2026'), { iso: '2026-06-05', ambiguous: true })
  assert.deepEqual(parseDateValue('2026-06-05'), { iso: '2026-06-05', ambiguous: false })
  assert.deepEqual(parseDateValue('5 June 2026'), { iso: '2026-06-05', ambiguous: false })
  assert.deepEqual(parsePeriodValue('01-06-2026 to 30-06-2026'), { from: '2026-06-01', to: '2026-06-30' })
  assert.deepEqual(parsePeriodValue('June 2026'), { from: '2026-06-01', to: '2026-06-30' })
  assert.deepEqual(parsePeriodValue('June 01 - June 30, 2026'), { from: '2026-06-01', to: '2026-06-30' })
  assert.deepEqual(parsePeriodValue('01-30 June 2026'), { from: '2026-06-01', to: '2026-06-30' })
})

test('keeps a full description when a label word appears inside the value', () => {
  const values = scanLabeledLine('Description: Draft Survey at Port Qasim')
  assert.deepEqual(values, [
    { field: 'description', value: 'Draft Survey at Port Qasim', raw: 'Description: Draft Survey at Port Qasim' },
  ])
})

test('extracts a representative invoice and matches its contract and service', () => {
  const result = extractInvoiceFromText(
    `TAX INVOICE
Invoice No: INV-2026-014
Invoice Date: 05-06-2026
Contract No: PRL/CNT/2026/014
Vendor: M/s Abdul Moiz Enterprises
Tanker: MT Karachi Star
No. of Trips: 2
Service Period: 01-06-2026 to 30-06-2026
Description: Draft Survey at Port Qasim
Amount: 250,000.00
Subtotal: 250,000.00
Sales Tax: 0.00
Grand Total: 250,000.00`,
    baseOptions,
  )

  assert.equal(result.fields.invoice_no, 'INV-2026-014')
  assert.equal(result.fields.invoice_date, '2026-06-05')
  assert.equal(result.fields.contract_id, 'contract-1')
  assert.equal(result.fields.amount, 250_000)
  assert.equal(result.fields.service_from, '2026-06-01')
  assert.equal(result.fields.service_to, '2026-06-30')
  assert.equal(result.services.length, 1)
  assert.equal(result.services[0]?.t1, 'Operations')
  assert.equal(result.services[0]?.t2, 'Survey')
  assert.equal(result.services[0]?.t3, 'Draft Survey')
  assert.equal(result.services[0]?.product_id, 'product-1')
  assert.equal(result.services[0]?.location, 'Port Qasim')
  assert.equal(result.services[0]?.tanker_name, 'MT Karachi Star')
  assert.equal(result.services[0]?.trips, '2')
  assert.equal(result.services[0]?.amount, '250000')
  assert.equal(result.anomalies.some((anomaly) => anomaly.severity === 'error'), false)
  assert.ok(result.confidence >= 0.75)
})

test('builds multiple service lines from a pipe-delimited table', () => {
  const result = extractInvoiceFromText(
    `Invoice No INV-2026-100
Date 12/06/2026
Contract No PRL/CNT/2026/014
Vendor M/s Abdul Moiz Enterprises
Service Period 01/06/2026 to 30/06/2026
Description | Amount
Draft Survey | 100,000.00
Waiting charges | 50,000.00
Total | 150,000.00`,
    baseOptions,
  )

  assert.equal(result.fields.amount, 150_000)
  assert.equal(result.services.length, 2)
  assert.deepEqual(result.services.map((service) => service.t3), ['Draft Survey', 'Waiting Charges'])
  assert.deepEqual(result.services.map((service) => service.amount), ['100000', '50000'])
  assert.equal(result.anomalies.some((anomaly) => anomaly.severity === 'error'), false)
})

test('flags conflicting invoice numbers and totals across a document', () => {
  const result = extractInvoiceFromText(
    `Invoice No: INV-2026-001
Invoice No: INV-2026-002
Invoice Date: 05-06-2026
Contract No: PRL/CNT/2026/014
Vendor: M/s Abdul Moiz Enterprises
Description: Draft Survey
Amount: 100,000
Grand Total: 125,000`,
    baseOptions,
  )

  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Conflicting invoice numbers'), true)
  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Conflicting invoice totals'), true)
})

test('detects duplicates, future dates, limits and missing contracts', () => {
  const result = extractInvoiceFromText(
    `Invoice No: INV-2026-014
Invoice Date: 31-12-2027
Description: Draft Survey
Amount: 2,000,000`,
    {
      ...baseOptions,
      existingInvoices: [{ id: 'existing', invoice_no: 'INV-2026-014', amount: 10, status: 'Approved', contract_id: 'contract-1' }],
      maxInvoiceAmount: 1_000_000,
    },
  )

  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Duplicate invoice number'), true)
  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Future invoice date'), true)
  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Invoice exceeds maximum amount'), true)
  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Contract not identified'), true)
})

test('warns about low OCR confidence and keeps the extracted text for review', () => {
  const result = buildInvoiceExtraction(
    [
      invoiceFile(
        `Invoice No: INV-2026-777
Invoice Date: 05-06-2026
Contract No: PRL/CNT/2026/014
Vendor: M/s Abdul Moiz Enterprises
Description: Draft Survey
Amount: 100,000`,
        0.42,
      ),
    ],
    baseOptions,
  )

  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Low OCR confidence'), true)
  assert.equal(result.documents[0]?.ocrPages, 1)
  assert.match(result.text, /INV-2026-777/)
})

test('does not treat a table header as an invoice value', () => {
  assert.deepEqual(scanLabeledLine('Invoice No Invoice Date Contract No Vendor Tanker Location Description Service From Service To Amount'), [])
  assert.deepEqual(scanLabeledLine('Invoice No\tINV-2026-9010'), [
    { field: 'invoice_no', value: 'INV-2026-9010', raw: 'Invoice No INV-2026-9010' },
  ])
})

test('normalizes a combined contract/PO label from a PDF or OCR field', () => {
  const result = extractInvoiceFromText(
    `Invoice No: INV-2026-9011
Invoice Date: 12-08-2026
Contract / PO: PRL/CNT/2026/014
Vendor: M/s Abdul Moiz Enterprises
Description: Draft Survey
Amount: 100,000`,
    baseOptions,
  )
  assert.equal(result.fields.contract_no, 'PRL/CNT/2026/014')
})

test('ignores page and word-count metadata when reading OCR paragraphs', () => {
  const result = buildInvoiceExtraction(
    [
      {
        fileName: 'ocr.pdf',
        format: 'pdf',
        groups: [
          {
            name: 'Page 1 · paragraphs',
            rowCount: 3,
            rows: [
              { Paragraph: 'Description: Loading at Port Qasim', Page: 1, Words: 5 },
              { Paragraph: 'Amount: 300,000.00', Page: 1, Words: 2 },
              { Paragraph: 'Grand Total: 300,000.00', Page: 1, Words: 3 },
            ],
            columns: ['Paragraph', 'Page', 'Words'],
            source: 'ocr',
            confidence: 0.9,
          },
        ],
        notes: [],
        textLength: 120,
        document: {
          pageCount: 1,
          pagesWithText: 0,
          pagesScanned: [1],
          pagesOcred: [1],
          tableCount: 0,
          textLength: 120,
          fields: [],
          text: 'Description: Loading at Port Qasim\nAmount: 300,000.00\nGrand Total: 300,000.00',
          ocrConfidence: 0.9,
          ocrEngine: 'tesseract',
        },
      },
    ],
    baseOptions,
  )
  assert.equal(result.fields.amount, 300_000)
  assert.equal(result.services.length, 1)
  assert.equal(result.services[0]?.amount, '300000')
  assert.equal(result.services[0]?.t3, '')
})

test('combines a main invoice table with a supporting service table without stealing its line totals', () => {
  const main: ExtractedFile = {
    fileName: 'invoice.csv',
    format: 'csv',
    groups: [
      {
        name: 'invoice',
        rowCount: 1,
        rows: [
          {
            'Invoice No': 'INV-2026-9012',
            'Invoice Date': '12-08-2026',
            'Contract No': 'PRL/CNT/2026/014',
            Vendor: 'M/s Abdul Moiz Enterprises',
            Description: 'Draft Survey',
            'Service From': '01-08-2026',
            'Service To': '10-08-2026',
            Amount: '400000',
          },
        ],
        columns: ['Invoice No', 'Invoice Date', 'Contract No', 'Vendor', 'Description', 'Service From', 'Service To', 'Amount'],
        source: 'csv',
        confidence: 0.96,
      },
    ],
    notes: [],
    textLength: 200,
  }
  const support: ExtractedFile = {
    fileName: 'support.csv',
    format: 'csv',
    groups: [
      {
        name: 'support',
        rowCount: 1,
        rows: [{ Description: 'Waiting Charges', Amount: '150000', 'Service From': '01-08-2026', 'Service To': '10-08-2026' }],
        columns: ['Description', 'Amount', 'Service From', 'Service To'],
        source: 'csv',
        confidence: 0.96,
      },
    ],
    notes: [],
    textLength: 120,
  }

  const result = buildInvoiceExtraction([main, support], baseOptions)
  assert.equal(result.fields.amount, 550_000)
  assert.deepEqual(result.services.map((service) => service.amount), ['400000', '150000'])
  assert.equal(result.anomalies.some((anomaly) => anomaly.title === 'Conflicting invoice totals'), false)
  assert.equal(result.services.some((service) => service.amount === '10'), false)
})
