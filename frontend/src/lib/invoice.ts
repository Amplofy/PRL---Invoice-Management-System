import { formatMoney } from './format'
import { fiscalYearLabel } from './fiscal'
import { calendarDateAtNoon, parseCalendarYmd, todayCalendarYmd } from './calendarDate'
import { invoiceApprovedAmount } from './paymentOrder'

export interface Product {
  id: string
  code: string
  name: string
  category: string
  unit: string
  description: string
  status: 'Active' | 'Inactive'
  created_at?: string
  updated_at?: string
}

export interface ServiceMatrixRow {
  id: string
  t1: string
  t2: string | null
  t3: string | null
  product_id?: string | null
  product_name?: string | null
  product_code?: string | null
  product_status?: string | null
  cost_element: string | null
  tanker_required: boolean
  trips: boolean
  locations?: string[] | null
}

export interface ContractLite {
  id: string
  contract_no: string
  value: number
  start_date: string | null
  end_date: string | null
  vendor: string | null
  service: string | null
  status?: string | null
  services?: Array<{
    id?: string
    t1: string
    t2: string | null
    t3: string | null
    product_id?: string | null
    product_name?: string | null
    product_code?: string | null
  }>
}

export interface Utilization {
  used: number
  remaining: number
  pct: number
  count: number
}

export interface UtilizationInvoice {
  id?: string
  invoice_no?: string | null
  serial_no?: string | null
  processing_date?: string | null
  invoice_date?: string | null
  amount: number
  approved_amount?: unknown
  status: string
  contract_id: string | null
}

export interface InvoiceFormLike {
  invoice_no?: string | null
  invoice_date?: string | null
  contract_id?: string | null
  t1?: string | null
  t2?: string | null
  t3?: string | null
  product_id?: string | null
  product?: string | null
  location?: string | null
  tanker_name?: string | null
  service_from?: string | null
  service_to?: string | null
  amount?: number | string | null
}

export interface ValidationIssue {
  field: string
  message: string
}

export interface InvoiceServiceLike {
  line_no?: number
  t1?: string | null
  t2?: string | null
  t3?: string | null
  product_id?: string | null
  product?: string | null
  location?: string | null
  tanker_name?: string | null
  trips?: string | number | null
  cost_element?: string | null
  service_from?: string | null
  service_to?: string | null
  amount?: string | number | null
}

export interface InvoiceServiceDraft {
  t1: string
  t2: string
  t3: string
  product_id: string
  product: string
  location: string
  tanker_name: string
  trips: string
  cost_element: string
  service_from: string
  service_to: string
  amount: string
}

export function emptyInvoiceServiceDraft(): InvoiceServiceDraft {
  return {
    t1: '',
    t2: '',
    t3: '',
    product_id: '',
    product: '',
    location: '',
    tanker_name: '',
    trips: '',
    cost_element: '',
    service_from: '',
    service_to: '',
    amount: '',
  }
}

export function invoiceServiceDrafts(invoice: InvoiceServiceLike & { services?: InvoiceServiceLike[] | null }): InvoiceServiceDraft[] {
  const rows = Array.isArray(invoice.services) && invoice.services.length ? invoice.services : invoice.t1 ? [invoice] : []
  if (!rows.length) return [emptyInvoiceServiceDraft()]
  return rows.map((row) => ({
    t1: row.t1 ?? '',
    t2: row.t2 ?? '',
    t3: row.t3 ?? '',
    product_id: row.product_id ?? '',
    product: row.product ?? '',
    location: row.location ?? '',
    tanker_name: row.tanker_name ?? '',
    trips: row.trips == null ? '' : String(row.trips),
    cost_element: row.cost_element ?? '',
    service_from: (row.service_from ?? '').slice(0, 10),
    service_to: (row.service_to ?? '').slice(0, 10),
    amount: row.amount == null ? '' : String(row.amount),
  }))
}

export function serviceDraftTotal(services: InvoiceServiceLike[]): number {
  return Math.round(services.reduce((sum, service) => sum + (Number(service.amount) || 0), 0) * 100) / 100
}

