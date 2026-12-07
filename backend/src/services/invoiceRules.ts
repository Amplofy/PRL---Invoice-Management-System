import { parseImportDate } from './calendarDate.js'

export const INVOICE_STATUSES = ['Draft', 'Pending', 'Approved', 'Rejected', 'Paid', 'Void'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

const WRITABLE_FIELDS = new Set([
  'serial_no',
  'processing_date',
  'contract_id',
  'invoice_no',
  'invoice_date',
  't1',
  't2',
  't3',
  'product_id',
  'product',
  'location',
  'tanker_name',
  'trips',
  'item_no',
  'cost_element',
  'service_from',
  'service_to',
  'amount',
  'remarks',
])

const FORBIDDEN_FIELDS = new Set([
  'id',
  'status',
  'approved_by',
  'approved_date',
  'approved_amount',
  'first_approved_by',
  'first_approved_at',
  'second_approved_by',
  'second_approved_at',
  'row_version',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
])

const DATE_FIELDS = new Set(['processing_date', 'invoice_date', 'service_from', 'service_to'])
const STRING_LIMITS: Record<string, number> = {
  serial_no: 80,
  invoice_no: 120,
  t1: 120,
  t2: 120,
  t3: 120,
  product: 160,
  location: 200,
  tanker_name: 200,
  item_no: 200,
  cost_element: 40,
  remarks: 2000,
}
// Postgres accepts any 8-4-4-4-12 hex UUID, including the deterministic seed ids.
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID.test(value)
}

export class InvoiceValidationError extends Error {
  status = 400
  constructor(message: string) {
    super(message)
    this.name = 'InvoiceValidationError'
  }
}

export type InvoiceFields = Record<string, string | number | null>

function cleanText(key: string, raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  const value = String(raw).trim()
  if (!value) return null
  const max = STRING_LIMITS[key] ?? 200
  if (value.length > max) throw new InvoiceValidationError(`${key} must be at most ${max} characters`)
  return value
}

function cleanDate(key: string, raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  const parsed = parseImportDate(raw)
  if (!parsed) throw new InvoiceValidationError(`${key} must be a valid date`)
  return parsed
}

function cleanAmount(raw: unknown): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) throw new InvoiceValidationError('amount must be a number')
  if (value <= 0) throw new InvoiceValidationError('amount must be greater than zero')
  if (value > 9_999_999_999_999) throw new InvoiceValidationError('amount is too large')
  const rounded = Math.round(value * 100) / 100
  if (rounded <= 0) throw new InvoiceValidationError('amount must be at least 0.01')
  return rounded
}

function cleanTrips(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) throw new InvoiceValidationError('trips must be a non-negative integer')
  return value
}

export function normalizeInvoiceFields(
  raw: Record<string, unknown>,
  opts: { partial: boolean },
): InvoiceFields {
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_FIELDS.has(key)) {
      throw new InvoiceValidationError(`${key} cannot be changed through the invoice form`)
    }
  }
  if (!opts.partial && !String(raw.invoice_no ?? '').trim()) {
    throw new InvoiceValidationError('invoice_no is required')
  }
  if (!opts.partial && raw.amount === undefined) {
    throw new InvoiceValidationError('amount is required')
  }

  const out: InvoiceFields = {}
  for (const key of WRITABLE_FIELDS) {
    if (opts.partial && !(key in raw)) continue
    if (key === 'amount') {
      out.amount = cleanAmount(raw.amount)
    } else if (key === 'trips') {
      out.trips = cleanTrips(raw.trips)
    } else if (key === 'contract_id' || key === 'product_id') {
      const value = cleanText(key, raw[key])
      if (value && !UUID.test(value)) throw new InvoiceValidationError(`${key} must be a valid UUID`)
      out[key] = value
    } else if (DATE_FIELDS.has(key)) {
      out[key] = cleanDate(key, raw[key])
    } else {
      out[key] = cleanText(key, raw[key])
    }
  }

  const from = String(out.service_from ?? '')
  const to = String(out.service_to ?? '')
  if (from && to && from > to) throw new InvoiceValidationError('service_from cannot be after service_to')
  return out
}

export function canApprove(status: string | null | undefined): boolean {
  return status === 'Pending' || status === 'Draft'
}

export function canReject(status: string | null | undefined): boolean {
  return status === 'Pending' || status === 'Draft'
}

export function assertCanApprove(status: string | null | undefined): void {
  if (!canApprove(status)) throw new InvoiceValidationError(`An invoice in ${status ?? 'unknown'} status cannot be approved`)
}

export function assertCanReject(status: string | null | undefined): void {
  if (!canReject(status)) throw new InvoiceValidationError(`An invoice in ${status ?? 'unknown'} status cannot be rejected`)
}

export function assertEditable(status: string | null | undefined, masterAccess: boolean): void {
  if (!masterAccess && (status === 'Paid' || status === 'Void')) {
    throw new InvoiceValidationError(`An invoice in ${status} status is locked`)
  }
}

export function assertDeletable(status: string | null | undefined): void {
  if (status === 'Paid') throw new InvoiceValidationError('Paid invoices cannot be deleted')
}

/** Second approval applies only above the configured auto-approval limit. */
export function needsSecondApproval(
  status: string | null | undefined,
  amount: number,
  required: boolean,
  autoApproveLimit: number,
): boolean {
  if (!required || !canApprove(status)) return false
  return autoApproveLimit <= 0 || amount > autoApproveLimit
}
