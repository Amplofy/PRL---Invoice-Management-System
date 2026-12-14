import assert from 'node:assert/strict'
import test from 'node:test'
import { extractInvoiceFromText, buildInvoiceExtraction } from '../src/lib/invoiceExtraction.ts'
import {
  emptyInvoiceTemplate,
  parseInvoiceTemplateLibrary,
  selectInvoiceTemplate,
  templateDefaultsFromMatrix,
} from '../src/lib/invoiceTemplates.ts'
import type { ExtractedFile } from '../src/lib/universalExtract.ts'

const baseOptions = { contracts: [], matrix: [] }

test('uses a vendor variant to map custom field labels', () => {
  const template = emptyInvoiceTemplate('Karachi tanker invoice', 'vendor-karachi', 'M/s Karachi Surveyors')
  template.fieldAliases = {
    invoice_no: ['Bill Ref No'],
    invoice_date: ['Bill Dated'],
    vendor_name: ['Surveyor'],
    amount: ['Txn Amount'],
    service_period: ['Billing Window'],
    description: ['Nature of Work'],
  }

  const result = extractInvoiceFromText(
    `Bill Ref No: KSI-2026-77
Bill Dated: 12-08-2026
Surveyor: M/s Karachi Surveyors
Nature of Work: Draft Survey
Txn Amount: 125,000
Billing Window: 01-08-2026 to 10-08-2026`,
    { ...baseOptions, templates: [template], vendorId: 'vendor-karachi' },
  )

  assert.equal(result.template?.name, 'Karachi tanker invoice')
  assert.equal(result.fields.invoice_no, 'KSI-2026-77')
  assert.equal(result.fields.invoice_date, '2026-08-12')
  assert.equal(result.fields.vendor_name, 'M/s Karachi Surveyors')
  assert.equal(result.fields.amount, 125_000)
  assert.equal(result.fields.service_from, '2026-08-01')
  assert.equal(result.fields.service_to, '2026-08-10')
})

test('uses variant column aliases to build service lines', () => {
  const template = emptyInvoiceTemplate('Lighterage table', 'vendor-karachi', 'M/s Karachi Surveyors')
  template.columnAliases = {
    description: ['Particulars'],
    amount: ['Gross Value'],
    product: ['Commodity'],
    t1: ['Main Head'],
    t2: ['Sub Head'],
    t3: ['Detail Head'],
  }
  const file: ExtractedFile = {
    fileName: 'karachi.csv',
    format: 'csv',
    groups: [
      {
        name: 'lines',
        rowCount: 1,
        rows: [
          {
            Particulars: 'Tanker Lighterage',
            'Gross Value': '150000',
            Commodity: 'HSD',
            'Main Head': 'Outward',
            'Sub Head': 'Tanker Handling',
            'Detail Head': 'Loading',
          },
        ],
        columns: ['Particulars', 'Gross Value', 'Commodity', 'Main Head', 'Sub Head', 'Detail Head'],
        source: 'csv',
        confidence: 0.95,
      },
    ],
    notes: [],
    textLength: 120,
  }

  const result = buildInvoiceExtraction([file], { ...baseOptions, templates: [template], vendorId: 'vendor-karachi' })
  assert.equal(result.services.length, 1)
  assert.equal(result.services[0]?.amount, '150000')
  assert.equal(result.services[0]?.product, 'HSD')
  assert.equal(result.services[0]?.t1, 'Outward')
  assert.equal(result.services[0]?.t2, 'Tanker Handling')
  assert.equal(result.services[0]?.t3, 'Loading')
})

test('selects the best variant for one vendor by phrase and priority', () => {
  const tanker = emptyInvoiceTemplate('Tanker invoice', 'vendor-1', 'Vendor One')
  tanker.matchPhrases = ['Tanker Lighterage']
  const survey = emptyInvoiceTemplate('Survey invoice', 'vendor-1', 'Vendor One')
  survey.matchPhrases = ['Draft Survey']

  const result = selectInvoiceTemplate([tanker, survey], 'Draft Survey at Port Qasim', 'vendor-1', ['scan.pdf'])
  assert.equal(result?.template.name, 'Survey invoice')

  survey.priority = 10
  survey.matchPhrases = ['Tanker Lighterage']
  const priority = selectInvoiceTemplate([tanker, survey], 'Tanker Lighterage at Port Qasim', 'vendor-1', ['scan.pdf'])
  assert.equal(priority?.template.name, 'Survey invoice')
})

test('does not apply another vendor’s only variant', () => {
  const template = emptyInvoiceTemplate('Other vendor layout', 'vendor-2', 'Vendor Two')
  const result = selectInvoiceTemplate([template], 'Invoice for Vendor One', 'vendor-1', ['scan.pdf'])
  assert.equal(result, null)
})

test('variant defaults fill a service when no matrix is available', () => {
  const template = emptyInvoiceTemplate('Default loading', 'vendor-1', 'Vendor One')
  template.defaults = templateDefaultsFromMatrix({
    id: 'row-1',
    t1: 'Outward',
    t2: 'Tanker Handling',
    t3: 'Loading',
    product_id: 'product-hsd',
    product_name: 'HSD',
    cost_element: 'CE-10',
    tanker_required: true,
    trips: true,
    locations: ['Port Qasim'],
  })
  const result = extractInvoiceFromText(
    `Invoice No: INV-2026-3001
Invoice Date: 12-08-2026
Vendor: Vendor One
Description: Loading charges
Amount: 80,000`,
    { ...baseOptions, templates: [template], vendorId: 'vendor-1' },
  )
  assert.equal(result.services[0]?.t1, 'Outward')
  assert.equal(result.services[0]?.t2, 'Tanker Handling')
  assert.equal(result.services[0]?.t3, 'Loading')
  assert.equal(result.services[0]?.product, 'HSD')
  assert.equal(result.services[0]?.cost_element, 'CE-10')
})

test('parses a saved variant library and ignores malformed entries', () => {
  const parsed = parseInvoiceTemplateLibrary(JSON.stringify({
    templates: [
      { id: 'a', name: 'Good', vendorId: 'v1', fieldAliases: { invoice_no: 'Bill Ref' } },
      null,
      'bad',
    ],
  }))
  assert.equal(parsed.templates.length, 1)
  assert.equal(parsed.templates[0]?.name, 'Good')
  assert.deepEqual(parsed.templates[0]?.fieldAliases.invoice_no, ['Bill Ref'])
  assert.equal(parsed.templates[0]?.enabled, true)
})
