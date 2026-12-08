import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  assertCanApprove,
  assertCanReject,
  assertDeletable,
  assertEditable,
  canApprove,
  needsSecondApproval,
  normalizeInvoiceFields,
} from '../src/services/invoiceRules.js'
import { isAccrualOpenStatus } from '../src/services/accrual.js'

const base = {
  invoice_no: 'INV-100',
  invoice_date: '2026-05-12',
  amount: 125000.555,
}

describe('normalizeInvoiceFields', () => {
  it('normalizes dates, money and optional fields', () => {
    const fields = normalizeInvoiceFields(
      { ...base, service_from: '2026-05-12', service_to: '2026-05-20', trips: '2', remarks: '  ok  ' },
      { partial: false },
    )
    assert.equal(fields.invoice_no, 'INV-100')
    assert.equal(fields.invoice_date, '2026-05-12')
    assert.equal(fields.service_from, '2026-05-12')
    assert.equal(fields.amount, 125000.56)
    assert.equal(fields.trips, 2)
    assert.equal(fields.remarks, 'ok')
  })

  it('rejects forbidden server-managed fields', () => {
    assert.throws(() => normalizeInvoiceFields({ ...base, status: 'Approved' }, { partial: false }), /cannot be changed/)
    assert.throws(() => normalizeInvoiceFields({ ...base, approved_by: 'x' }, { partial: false }), /cannot be changed/)
    assert.throws(() => normalizeInvoiceFields({ ...base, row_version: 2 }, { partial: false }), /cannot be changed/)
  })

  it('requires an invoice number and positive amount on create', () => {
    assert.throws(() => normalizeInvoiceFields({ amount: 10 }, { partial: false }), /invoice_no is required/)
    assert.throws(() => normalizeInvoiceFields({ invoice_no: 'A', amount: 0 }, { partial: false }), /greater than zero/)
    assert.throws(() => normalizeInvoiceFields({ invoice_no: 'A', amount: 0.001 }, { partial: false }), /at least 0.01/)
  })

  it('validates date order and contract ids', () => {
    assert.throws(
      () => normalizeInvoiceFields({ ...base, service_from: '2026-05-20', service_to: '2026-05-01' }, { partial: false }),
      /service_from cannot be after/,
    )
    assert.throws(
      () => normalizeInvoiceFields({ ...base, contract_id: 'not-a-uuid' }, { partial: false }),
      /valid UUID/,
    )
    assert.throws(
      () => normalizeInvoiceFields({ ...base, product_id: 'not-a-uuid' }, { partial: false }),
      /valid UUID/,
    )
    assert.deepEqual(
      normalizeInvoiceFields(
        { ...base, product_id: '00000000-0000-0000-0000-000000000501', product: '  Draft Survey  ' },
        { partial: false },
      ).product,
      'Draft Survey',
    )
  })

  it('only validates supplied fields on partial updates', () => {
    const fields = normalizeInvoiceFields({ remarks: 'note' }, { partial: true })
    assert.deepEqual(fields, { remarks: 'note' })
    assert.deepEqual(normalizeInvoiceFields({ contract_id: null }, { partial: true }), { contract_id: null })
  })
})

describe('invoice status rules', () => {
  it('only approves pending or draft invoices', () => {
    assert.equal(canApprove('Pending'), true)
    assert.equal(canApprove('Draft'), true)
    assert.equal(canApprove('Approved'), false)
    assert.throws(() => assertCanApprove('Paid'), /cannot be approved/)
    assert.throws(() => assertCanReject('Approved'), /cannot be rejected/)
  })

  it('locks paid and void invoices without master access', () => {
    assert.throws(() => assertEditable('Paid', false), /locked/)
    assert.throws(() => assertEditable('Void', false), /locked/)
    assertEditable('Paid', true)
    assert.throws(() => assertDeletable('Paid'), /cannot be deleted/)
  })

  it('requires a second approval only above the configured limit', () => {
    assert.equal(needsSecondApproval('Pending', 100, true, 50), true)
    assert.equal(needsSecondApproval('Pending', 100, true, 0), true)
    assert.equal(needsSecondApproval('Pending', 50, true, 50), false)
    assert.equal(needsSecondApproval('Pending', 100, false, 50), false)
    assert.equal(needsSecondApproval('Approved', 100, true, 50), false)
  })
})

describe('accrual statuses', () => {
  it('counts only pending and approved invoices', () => {
    assert.equal(isAccrualOpenStatus('Pending'), true)
    assert.equal(isAccrualOpenStatus('Approved'), true)
    assert.equal(isAccrualOpenStatus('Draft'), false)
    assert.equal(isAccrualOpenStatus('Rejected'), false)
    assert.equal(isAccrualOpenStatus('Void'), false)
    assert.equal(isAccrualOpenStatus('Paid'), false)
  })
})