export function serviceDraftPayload(service: InvoiceServiceDraft) {
  return {
    t1: service.t1,
    t2: service.t2 || null,
    t3: service.t3 || null,
    product_id: service.product_id || null,
    product: service.product || null,
    location: service.location || null,
    tanker_name: service.tanker_name || null,
    trips: service.trips ? Number(service.trips) : null,
    cost_element: service.cost_element || null,
    service_from: service.service_from || null,
    service_to: service.service_to || null,
    amount: Number(service.amount) || 0,
  }
}

export interface ValidateInvoiceOptions {
  matrix: ServiceMatrixRow[]
  contracts?: ContractLite[]
  allInvoices?: UtilizationInvoice[]
  excludeInvoiceId?: string
  duplicateCheck?: boolean
  maxInvoiceAmount?: number
  futureDateAllowed?: boolean
  relaxContractWindow?: boolean
  /** When supplied, each line is validated instead of the legacy single-service fields. */
  services?: InvoiceServiceLike[]
}

/** Contract usage: operationally approved or already paid. */
export function countsTowardUtilization(status: string | null | undefined): boolean {
  const s = String(status ?? '')
  return s === 'Approved' || s === 'Accepted' || s === 'Paid'
}

/** Signed off by operations, including invoices whose payment has been released. */
export function isSignedOff(status: string | null | undefined): boolean {
  const s = String(status ?? '')
  return s === 'Approved' || s === 'Accepted' || s === 'Paid'
}

export function t1Options(matrix: ServiceMatrixRow[]): string[] {
  return Array.from(new Set(matrix.map((m) => m.t1))).sort()
}

export function t2Options(matrix: ServiceMatrixRow[], t1: string | null | undefined): string[] {
  if (!t1) return []
  return Array.from(
    new Set(matrix.filter((m) => m.t1 === t1).map((m) => m.t2 ?? '').filter(Boolean)),
  ).sort() as string[]
}

export function t3Options(
  matrix: ServiceMatrixRow[],
  t1: string | null | undefined,
  t2: string | null | undefined,
): string[] {
  if (!t1) return []
  const rows = t2
    ? matrix.filter((m) => m.t1 === t1 && (m.t2 ?? '') === t2)
    : matrix.filter((m) => m.t1 === t1)
  return Array.from(new Set(rows.map((m) => m.t3 ?? '').filter(Boolean))).sort() as string[]
}

export function productOptions(
  matrix: ServiceMatrixRow[],
  t1: string | null | undefined,
  t2: string | null | undefined,
  t3: string | null | undefined,
): Array<{ value: string; label: string; code: string | null }> {
  if (!t1) return []
  const rows = matrix.filter(
    (m) => m.t1 === t1 && (m.t2 ?? '') === (t2 ?? '') && (m.t3 ?? '') === (t3 ?? '') && m.product_id,
  )
  const seen = new Set<string>()
  const out: Array<{ value: string; label: string; code: string | null }> = []
  for (const row of rows) {
    if (!row.product_id || seen.has(row.product_id)) continue
    seen.add(row.product_id)
    out.push({
      value: row.product_id,
      label: row.product_name ?? row.product_code ?? 'Product',
      code: row.product_code ?? null,
    })
  }
  return out.sort((a, b) => a.label.localeCompare(b.label))
}

export function productLabel(
  matrix: ServiceMatrixRow[],
  t1: string | null | undefined,
  t2: string | null | undefined,
  t3: string | null | undefined,
  productId: string | null | undefined,
): string | null {
  if (!productId) return null
  return productOptions(matrix, t1, t2, t3).find((p) => p.value === productId)?.label ?? null
}

export function matrixRowFor(
  matrix: ServiceMatrixRow[],
  t1: string | null | undefined,
  t2: string | null | undefined,
  t3: string | null | undefined,
  productId?: string | null,
): ServiceMatrixRow | undefined {
  if (!t1) return undefined
  const rows = matrix.filter(
    (m) => m.t1 === t1 && (m.t2 ?? '') === (t2 ?? '') && (m.t3 ?? '') === (t3 ?? ''),
  )
  if (productId) return rows.find((m) => m.product_id === productId) ?? rows[0]
  return rows[0]
}

