import { getSupabase } from '../config/supabase.js'
import { HttpError } from '../middleware/error.js'
import { firstEmbed } from './embed.js'
import { isUuid } from './invoiceRules.js'
import { publicDbError } from './dbErrors.js'

export type NormalizedInvoiceService = {
  line_no: number
  t1: string
  t2: string | null
  t3: string | null
  product_id: string | null
  product: string | null
  location: string | null
  tanker_name: string | null
  trips: number | null
  cost_element: string | null
  service_from: string | null
  service_to: string | null
  amount: number
}

export type InvoiceServiceSnapshot = {
  t1: string | null
  t2: string | null
  t3: string | null
  product_id: string | null
  product: string | null
  location: string | null
  tanker_name: string | null
  trips: number | null
  cost_element: string | null
  service_from: string | null
  service_to: string | null
  amount: number
}

type MatrixRow = {
  id: string
  t1: string
  t2: string | null
  t3: string | null
  product_id: string | null
  cost_element: string | null
  tanker_required: boolean
  trips: boolean
  locations: string[] | null
  products?: { name?: string | null } | Array<{ name?: string | null }> | null
}

type ContractServiceRow = {
  t1: string
  t2: string | null
  t3: string | null
  product_id: string | null
}

function text(raw: unknown, field: string, max = 200): string | null {
  if (raw === null || raw === undefined) return null
  const value = String(raw).trim()
  if (!value) return null
  if (value.length > max) throw new HttpError(400, `${field} is too long`)
  return value
}

function requiredText(raw: unknown, field: string, max = 200): string {
  const value = text(raw, field, max)
  if (!value) throw new HttpError(400, `${field} is required`)
  return value
}

function dateOnly(raw: unknown, field: string): string | null {
  const value = text(raw, field, 10)
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, `${field} must be YYYY-MM-DD`)
  return value
}

function money(raw: unknown, field: string): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) throw new HttpError(400, `${field} must be greater than zero`)
  if (value > 9_999_999_999_999) throw new HttpError(400, `${field} is too large`)
  const rounded = Math.round(value * 100) / 100
  if (rounded <= 0) throw new HttpError(400, `${field} must be at least 0.01`)
  return rounded
}

function trips(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) throw new HttpError(400, 'trips must be a non-negative integer')
  return value
}

function sameTriple(a: { t1: string; t2: string | null; t3: string | null }, b: { t1: string; t2: string | null; t3: string | null }) {
  return a.t1 === b.t1 && (a.t2 ?? '') === (b.t2 ?? '') && (a.t3 ?? '') === (b.t3 ?? '')
}

export function serviceSnapshot(services: NormalizedInvoiceService[]): InvoiceServiceSnapshot {
  const first = services[0]!
  return {
    t1: first.t1,
    t2: first.t2,
    t3: first.t3,
    product_id: first.product_id,
    product: first.product,
    location: first.location,
    tanker_name: first.tanker_name,
    trips: first.trips,
    cost_element: first.cost_element,
    service_from: services.map((s) => s.service_from).filter(Boolean).sort()[0] ?? first.service_from,
    service_to: services.map((s) => s.service_to).filter(Boolean).sort().at(-1) ?? first.service_to,
    amount: Math.round(services.reduce((sum, s) => sum + s.amount, 0) * 100) / 100,
  }
}

/**
 * Validate and normalize service lines against the contract's service catalog.
 * Only services linked to the selected contract (or its contract-level service
 * fallback) are accepted; cost element and product are taken from the matrix.
 */
