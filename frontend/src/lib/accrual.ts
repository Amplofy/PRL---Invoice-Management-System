import { invoiceBudgetFy, isAccrualOpenStatus, isClosedFiscalYear } from './fiscal'
import { invoiceApprovedAmount, poReleasedAmount } from './paymentOrder'

export const RELEASED_VIA = [
  { value: 'cheque', label: 'Cheque' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'rtgs', label: 'RTGS' },
  { value: 'other', label: 'Other' },
] as const

export type ReleasedVia = (typeof RELEASED_VIA)[number]['value']

export function releasedViaLabel(value: string | null | undefined): string {
  if (!value) return ''
  return RELEASED_VIA.find((o) => o.value === value)?.label ?? value
}

export function parseReleasedVia(raw: unknown): ReleasedVia | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  return RELEASED_VIA.some((o) => o.value === s) ? (s as ReleasedVia) : null
}

export function isUnpaidPriorYearInvoice(
  invoice: { invoice_date?: string | null; service_from?: string | null; service_to?: string | null; status?: string | null },
  asOf = new Date(),
): boolean {
  const fy = invoiceBudgetFy(invoice)
  if (!fy || !isClosedFiscalYear(fy, asOf)) return false
  return isAccrualOpenStatus(invoice.status)
}

export function invoiceAccrualAmount(inv: { amount?: unknown; approved_amount?: unknown }): number {
  // Same zero-means-unset rule as POs: a blank approved_amount keeps the
  // invoice amount in play for accrual.
  return invoiceApprovedAmount(inv)
}

export interface AccrualInvoice {
  id?: string
  invoice_date?: string | null
  service_from?: string | null
  service_to?: string | null
  status?: string | null
  amount?: unknown
  approved_amount?: unknown
}

export interface AccrualPo {
  status?: unknown
  released_amount?: unknown
  amount?: unknown
  invoices?: {
    invoice_date?: string | null
    service_from?: string | null
    service_to?: string | null
    amount?: unknown
    approved_amount?: unknown
  } | null
}

export interface AccrualSnapshot {
  fy: string
  unpaid: number
  consumed: number
  computed: number
  override: number | null
  secured: number
  balance: number
}

export function accrualForFy(
  fy: string,
  invoices: AccrualInvoice[],
  paymentOrders: AccrualPo[],
  override: number | null,
): AccrualSnapshot {
  const round = (value: number) => Math.round(value * 100) / 100
  const ofFy = invoices.filter((i) => invoiceBudgetFy(i) === fy)
  const unpaid = round(
    ofFy
      .filter((i) => isAccrualOpenStatus(i.status))
      .reduce((s, i) => s + invoiceAccrualAmount(i), 0),
  )
  const consumed = round(
    paymentOrders.reduce((s, p) => {
      if (invoiceBudgetFy(p.invoices ?? {}) !== fy) return s
      return s + poReleasedAmount(p)
    }, 0),
  )
  const computed = round(unpaid + consumed)
  const secured = override != null && Number.isFinite(override) ? round(Number(override)) : computed
  return { fy, unpaid, consumed, computed, override, secured, balance: round(secured - consumed) }
}

export function isBudgetIncrease(previous: number | undefined, next: number): boolean {
  const round = (value: number) => Math.round(value * 100) / 100
  const prev = round(Number(previous ?? 0) || 0)
  return prev > 0 && round(next) > prev
}