export function resolveCostElement(
  matrix: ServiceMatrixRow[],
  t1: string | null | undefined,
  t2: string | null | undefined,
  t3: string | null | undefined,
  productId?: string | null,
): string | null {
  return matrixRowFor(matrix, t1, t2, t3, productId)?.cost_element ?? null
}

/** Deduplicate catalog locations while preserving first-seen spelling. */
export function normalizeLocations(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,;\n]/)
      : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of list) {
    const s = String(item ?? '').trim()
    if (!s) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
  }
  return out
}

export function catalogLocations(row: ServiceMatrixRow | null | undefined): string[] {
  return normalizeLocations(row?.locations)
}

export function locationOptions(
  matrix: ServiceMatrixRow[],
  t1: string | null | undefined,
  t2: string | null | undefined,
  t3: string | null | undefined,
  productId?: string | null,
): string[] {
  return catalogLocations(matrixRowFor(matrix, t1, t2, t3, productId))
}

/** Open and not past end_date. Closed / Expired / lapsed contracts are excluded. */
export function isSelectableContract(
  c: { status?: string | null; end_date?: string | null },
  asOf = new Date(),
): boolean {
  const status = String(c.status ?? 'Open')
  if (status === 'Closed' || status === 'Expired') return false
  if (c.end_date) {
    const end = new Date(`${c.end_date}T23:59:59`)
    if (!Number.isNaN(end.getTime()) && end < asOf) return false
  }
  return true
}

export function contractStatusLabel(c: { status?: string | null; end_date?: string | null }): string | null {
  if (String(c.status ?? '') === 'Closed') return 'Closed'
  if (String(c.status ?? '') === 'Expired') return 'Expired'
  if (c.end_date) {
    const end = new Date(`${c.end_date}T23:59:59`)
    if (!Number.isNaN(end.getTime()) && end < new Date()) return 'Expired'
  }
  return null
}

/** Catalog rows allowed on a contract. Empty until a contract is chosen. */
export function matrixForContract(
  matrix: ServiceMatrixRow[],
  contract: {
    service?: string | null
    services?: Array<{
      id?: string
      t1: string
      t2: string | null
      t3: string | null
      product_id?: string | null
    }>
  } | null,
): ServiceMatrixRow[] {
  if (!contract) return []
  const linked = contract.services ?? []
  if (linked.length > 0) {
    const byTriple = matrix.filter((m) =>
      linked.some(
        (s) =>
          s.t1 === m.t1 &&
          (s.t2 ?? '') === (m.t2 ?? '') &&
          (s.t3 ?? '') === (m.t3 ?? '') &&
          (s.product_id ? m.product_id === s.product_id : true),
      ),
    )
    if (byTriple.length) return byTriple
  }
  if (!linked.length && contract.service) {
    const names = String(contract.service)
      .split(/[,;/]+/)
      .map((value) => value.trim())
      .filter(Boolean)
    const rows = matrix.filter((m) => names.includes(m.t2 ?? ''))
    if (rows.length) return rows
  }
  return []
}

export function contractUtilization(
  invoices: UtilizationInvoice[],
  contract: Pick<ContractLite, 'value'> | null | undefined,
  contractId: string,
  excludeInvoiceId?: string,
): Utilization {
  const matched = invoices.filter(
    (i) => i.contract_id === contractId && i.id !== excludeInvoiceId,
  )
  const approved = matched.filter((i) => countsTowardUtilization(i.status))
  const used = Math.round(approved.reduce((s, i) => s + invoiceApprovedAmount(i), 0) * 100) / 100
  const value = Number(contract?.value ?? 0)
  const remaining = Math.round((value - used) * 100) / 100
  const pct = value > 0 ? (used / value) * 100 : 0
  return { used, remaining, pct, count: matched.length }
}

export function utilizationTone(pct: number): 'ok' | 'warn' | 'err' {
  if (pct > 90) return 'err'
  if (pct > 70) return 'warn'
  return 'ok'
}