export async function normalizeInvoiceServices(
  contractId: string | null | undefined,
  raw: unknown,
  allowOutsideContract = false,
): Promise<NormalizedInvoiceService[]> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpError(400, 'At least one service line is required')
  }
  if (!contractId || !isUuid(contractId)) {
    throw new HttpError(400, 'Select a contract before adding service lines')
  }

  const supabase = getSupabase()
  const [{ data: contract, error: contractError }, { data: linkedRows }, { data: matrixRows }] =
    await Promise.all([
      supabase.from('contracts').select('id, service, start_date, end_date').eq('id', contractId).maybeSingle(),
      supabase.from('contract_services').select('t1, t2, t3, product_id').eq('contract_id', contractId),
      supabase
        .from('service_matrix')
        .select('id, t1, t2, t3, product_id, cost_element, tanker_required, trips, locations, products(name)'),
    ])
  if (contractError || !contract) throw new HttpError(400, 'Contract not found')

  const matrix = (matrixRows ?? []) as MatrixRow[]
  const linked = (linkedRows ?? []) as ContractServiceRow[]
  let allowed: MatrixRow[] = []
  if (linked.length) {
    allowed = matrix.filter((row) =>
      linked.some((service) => sameTriple(service, row) && (!service.product_id || service.product_id === row.product_id)),
    )
  }
  if (!allowed.length && !linked.length && contract.service) {
    const names = String(contract.service)
      .split(/[,;/]+/)
      .map((value) => value.trim())
      .filter(Boolean)
    allowed = matrix.filter((row) => names.includes(row.t2 ?? ''))
  }
  if (!allowed.length) {
    throw new HttpError(400, 'This contract has no service catalog rows; add services to the contract first')
  }

  return raw.map((entry, index) => {
    const line = (entry ?? {}) as Record<string, unknown>
    const lineNo = index + 1
    const t1 = requiredText(line.t1, `Service ${lineNo} type 1`, 120)
    const t2 = requiredText(line.t2, `Service ${lineNo} type 2`, 120)
    const t3 = requiredText(line.t3, `Service ${lineNo} type 3`, 120)
    const rawProductId = text(line.product_id, `Service ${lineNo} product`, 36)
    if (rawProductId && !isUuid(rawProductId)) {
      throw new HttpError(400, `Service ${lineNo} product must be a valid UUID`)
    }

    const candidates = allowed.filter((row) => row.t1 === t1 && (row.t2 ?? '') === t2 && (row.t3 ?? '') === t3)
    if (!candidates.length) {
      throw new HttpError(400, `Service ${lineNo} (${t1} / ${t2} / ${t3}) is not covered by the selected contract`)
    }

    let match: MatrixRow | undefined
    if (rawProductId) {
      match = candidates.find((row) => row.product_id === rawProductId)
      if (!match) throw new HttpError(400, `Service ${lineNo} product is not valid for this service type`)
    } else if (candidates.length === 1) {
      match = candidates[0]
    } else if (candidates.some((row) => row.product_id)) {
      throw new HttpError(400, `Service ${lineNo} product is required`)
    } else {
      match = candidates[0]
    }
    if (!match) throw new HttpError(400, `Service ${lineNo} is not covered by the selected contract`)

    const product = firstEmbed(match.products) as { name?: string | null } | null
    const catalog = (match.locations ?? []).map((value) => String(value).trim()).filter(Boolean)
    let location = text(line.location, `Service ${lineNo} location`)
    if (catalog.length) {
      if (!location && catalog.length === 1) location = catalog[0]!
      if (!location) throw new HttpError(400, `Service ${lineNo} location is required`)
      if (!catalog.some((value) => value.toLowerCase() === location!.toLowerCase())) {
        throw new HttpError(400, `Service ${lineNo} location is not valid for this service type`)
      }
    }

    const tankerName = text(line.tanker_name, `Service ${lineNo} tanker name`)
    if (match.tanker_required && !tankerName) {
      throw new HttpError(400, `Service ${lineNo} tanker name is required`)
    }

    const serviceFrom = dateOnly(line.service_from, `Service ${lineNo} service from`)
    const serviceTo = dateOnly(line.service_to, `Service ${lineNo} service to`)
    if (!serviceFrom) throw new HttpError(400, `Service ${lineNo} service from is required`)
    if (!serviceTo) throw new HttpError(400, `Service ${lineNo} service to is required`)
    if (serviceFrom > serviceTo) {
      throw new HttpError(400, `Service ${lineNo} service from cannot be after service to`)
    }
    if (!allowOutsideContract) {
      const contractStart = String(contract.start_date ?? '').slice(0, 10)
      const contractEnd = String(contract.end_date ?? '').slice(0, 10)
      if (contractStart && serviceFrom < contractStart) {
        throw new HttpError(400, `Service ${lineNo} service from is before contract start`)
      }
      if (contractEnd && serviceTo > contractEnd) {
        throw new HttpError(400, `Service ${lineNo} service to is after contract end`)
      }
    }
    const amount = money(line.amount, `Service ${lineNo} amount`)
    if (amount <= 0) {
      throw new HttpError(400, `Service ${lineNo} amount must be greater than zero`)
    }

    return {
      line_no: lineNo,
      t1,
      t2,
      t3,
      product_id: match.product_id ?? null,
      product: product?.name ?? (match.product_id ? null : text(line.product, `Service ${lineNo} product name`, 160)),
      location,
      tanker_name: tankerName,
      trips: match.trips ? trips(line.trips) : null,
      cost_element: match.cost_element ?? null,
      service_from: serviceFrom,
      service_to: serviceTo,
      amount,
    }
  })
}

export async function saveInvoiceServices(
  supabase: ReturnType<typeof getSupabase>,
  invoiceId: string,
  services: NormalizedInvoiceService[],
): Promise<void> {
  if (!services.length) return
  const now = new Date().toISOString()
  const { error } = await supabase.from('invoice_services').insert(
    services.map((service) => ({
      ...service,
      invoice_id: invoiceId,
      updated_at: now,
    })),
  )
  if (error) throw new HttpError(400, publicDbError(error, 'Could not save invoice services.'))
}

export async function replaceInvoiceServices(
  supabase: ReturnType<typeof getSupabase>,
  invoiceId: string,
  services: NormalizedInvoiceService[],
): Promise<void> {
  if (services.length) {
    const now = new Date().toISOString()
    const { error } = await supabase.from('invoice_services').upsert(
      services.map((service) => ({
        ...service,
        invoice_id: invoiceId,
        updated_at: now,
      })),
      { onConflict: 'invoice_id,line_no' },
    )
    if (error) throw new HttpError(400, publicDbError(error, 'Could not save invoice services.'))
  }

  const keep = services.map((service) => service.line_no)
  let prune = supabase.from('invoice_services').delete().eq('invoice_id', invoiceId)
  if (keep.length) prune = prune.not('line_no', 'in', `(${keep.join(',')})`)
  const { error: pruneError } = await prune
  if (pruneError) throw new HttpError(400, publicDbError(pruneError, 'Could not update invoice services.'))
}

export function legacyServiceRows(invoice: Record<string, unknown>): NormalizedInvoiceService[] {
  if (!invoice.t1) return []
  return [
    {
      line_no: 1,
      t1: String(invoice.t1),
      t2: (invoice.t2 as string | null) ?? null,
      t3: (invoice.t3 as string | null) ?? null,
      product_id: (invoice.product_id as string | null) ?? null,
      product: (invoice.product as string | null) ?? null,
      location: (invoice.location as string | null) ?? null,
      tanker_name: (invoice.tanker_name as string | null) ?? null,
      trips: invoice.trips == null ? null : Number(invoice.trips),
      cost_element: (invoice.cost_element as string | null) ?? null,
      service_from: (invoice.service_from as string | null) ?? null,
      service_to: (invoice.service_to as string | null) ?? null,
      amount: Number(invoice.amount ?? 0),
    },
  ]
}
