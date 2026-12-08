import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  paymentOrderBatchHtml,
  paymentOrderBlueprintHtml,
  type PoPrintBatchItem,
} from '../../frontend/src/lib/poBlueprint.js'
import { formatMoney } from '../../frontend/src/lib/format.js'

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

function item(serial: string, invoiceNo: string, amount: number): PoPrintBatchItem {
  return {
    order: {
      serial_no: serial,
      generated_at: '2026-07-30',
      released_via: 'cheque',
      release_reference: 'CHQ-1',
      invoices: {
        invoice_no: invoiceNo,
        invoice_date: '2026-07-27',
        processing_date: '2026-07-30',
        service_from: '2026-07-01',
        service_to: '2026-07-31',
        amount,
        cost_element: '51201',
      },
    },
    extras: {
      vendor: 'M/s Karachi Surveyors',
      amount,
      logoUrl: 'https://example.test/logo.png',
      costCenter: '11369',
    },
  }
}

describe('poBlueprint batch print', () => {
  it('keeps paise in default money formatting', () => {
    assert.equal(formatMoney(123.45), '123.45')
    assert.equal(formatMoney(123), '123')
    assert.equal(formatMoney(123.45, 2), '123.45')
    assert.equal(formatMoney(123.45, 0), '123')
    assert.equal(formatMoney(123, 2), '123.00')
    assert.equal(formatMoney(123.4, 2), '123.40')
  })

  it('renders one batch item and one sheet per selected order', () => {
    const html = paymentOrderBatchHtml([
      item('PO-1', 'INV-1', 100),
      item('PO-2', 'INV-2', 200),
      item('PO-3', 'INV-3', 300),
    ])
    assert.equal(count(html, 'class="batch-item"'), 3)
    assert.equal(count(html, 'class="sheet"'), 3)
  })

  it('breaks pages between sheets and not after the last one', () => {
    const html = paymentOrderBatchHtml([item('PO-1', 'INV-1', 100), item('PO-2', 'INV-2', 200)])
    assert.match(html, /break-after: page/)
    assert.match(html, /\.batch-item:last-child \{ break-after: auto; \}/)
  })

  it('leaves printing to the opener instead of embedding an inline script', () => {
    const batch = paymentOrderBatchHtml([item('PO-1', 'INV-1', 100), item('PO-2', 'INV-2', 200)])
    const single = paymentOrderBlueprintHtml(item('PO-1', 'INV-1', 100).order, item('PO-1', 'INV-1', 100).extras)
    for (const html of [batch, single]) {
      assert.equal(count(html, 'window.print()'), 0)
      assert.equal(count(html, '<script'), 0)
    }
  })

  it('keeps the single-order document to one sheet', () => {
    const { order, extras } = item('PO-1', 'INV-1', 100)
    const html = paymentOrderBlueprintHtml(order, extras)
    assert.equal(count(html, 'class="sheet"'), 1)
  })

  it('prints one service row per invoice service line with its own amount', () => {
    const { order, extras } = item('PO-1', 'INV-1', 350)
    assert.ok(order.invoices)
    order.invoices.services = [
      {
        t1: 'Inward',
        t2: 'Surveying',
        t3: 'Draft Survey',
        product: 'Draft Survey',
        location: 'Keamari',
        tanker_name: 'MT Alpha',
        trips: 2,
        service_from: '2026-07-01',
        service_to: '2026-07-31',
        cost_element: 'SUR',
        amount: 101,
      },
      { t1: 'Outward', t2: 'Tanker Handling', t3: 'Loading', cost_element: 'THL', amount: 251 },
    ]
    const html = paymentOrderBlueprintHtml(order, extras)
    assert.equal(count(html, 'Inward · Surveying · Draft Survey'), 1)
    assert.equal(count(html, 'Outward · Tanker Handling · Loading'), 1)
    assert.match(html, /Draft Survey · Keamari · MT Alpha 2 trips/)
    assert.equal(count(html, '>Location<'), 0)
    assert.match(html, />101\.00</)
    assert.match(html, />251\.00</)
    assert.match(html, /SUR/)
    assert.match(html, /THL/)
  })
})