function validateServiceFields(
  service: InvoiceServiceLike,
  prefix: string,
  opts: ValidateInvoiceOptions,
  contract: ContractLite | null,
  issues: ValidationIssue[],
): void {
  const field = (name: string) => `${prefix}${name}`
  const t1 = service.t1 ?? ''
  const t2 = service.t2 ?? ''
  const t3 = service.t3 ?? ''
  const serviceFrom = (service.service_from ?? '').slice(0, 10)
  const serviceTo = (service.service_to ?? '').slice(0, 10)
  const amount = Number(service.amount ?? 0) || 0
  const tripsText = service.trips == null ? '' : String(service.trips).trim()
  const trips = tripsText === '' ? null : Number(tripsText)

  if (!t1) issues.push({ field: field('t1'), message: 'Type is required' })
  if (!t2) issues.push({ field: field('t2'), message: 'Service is required' })
  if (!t3) issues.push({ field: field('t3'), message: 'Detail is required' })
  if (trips != null && (!Number.isInteger(trips) || trips < 0)) {
    issues.push({ field: field('trips'), message: 'Trips must be a non-negative whole number' })
  }

  const scopedMatrix = contract ? matrixForContract(opts.matrix, contract) : opts.matrix
  if (contract && scopedMatrix.length === 0) {
    issues.push({ field: field('t1'), message: 'This contract has no linked services' })
  }
  const products = productOptions(scopedMatrix, t1, t2, t3)
  if (products.length > 0) {
    if (!service.product_id) issues.push({ field: field('product_id'), message: 'Product is required for this service' })
    else if (!products.some((p) => p.value === service.product_id)) {
      issues.push({ field: field('product_id'), message: 'Product is not valid for this Type / Service / Detail' })
    }
  }

  const row = matrixRowFor(scopedMatrix, t1, t2, t3, service.product_id)
  if (contract && scopedMatrix.length > 0 && t1 && !row) {
    issues.push({ field: field('t1'), message: 'Service is not available on the selected contract' })
  }
  if (row?.tanker_required && !(service.tanker_name ?? '').trim()) {
    issues.push({ field: field('tanker_name'), message: 'Tanker Name is required for this service' })
  }

  const locs = catalogLocations(row)
  if (locs.length > 0) {
    const loc = (service.location ?? '').trim()
    if (!loc) {
      issues.push({ field: field('location'), message: 'Location is required for this service' })
    } else if (!locs.some((l) => l.toLowerCase() === loc.toLowerCase())) {
      issues.push({ field: field('location'), message: 'Location is not valid for this Type / Service / Detail' })
    }
  }

  if (!serviceFrom) issues.push({ field: field('service_from'), message: 'Service From date is required' })
  if (!serviceTo) issues.push({ field: field('service_to'), message: 'Service To date is required' })
  if (serviceFrom && serviceTo && serviceTo < serviceFrom) {
    issues.push({ field: field('service_to'), message: 'Service To must be on or after Service From' })
  }

  if (contract && !opts.relaxContractWindow) {
    if (contract.start_date && serviceFrom && serviceFrom < contract.start_date) {
      issues.push({ field: field('service_from'), message: 'Service From is before contract start' })
    }
    if (contract.end_date && serviceTo && serviceTo > contract.end_date) {
      issues.push({ field: field('service_to'), message: 'Service To is after contract end' })
    }
  }

  if (amount <= 0) issues.push({ field: field('amount'), message: 'Amount must be greater than zero' })
  else if (Math.round(amount * 100) / 100 <= 0) {
    issues.push({ field: field('amount'), message: 'Amount must be at least 0.01' })
  }
}

