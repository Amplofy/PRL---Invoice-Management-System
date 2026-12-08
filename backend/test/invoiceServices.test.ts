import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { legacyServiceRows, serviceSnapshot, type NormalizedInvoiceService } from '../src/services/invoiceServices.js'

function line(over: Partial<NormalizedInvoiceService>): NormalizedInvoiceService {
  return {
    line_no: 1,
    t1: 'Inward',
    t2: 'Surveying',
    t3: 'Draft Survey',
    product_id: null,
    product: null,
    location: null,
    tanker_name: null,
    trips: null,
    cost_element: 'SUR',
    service_from: '2026-07-01',
    service_to: '2026-07-10',
    amount: 100,
    ...over,
  }
}

describe('invoice service snapshots', () => {
  it('uses the first line for service fields and the full range for the period', () => {
    const snapshot = serviceSnapshot([
      line({ line_no: 1, amount: 100, service_from: '2026-07-01', service_to: '2026-07-10' }),
      line({ line_no: 2, t1: 'Outward', cost_element: 'THL', amount: 250, service_from: '2026-06-28', service_to: '2026-07-15' }),
    ])
    assert.equal(snapshot.t1, 'Inward')
    assert.equal(snapshot.cost_element, 'SUR')
    assert.equal(snapshot.service_from, '2026-06-28')
    assert.equal(snapshot.service_to, '2026-07-15')
    assert.equal(snapshot.amount, 350)
  })

  it('synthesises a legacy line from a single-service invoice', () => {
    const rows = legacyServiceRows({
      t1: 'Storage',
      t2: 'Stock Measurement',
      t3: 'Tank Dipping',
      cost_element: 'SM',
      service_from: '2026-05-01',
      service_to: '2026-05-12',
      amount: '410000.50',
    })
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.t1, 'Storage')
    assert.equal(rows[0]!.amount, 410000.5)
  })

  it('returns no lines when the invoice has no service type', () => {
    assert.deepEqual(legacyServiceRows({ amount: 10 }), [])
  })
})
