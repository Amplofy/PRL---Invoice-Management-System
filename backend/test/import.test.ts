import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mapToColumn, validateVendorRow, validateContractRow } from '../src/services/importService.js'

test('mapToColumn prefers an exact header over a generic prefix match', () => {
  assert.equal(
    mapToColumn({ 'Invoice Date': '2026-01-01', 'Invoice No': 'A-1' }, ['invoiceno', 'invoice_no', 'invoicenumber', 'invoice']),
    'A-1',
  )
  assert.equal(mapToColumn({ 'Invoice Date': '2026-01-01' }, ['invoiceno', 'invoice_no', 'invoicenumber', 'invoice']), null)
  assert.equal(mapToColumn({ 'Approved Amount': '100' }, ['amount', 'value', 'invoiceamount']), null)
  assert.equal(mapToColumn({ 'Contract Value': '500' }, ['value', 'amount', 'invoiceamount']), null)
})

test('mapToColumn strips parenthetical units before matching', () => {
  assert.equal(mapToColumn({ 'Amount (PKR)': '1,000' }, ['amount', 'value']), '1,000')
  assert.equal(mapToColumn({ 'Invoice No (PKR)': 'A-1' }, ['invoiceno', 'invoice']), 'A-1')
})

test('validateVendorRow accepts valid vendor', () => {
  assert.deepEqual(validateVendorRow({ name: 'ABC Co' }), [])
})

test('validateVendorRow rejects missing name', () => {
  const errors = validateVendorRow({ vendor: '' })
  assert.ok(errors.length > 0)
})

test('validateContractRow accepts valid contract', () => {
  const errors = validateContractRow({
    contract_no: 'BH-LD-26',
    vendor_name: 'ABC',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    value: '5000000',
  })
  assert.deepEqual(errors, [])
})

test('validateContractRow accepts a currency-formatted value', () => {
  const errors = validateContractRow({
    contract_no: 'BH-LD-26',
    vendor_name: 'ABC',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    value: 'Rs 5,000,000',
  })
  assert.deepEqual(errors, [])
})

test('validateContractRow rejects end before start', () => {
  const errors = validateContractRow({
    contract_no: 'X',
    vendor_name: 'ABC',
    start_date: '2026-12-31',
    end_date: '2026-01-01',
    value: '100',
  })
  assert.ok(errors.some((e) => e.includes('End date')))
})

test('validateContractRow rejects negative value', () => {
  const errors = validateContractRow({
    contract_no: 'X',
    vendor_name: 'ABC',
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    value: '-5',
  })
  assert.ok(errors.some((e) => e.includes('positive')))
})