export function validateInvoice(
  form: InvoiceFormLike,
  opts: ValidateInvoiceOptions,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const services = opts.services && opts.services.length ? opts.services : null
  const amount = services ? serviceDraftTotal(services) : Number(form.amount ?? 0) || 0
  const invoiceNo = (form.invoice_no ?? '').trim()
  const contract = opts.contracts?.find((c) => c.id === form.contract_id) ?? null

  if (!invoiceNo) issues.push({ field: 'invoice_no', message: 'Invoice number is required' })
  if (!form.contract_id) issues.push({ field: 'contract_id', message: 'Contract is required' })

  if (!form.invoice_date) issues.push({ field: 'invoice_date', message: 'Invoice date is required' })
  else if (!opts.futureDateAllowed) {
    const today = todayCalendarYmd()
    if (form.invoice_date > today)
      issues.push({ field: 'invoice_date', message: 'Future invoice dates are not allowed' })
  }

  if (services) {
    services.forEach((service, index) => validateServiceFields(service, `services.${index}.`, opts, contract, issues))
  } else {
    validateServiceFields(form, '', opts, contract, issues)
  }

  if (
    opts.duplicateCheck &&
    invoiceNo &&
    opts.allInvoices?.some(
      (i) =>
        i.id !== opts.excludeInvoiceId &&
        (i.invoice_no ?? '').toLowerCase() === invoiceNo.toLowerCase(),
    )
  ) {
    issues.push({
      field: 'invoice_no',
      message: 'Invoice number already exists in the system',
    })
  }

  if (amount <= 0) {
    if (!services) issues.push({ field: 'amount', message: 'Amount must be greater than zero' })
  } else if (opts.maxInvoiceAmount !== undefined && amount > opts.maxInvoiceAmount) {
    issues.push({
      field: 'amount',
      message: `Amount exceeds maximum ${formatMoney(opts.maxInvoiceAmount)}`,
    })
  } else if (contract && Number(contract.value ?? 0) > 0) {
    const util = contractUtilization(opts.allInvoices ?? [], contract, contract.id, opts.excludeInvoiceId)
    if (amount > util.remaining) {
      issues.push({
        field: 'amount',
        message: `Invoice amount exceeds remaining contract balance (${formatMoney(util.remaining)})`,
      })
    }
  }

  return issues
}

export interface SerialInvoiceLike {
  id?: string
  processing_date?: string | null
  invoice_date?: string | null
  serial_no?: string | null
}

function serialAnchorDate(inv: SerialInvoiceLike): string | null | undefined {
  return inv.processing_date || inv.invoice_date
}

/**
 * Fiscal year tag (YY) for a date. Pakistan FY runs July-June and is labelled
 * by its starting year, e.g. 2026-08 -> 26 (FY26 = Jul 2026 - Jun 2027).
 */
export function fiscalYearTag(dateStr: string | undefined | null): string {
  const d = dateStr ? calendarDateAtNoon(dateStr) ?? new Date(dateStr) : new Date()
  const safe = Number.isNaN(d.getTime()) ? new Date() : d
  return fiscalYearLabel(safe).replace(/^FY/i, '').padStart(2, '0')
}

/**
 * Next serial number in the "XXX - YY" format, where XXX is the running
 * invoice count for the Gregorian year of the processing date and YY is the
 * fiscal-year tag. Picks up the highest existing ordinal so deleted rows
 * cannot cause duplicates.
 */
export function nextSerialNo(
  processingDate: string | undefined | null,
  invoices: SerialInvoiceLike[],
  excludeId?: string,
): string {
  const d = processingDate ? calendarDateAtNoon(processingDate) ?? new Date(processingDate) : new Date()
  const safe = Number.isNaN(d.getTime()) ? new Date() : d
  const year = parseCalendarYmd(processingDate ?? '')?.y ?? safe.getFullYear()

  let maxOrdinal = 0
  let count = 0
  for (const i of invoices) {
    if (excludeId && i.id === excludeId) continue
    const raw = serialAnchorDate(i)
    const parts = raw ? parseCalendarYmd(raw) : null
    const idate = parts ? null : raw ? new Date(raw) : null
    const y = parts?.y ?? (idate && !Number.isNaN(idate.getTime()) ? idate.getFullYear() : null)
    if (y !== year) continue
    count += 1
    const m = (i.serial_no ?? '').trim().match(/^(\d+)/)
    if (m) maxOrdinal = Math.max(maxOrdinal, Number(m[1]))
  }

  const ordinal = Math.max(maxOrdinal + 1, count + 1)
  return `${String(ordinal).padStart(3, '0')} - ${fiscalYearTag(processingDate)}`
}
