import { Router } from 'express'
import { getSupabase } from '../config/supabase.js'
import { authRequired, requirePermission, requireRole } from '../middleware/auth.js'
import { HttpError } from '../middleware/error.js'
import { invoiceBudgetFy, LOCKED_FY_MESSAGE, writeBlocked, writeBlockedFy } from '../services/fyLock.js'
import { accrualForFy, invoiceAccrualAmount, isAccrualOpenStatus, isBudgetIncrease } from '../services/accrual.js'
import { hasMasterAccess } from '../services/masterAccess.js'
import { vendorsAsList } from '../services/embed.js'
import { publicDbError } from '../services/dbErrors.js'
import {
  createCustomRole,
  createDirectoryUser,
  deleteCustomRole,
  deleteDirectoryUser,
  listDirectoryUsers,
  updateCustomRole,
  updateDirectoryUser,
} from '../services/usersAdmin.js'
import type { AuthUser, AuthedRequest } from '../types/index.js'

export const masterRouter = Router()

function actorKey(req: { user?: AuthUser }): string {
  return req.user?.id || req.user?.email || 'anon'
}

type EmailInput = string | { email?: unknown; label?: unknown; is_primary?: unknown }
type ServiceInput = { t1?: unknown; t2?: unknown; t3?: unknown; service_matrix_id?: unknown; product_id?: unknown }

type ProductInput = {
  code?: unknown
  name?: unknown
  category?: unknown
  unit?: unknown
  description?: unknown
  status?: unknown
}

function normalizeProduct(body: ProductInput) {
  const code = String(body.code ?? '').trim().toUpperCase()
  const name = String(body.name ?? '').trim()
  const status = String(body.status ?? 'Active').trim()
  if (!code) throw new HttpError(400, 'Product code is required')
  if (!name) throw new HttpError(400, 'Product name is required')
  if (status !== 'Active' && status !== 'Inactive') throw new HttpError(400, 'Product status must be Active or Inactive')
  return {
    code,
    name,
    category: String(body.category ?? 'General').trim() || 'General',
    unit: String(body.unit ?? '').trim(),
    description: String(body.description ?? '').trim(),
    status,
    updated_at: new Date().toISOString(),
  }
}

function productEmbed(row: Record<string, unknown>): Record<string, unknown> {
  const raw = row.products
  const product = Array.isArray(raw) ? raw[0] : raw
  const p = product && typeof product === 'object' ? (product as Record<string, unknown>) : null
  return {
    ...row,
    product_name: p?.name ?? null,
    product_code: p?.code ?? null,
    product_status: p?.status ?? null,
  }
}

function normalizeLocations(raw: unknown): string[] {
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

function normalizeVendorEmails(body: { email?: unknown; emails?: unknown }): Array<{ email: string; label: string; is_primary: boolean }> {
  const raw: EmailInput[] = Array.isArray(body.emails)
    ? (body.emails as EmailInput[])
    : body.email
      ? [String(body.email)]
      : []
  const out: Array<{ email: string; label: string; is_primary: boolean }> = []
  raw.forEach((item, idx) => {
    const email = (typeof item === 'string' ? item : String(item?.email ?? '')).trim()
    if (!email) return
    out.push({
      email,
      label: typeof item === 'string' ? (idx === 0 ? 'surveyor' : 'other') : String(item?.label || 'surveyor'),
      is_primary: typeof item === 'string' ? idx === 0 : Boolean(item?.is_primary),
    })
  })
  if (out.length && !out.some((e) => e.is_primary)) out[0].is_primary = true
  let seen = false
  for (const e of out) {
    if (e.is_primary && seen) e.is_primary = false
    else if (e.is_primary) seen = true
  }
  return out
}

async function replaceVendorEmails(
  vendorId: string,
  emails: Array<{ email: string; label: string; is_primary: boolean }>,
) {
  const supabase = getSupabase()
  await supabase.from('vendor_emails').delete().eq('vendor_id', vendorId)
  if (emails.length) {
    const { error } = await supabase.from('vendor_emails').insert(emails.map((e) => ({ vendor_id: vendorId, ...e })))
    if (error) throw error
  }
  const primary = emails.find((e) => e.is_primary)?.email ?? emails[0]?.email ?? null
  await supabase.from('vendors').update({ email: primary, updated_at: new Date().toISOString() }).eq('id', vendorId)
}

async function attachVendorEmails<T extends { id: string }>(vendors: T[]) {
  if (!vendors.length) return vendors.map((v) => ({ ...v, emails: [] as unknown[] }))
  const supabase = getSupabase()
  const { data } = await supabase.from('vendor_emails').select('*').in('vendor_id', vendors.map((v) => v.id))
  const byVendor = new Map<string, unknown[]>()
  for (const row of data ?? []) {
    const list = byVendor.get(row.vendor_id as string) ?? []
    list.push(row)
    byVendor.set(row.vendor_id as string, list)
  }
  return vendors.map((v) => ({ ...v, emails: byVendor.get(v.id) ?? [] }))
}

type ContractServiceRow = {
  service_matrix_id: string
  product_id: string | null
  t1: string
  t2: string | null
  t3: string | null
}

async function resolveContractServiceRows(services: ServiceInput[]): Promise<ContractServiceRow[]> {
  const supabase = getSupabase()
  const { data: matrix, error: matrixError } = await supabase.from('service_matrix').select('id, t1, t2, t3, product_id')
  if (matrixError) throw matrixError
  const list = matrix ?? []
  const rows: ContractServiceRow[] = []
  for (const [index, s] of services.entries()) {
    const t1 = String(s.t1 ?? '').trim()
    const t2 = String(s.t2 ?? '').trim()
    const t3 = String(s.t3 ?? '').trim()
    const productId = String(s.product_id ?? '').trim()
    let match: (typeof list)[number] | undefined
    if (s.service_matrix_id) {
      match = list.find((m) => m.id === s.service_matrix_id)
      if (!match) {
        throw new HttpError(400, `Service row ${index + 1} does not match the service catalog`)
      }
    } else {
      const candidates = list.filter(
        (m) => m.t1 === t1 && (m.t2 ?? '') === t2 && (m.t3 ?? '') === t3,
      )
      if (productId) {
        match = candidates.find((m) => m.product_id === productId)
      } else if (candidates.length === 1) {
        match = candidates[0]
      } else if (candidates.some((m) => m.product_id)) {
        throw new HttpError(400, `Service row ${index + 1} product is required`)
      } else {
        match = candidates[0]
      }
    }
    if (!match) {
      throw new HttpError(400, `Service row ${index + 1} does not match the service catalog`)
    }
    if (rows.some((r) => r.service_matrix_id === match.id)) continue
    rows.push({
      service_matrix_id: match.id as string,
      product_id: (match.product_id as string | null) ?? null,
      t1: String(match.t1),
      t2: (match.t2 as string | null) ?? null,
      t3: (match.t3 as string | null) ?? null,
    })
  }
  return rows
}

async function replaceContractServices(
  contractId: string,
  services: ServiceInput[],
  resolved?: ContractServiceRow[],
) {
  const supabase = getSupabase()
  const rows = (resolved ?? await resolveContractServiceRows(services)).map((row) => ({ ...row, contract_id: contractId }))
  if (rows.length) {
    const { error } = await supabase
      .from('contract_services')
      .upsert(rows, { onConflict: 'contract_id,service_matrix_id' })
    if (error) throw error
  }
  const keep = rows.map((r) => r.service_matrix_id)
  let prune = supabase.from('contract_services').delete().eq('contract_id', contractId)
  if (keep.length) prune = prune.not('service_matrix_id', 'in', `(${keep.join(',')})`)
  const { error: pruneError } = await prune
  if (pruneError) throw pruneError
  const summary = Array.from(new Set(rows.map((r) => r.t2 || r.t1).filter(Boolean))).join(', ')
  await supabase
    .from('contracts')
    .update({ service: summary, updated_at: new Date().toISOString() })
    .eq('id', contractId)
}

async function attachContractServices<T extends { id: string }>(contracts: T[]) {
  if (!contracts.length) {
    return contracts.map((c) => ({
      ...c,
      services: [] as Array<{
        id: string
        t1: string
        t2: string | null
        t3: string | null
        product_id: string | null
        product_name: string | null
        product_code: string | null
      }>,
    }))
  }
  const supabase = getSupabase()
  const { data } = await supabase
    .from('contract_services')
    .select('id, contract_id, t1, t2, t3, product_id, products(name, code)')
    .in('contract_id', contracts.map((c) => c.id))
  const byContract = new Map<string, Array<{
    id: string
    t1: string
    t2: string | null
    t3: string | null
    product_id: string | null
    product_name: string | null
    product_code: string | null
  }>>()
  for (const row of data ?? []) {
    const list = byContract.get(row.contract_id as string) ?? []
    const product = Array.isArray(row.products) ? row.products[0] : row.products
    const p = product && typeof product === 'object' ? (product as Record<string, unknown>) : null
    list.push({
      id: row.id as string,
      t1: String(row.t1),
      t2: (row.t2 as string | null) ?? null,
      t3: (row.t3 as string | null) ?? null,
      product_id: (row.product_id as string | null) ?? null,
      product_name: (p?.name as string | null) ?? null,
      product_code: (p?.code as string | null) ?? null,
    })
    byContract.set(row.contract_id as string, list)
  }
  return contracts.map((c) => ({ ...c, services: byContract.get(c.id) ?? [] }))
}

// -------------------------------------------------------------
// Vendors
// -------------------------------------------------------------
masterRouter.get('/vendors', authRequired, requirePermission('contract.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase.from('vendors').select('*').order('name')
    if (error) {
      throw new Error(`Failed to load vendors: ${error?.message}`)
    }
    res.json({ vendors: await attachVendorEmails((data ?? []) as Array<{ id: string }>) })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/vendors', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('vendors')
      .insert({ name: req.body?.name, email: req.body?.email ?? null })
      .select()
      .single()
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    const emails = normalizeVendorEmails(req.body ?? {})
    await replaceVendorEmails(data.id, emails)
    const [vendor] = await attachVendorEmails([{ ...data, id: data.id }])
    res.status(201).json({ vendor })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/vendors/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('vendors')
      .update({ name: req.body?.name, email: req.body?.email ?? null, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single()
    if (error || !data) {
      res.status(400).json({ error: publicDbError(error, 'Vendor not found') })
      return
    }
    if (Array.isArray(req.body?.emails) || req.body?.email !== undefined) {
      await replaceVendorEmails(data.id, normalizeVendorEmails(req.body ?? {}))
    }
    const [vendor] = await attachVendorEmails([data as { id: string }])
    res.json({ vendor })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/vendors/:id/email', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('vendors')
      .update({ email: req.body?.email ?? null, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single()
    if (error || !data) {
      res.status(400).json({ error: publicDbError(error, 'Vendor not found') })
      return
    }
    await replaceVendorEmails(data.id, normalizeVendorEmails(req.body ?? {}))
    const [vendor] = await attachVendorEmails([data as { id: string }])
    res.json({ vendor })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/vendors/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data: contracts } = await supabase
      .from('contracts')
      .select('id')
      .eq('vendor_id', req.params.id)
    if ((contracts ?? []).length) {
      res.status(400).json({ error: 'Cannot delete vendor with linked contracts' })
      return
    }
    const { error } = await supabase.from('vendors').delete().eq('id', req.params.id)
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

// -------------------------------------------------------------
// Contracts
// -------------------------------------------------------------
masterRouter.get('/contracts', authRequired, requirePermission('contract.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('contracts')
      .select('*, vendors(name, email)')
      .order('contract_no')
    if (error) {
      throw new Error(`Failed to load contracts: ${error?.message}`)
    }
    const rows = (data ?? []).map((c) => ({ ...c, vendors: vendorsAsList((c as { vendors?: unknown }).vendors) }))
    res.json({ contracts: await attachContractServices(rows as Array<{ id: string }>) })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/contracts', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const contractNo = String(body.contract_no ?? '').trim()
    const vendorId = String(body.vendor_id ?? '').trim()
    const service = String(body.service ?? '').trim()
    const startDate = String(body.start_date ?? '').trim()
    const endDate = String(body.end_date ?? '').trim()
    const rawValue = body.value
    const value = rawValue === null || rawValue === undefined || rawValue === '' ? 0 : Number(rawValue)
    if (!contractNo) throw new HttpError(400, 'Contract number is required')
    if (!vendorId) throw new HttpError(400, 'Vendor is required')
    if (!service) throw new HttpError(400, 'Contract service is required')
    if (!startDate || !endDate) throw new HttpError(400, 'Contract start and end dates are required')
    if (endDate < startDate) throw new HttpError(400, 'Contract end date cannot be before its start date')
    if (!Number.isFinite(value) || value < 0) throw new HttpError(400, 'Contract value must be a non-negative number')
    const roundedValue = Math.round(value * 100) / 100
    const status = String(body.status ?? 'Open')
    if (!['Open', 'Closed', 'Expiring', 'Expired'].includes(status)) throw new HttpError(400, 'Invalid contract status')
    const locked = writeBlocked(actorKey(req as { user?: AuthUser }), body.start_date)
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const serviceRows = Array.isArray(body.services)
      ? await resolveContractServiceRows(body.services as ServiceInput[])
      : null
    const { data, error } = await supabase
      .from('contracts')
      .insert({
        contract_no: contractNo,
        vendor_id: vendorId,
        service,
        start_date: startDate,
        end_date: endDate,
        value: roundedValue,
        status,
      })
      .select()
      .single()
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    if (serviceRows) {
      try {
        await replaceContractServices(data.id, body.services as ServiceInput[], serviceRows)
      } catch (err) {
        await supabase.from('contracts').delete().eq('id', data.id)
        throw err
      }
    }
    const [contract] = await attachContractServices([data as { id: string }])
    res.status(201).json({ contract })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/contracts/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const { data: existing } = await supabase
      .from('contracts')
      .select('start_date, end_date, value')
      .eq('id', req.params.id)
      .maybeSingle()
    const key = actorKey(req as { user?: AuthUser })
    const locked = writeBlocked(key, existing?.start_date) || writeBlocked(key, body.start_date)
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const { services, ...fields } = body as { services?: ServiceInput[] } & Record<string, unknown>
    const serviceRows = Array.isArray(services) ? await resolveContractServiceRows(services) : null
    const patch: Record<string, unknown> = {}
    for (const field of ['contract_no', 'vendor_id', 'service', 'start_date', 'end_date', 'value', 'status']) {
      if (fields[field] !== undefined) patch[field] = fields[field]
    }
    if (patch.value !== undefined) {
      if (patch.value === null) throw new HttpError(400, 'Contract value is required')
      const value = Number(patch.value)
      if (!Number.isFinite(value) || value < 0) throw new HttpError(400, 'Contract value must be a non-negative number')
      patch.value = Math.round(value * 100) / 100
    }
    if (patch.service !== undefined) {
      const service = String(patch.service ?? '').trim()
      if (!service) throw new HttpError(400, 'Contract service is required')
      patch.service = service
    }
    if (patch.contract_no !== undefined) {
      const contractNo = String(patch.contract_no ?? '').trim()
      if (!contractNo) throw new HttpError(400, 'Contract number is required')
      patch.contract_no = contractNo
    }
    if (patch.vendor_id !== undefined) {
      const vendorId = String(patch.vendor_id ?? '').trim()
      if (!vendorId) throw new HttpError(400, 'Vendor is required')
      patch.vendor_id = vendorId
    }
    if (patch.status !== undefined && !['Open', 'Closed', 'Expiring', 'Expired'].includes(String(patch.status))) {
      throw new HttpError(400, 'Invalid contract status')
    }
    const nextStart = String(patch.start_date ?? existing?.start_date ?? '')
    const nextEnd = String(patch.end_date ?? existing?.end_date ?? '')
    if (nextStart && nextEnd && nextEnd < nextStart) {
      throw new HttpError(400, 'Contract end date cannot be before its start date')
    }
    const { data, error } = await supabase
      .from('contracts')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single()
    if (error || !data) {
      res.status(400).json({ error: publicDbError(error, 'Contract not found') })
      return
    }
    if (serviceRows) {
      await replaceContractServices(data.id, services as ServiceInput[], serviceRows)
    }
    const [contract] = await attachContractServices([data as { id: string }])
    res.json({ contract })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/contracts/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data: existing } = await supabase
      .from('contracts')
      .select('start_date')
      .eq('id', req.params.id)
      .maybeSingle()
    const locked = writeBlocked(actorKey(req as { user?: AuthUser }), existing?.start_date)
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const { data: invoices } = await supabase.from('invoices').select('id').eq('contract_id', req.params.id)
    if ((invoices ?? []).length) {
      res.status(400).json({ error: 'Cannot delete contract with linked invoices' })
      return
    }
    const { error } = await supabase.from('contracts').delete().eq('id', req.params.id)
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

// -------------------------------------------------------------
// Service matrix
// -------------------------------------------------------------
masterRouter.get('/service-matrix', authRequired, requirePermission('contract.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('service_matrix')
      .select('*, products(id, code, name, status)')
      .order('t1')
    if (error) {
      throw new Error(`Failed to load service matrix: ${error?.message}`)
    }
    res.json({ serviceMatrix: (data ?? []).map((row) => productEmbed(row as Record<string, unknown>)) })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/service-matrix', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const { data, error } = await supabase
      .from('service_matrix')
      .insert({
        t1: body.t1,
        t2: body.t2,
        t3: body.t3,
        product_id: body.product_id || null,
        cost_element: body.cost_element,
        tanker_required: body.tanker_required ?? false,
        trips: body.trips ?? false,
        locations: normalizeLocations(body.locations),
      })
      .select()
      .single()
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.status(201).json({ service: productEmbed(data as Record<string, unknown>) })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/service-matrix/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const { data, error } = await supabase
      .from('service_matrix')
      .update({
        t1: body.t1,
        t2: body.t2,
        t3: body.t3,
        product_id: body.product_id || null,
        cost_element: body.cost_element,
        tanker_required: body.tanker_required ?? false,
        trips: body.trips ?? false,
        locations: normalizeLocations(body.locations),
      })
      .eq('id', req.params.id)
      .select()
      .single()
    if (error || !data) {
      res.status(400).json({ error: publicDbError(error, 'Service row not found') })
      return
    }
    const { error: syncError } = await supabase
      .from('contract_services')
      .update({
        t1: data.t1,
        t2: data.t2,
        t3: data.t3,
        product_id: data.product_id ?? null,
      })
      .eq('service_matrix_id', req.params.id)
    if (syncError) throw new Error(`Failed to sync contract services: ${syncError.message}`)
    res.json({ service: productEmbed(data as Record<string, unknown>) })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/service-matrix/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { error } = await supabase.from('service_matrix').delete().eq('id', req.params.id)
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

// -------------------------------------------------------------
// Products
// -------------------------------------------------------------
masterRouter.get('/products', authRequired, requirePermission('invoice.view', 'contract.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase.from('products').select('*').order('name')
    if (error) {
      throw new Error(`Failed to load products: ${error?.message}`)
    }
    res.json({ products: data ?? [] })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/products', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const payload = normalizeProduct(req.body ?? {})
    const { data, error } = await supabase.from('products').insert(payload).select().single()
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.status(201).json({ product: data })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/products/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const payload = normalizeProduct(req.body ?? {})
    const { data, error } = await supabase
      .from('products')
      .update(payload)
      .eq('id', req.params.id)
      .select()
      .single()
    if (error || !data) {
      res.status(400).json({ error: publicDbError(error, 'Product not found') })
      return
    }
    res.json({ product: data })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/products/:id', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const [matrix, invoices] = await Promise.all([
      supabase.from('service_matrix').select('id').eq('product_id', req.params.id).limit(1),
      supabase.from('invoices').select('id').eq('product_id', req.params.id).limit(1),
    ])
    if ((matrix.data ?? []).length || (invoices.data ?? []).length) {
      res.status(400).json({ error: 'Cannot delete product linked to service catalog rows or invoices' })
      return
    }
    const { error } = await supabase.from('products').delete().eq('id', req.params.id)
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

// -------------------------------------------------------------
// Cost elements
// -------------------------------------------------------------
masterRouter.get('/cost-elements', authRequired, requirePermission('invoice.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase.from('cost_elements').select('*').order('code')
    if (error) {
      throw new Error(`Failed to load cost elements: ${error?.message}`)
    }
    res.json({ costElements: data ?? [] })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/cost-elements', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const { data, error } = await supabase
      .from('cost_elements')
      .insert({ code: body.code, name: body.name })
      .select()
      .single()
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.status(201).json({ costElement: data })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/cost-elements/:code', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const name = req.body?.name
    if (!name || typeof name !== 'string') {
      res.status(400).json({ error: 'Name is required' })
      return
    }
    const { data, error } = await supabase
      .from('cost_elements')
      .update({ name: name.trim() })
      .eq('code', req.params.code)
      .select()
      .single()
    if (error || !data) {
      res.status(400).json({ error: publicDbError(error, 'Cost element not found') })
      return
    }
    res.json({ costElement: data })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/cost-elements/:code', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { error } = await supabase.from('cost_elements').delete().eq('code', req.params.code)
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save the change.') })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

// -------------------------------------------------------------
// Users & roles
// -------------------------------------------------------------
masterRouter.get('/me', authRequired, async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    res.json({
      id: user.id,
      email: user.email ?? '',
      name: user.fullName ?? null,
      role: user.role,
      permissions: user.permissions ?? [],
      status: user.status ?? 'active',
      username: user.username ?? null,
    })
  } catch (err) {
    next(err)
  }
})

masterRouter.get('/users', authRequired, requirePermission('users.manage', 'roles.manage'), async (_req, res, next) => {
  try {
    const users = await listDirectoryUsers()
    res.json({ users })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/users', authRequired, requirePermission('users.manage'), async (req, res, next) => {
  try {
    const actor = (req as AuthedRequest).user
    const user = await createDirectoryUser(req.body ?? {}, {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      permissions: actor.permissions ?? [],
    })
    res.status(201).json({ user })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/users/:id', authRequired, requirePermission('users.manage'), async (req, res, next) => {
  try {
    const actor = (req as AuthedRequest).user
    const user = await updateDirectoryUser(String(req.params.id), req.body ?? {}, {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      permissions: actor.permissions ?? [],
    })
    res.json({ user })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/users/:id', authRequired, requirePermission('users.manage'), async (req, res, next) => {
  try {
    const actor = (req as AuthedRequest).user
    await deleteDirectoryUser(String(req.params.id), {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      permissions: actor.permissions ?? [],
    })
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

masterRouter.get('/roles', authRequired, requirePermission('users.manage', 'roles.manage'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('roles')
      .select('*, role_permissions(permission_id)')
      .order('name')
    if (error) {
      throw new Error(`Failed to load roles: ${error?.message}`)
    }
    res.json({ roles: data ?? [] })
  } catch (err) {
    next(err)
  }
})

masterRouter.get('/permissions', authRequired, requirePermission('users.manage', 'roles.manage'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase.from('permissions').select('*').order('category')
    if (error) {
      throw new Error(`Failed to load permissions: ${error?.message}`)
    }
    res.json({ permissions: data ?? [] })
  } catch (err) {
    next(err)
  }
})

masterRouter.post('/roles', authRequired, requirePermission('roles.manage'), async (req, res, next) => {
  try {
    const actor = (req as AuthedRequest).user
    const role = await createCustomRole(req.body ?? {}, {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      permissions: actor.permissions ?? [],
    })
    res.status(201).json({ role })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/roles/:id', authRequired, requirePermission('roles.manage'), async (req, res, next) => {
  try {
    const actor = (req as AuthedRequest).user
    const role = await updateCustomRole(String(req.params.id), req.body ?? {}, {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      permissions: actor.permissions ?? [],
    })
    res.json({ role })
  } catch (err) {
    next(err)
  }
})

masterRouter.delete('/roles/:id', authRequired, requirePermission('roles.manage'), async (req, res, next) => {
  try {
    const actor = (req as AuthedRequest).user
    await deleteCustomRole(String(req.params.id), {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      permissions: actor.permissions ?? [],
    })
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

masterRouter.get('/audit-log', authRequired, requirePermission('audit.view'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500)
    const offset = Math.max(Number(req.query.offset) || 0, 0)
    const { data, error, count } = await supabase
      .from('audit_log')
      .select('*', { count: 'exact' })
      .order('timestamp', { ascending: false })
      .range(offset, offset + limit - 1)
    if (error) {
      throw new Error(`Failed to load audit log: ${error?.message}`)
    }
    const rows = data ?? []
    const total = count ?? offset + rows.length
    res.json({
      auditLog: rows,
      total,
      hasMore: offset + rows.length < total,
    })
  } catch (err) {
    next(err)
  }
})

// -------------------------------------------------------------
// Yearly budgets (persisted as JSON in app_settings)
// -------------------------------------------------------------
const BUDGET_SETTING_KEY = 'yearly_budgets'

interface BudgetLine {
  id: string
  fy: string
  cost_element: string
  amount: number
  notes: string
}

function parseBudgetLines(raw: string | null | undefined): BudgetLine[] {
  try {
    const parsed = JSON.parse(raw || '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
      .map((row) => ({
        id: String(row.id ?? ''),
        fy: String(row.fy ?? ''),
        cost_element: String(row.cost_element ?? ''),
        amount: Math.max(0, Math.round((Number(row.amount ?? 0) || 0) * 100) / 100),
        notes: String(row.notes ?? ''),
      }))
      .filter((row) => row.fy && row.cost_element)
  } catch {
    return []
  }
}

masterRouter.get('/budgets', authRequired, requirePermission('reports.view'), async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', BUDGET_SETTING_KEY)
      .maybeSingle()
    if (error) {
      throw new Error(`Failed to load budgets: ${error.message}`)
    }
    res.json({ budgets: parseBudgetLines(data?.value) })
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/budgets', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const fy = String(req.body?.fy ?? '').trim()
    const incoming = req.body?.lines
    if (!fy) {
      res.status(400).json({ error: 'fy is required' })
      return
    }
    if (!Array.isArray(incoming)) {
      res.status(400).json({ error: 'lines array is required' })
      return
    }
    const supabase = getSupabase()
    const { data: existing, error: loadError } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', BUDGET_SETTING_KEY)
      .maybeSingle()
    if (loadError) {
      throw new Error(`Failed to load budgets: ${loadError.message}`)
    }
    const stored = parseBudgetLines(existing?.value)
    const previous = stored.filter((row) => row.fy === fy)
    const kept = stored.filter((row) => row.fy !== fy)
    const nextLines: BudgetLine[] = incoming
      .filter((row: { cost_element?: string }) => String(row?.cost_element ?? '').trim())
      .map((row: { id?: string; cost_element?: string; amount?: number; notes?: string }) => ({
        id: String(row.id || crypto.randomUUID()),
        fy,
        cost_element: String(row.cost_element).trim(),
        amount: Math.max(0, Math.round((Number(row.amount ?? 0) || 0) * 100) / 100),
        notes: String(row.notes ?? '').trim(),
      }))
    const seen = new Set<string>()
    const unique: BudgetLine[] = []
    for (const row of nextLines) {
      const key = row.cost_element.toUpperCase()
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(row)
    }
    const increasing = unique.some((row) => {
      const old = previous.find((x) => x.cost_element.toUpperCase() === row.cost_element.toUpperCase())
      return isBudgetIncrease(old?.amount, row.amount)
    })
    const master = hasMasterAccess(req)
    if (increasing && !master) {
      res.status(403).json({
        error: 'Budget increase requires Master Access',
        code: 'BUDGET_INCREASE_REQUIRES_MASTER',
      })
      return
    }
    if (writeBlockedFy(actorKey(req as { user?: AuthUser }), fy) && !(increasing && master)) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy, code: 'FY_LOCKED' })
      return
    }
    const all = [...kept, ...unique]
    const { error: saveError } = await supabase
      .from('app_settings')
      .upsert({ key: BUDGET_SETTING_KEY, value: JSON.stringify(all) }, { onConflict: 'key' })
    if (saveError) {
      res.status(400).json({ error: publicDbError(saveError, 'Could not save the change.') })
      return
    }
    res.json({ budgets: unique, fy })
  } catch (err) {
    next(err)
  }
})

const ACCRUAL_SETTING_KEY = 'fy_accrual_overrides'

interface AccrualOverride {
  fy: string
  amount: number
}

function parseAccrualOverrides(raw: string | null | undefined): AccrualOverride[] {
  try {
    const parsed = JSON.parse(raw || '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
      .map((row) => ({ fy: String(row.fy ?? ''), amount: Math.round(Number(row.amount) * 100) / 100 }))
      .filter((row) => row.fy && Number.isFinite(row.amount) && row.amount >= 0)
  } catch {
    return []
  }
}

async function loadAccrualSnapshot(fy: string) {
  const supabase = getSupabase()
  const [{ data: setting }, { data: invoiceRows }, { data: poRows }] = await Promise.all([
    supabase.from('app_settings').select('value').eq('key', ACCRUAL_SETTING_KEY).maybeSingle(),
    supabase.from('invoices').select('id, invoice_no, invoice_date, service_from, service_to, amount, approved_amount, status'),
    supabase.from('po_versions').select('status, released_amount, amount, invoices(invoice_date, service_from, service_to, amount, approved_amount)'),
  ])
  const override = parseAccrualOverrides(setting?.value).find((row) => row.fy === fy)?.amount ?? null
  const invoices = (invoiceRows ?? []) as Array<{
    id: string
    invoice_no: string | null
    invoice_date: string | null
    service_from?: string | null
    service_to?: string | null
    amount: unknown
    approved_amount: unknown
    status: string | null
  }>
  const pos = (poRows ?? []) as Array<{
    status?: unknown
    released_amount?: unknown
    amount?: unknown
    invoices?: {
      invoice_date?: string | null
      service_from?: string | null
      service_to?: string | null
      amount?: unknown
      approved_amount?: unknown
    } | Array<{
      invoice_date?: string | null
      service_from?: string | null
      service_to?: string | null
      amount?: unknown
      approved_amount?: unknown
    }> | null
  }>
  const shapedPos = pos.map((p) => ({
    ...p,
    invoices: Array.isArray(p.invoices) ? (p.invoices[0] ?? null) : (p.invoices ?? null),
  }))
  const snap = accrualForFy(fy, invoices, shapedPos, override)
  const unpaidInvoices = invoices
    .filter((i) => invoiceBudgetFy(i) === fy && isAccrualOpenStatus(i.status))
    .map((i) => ({
      id: i.id,
      invoice_no: i.invoice_no,
      invoice_date: i.invoice_date,
      service_from: i.service_from ?? null,
      service_to: i.service_to ?? null,
      status: i.status,
      amount: invoiceAccrualAmount(i),
    }))
  return { ...snap, invoices: unpaidInvoices }
}

masterRouter.get('/accruals', authRequired, requirePermission('reports.view'), async (req, res, next) => {
  try {
    const fy = String(req.query?.fy ?? '').trim()
    if (!fy) {
      const now = new Date()
      const start = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1
      const labels: string[] = []
      for (let y = start - 3; y <= start; y++) labels.push(`FY${String(y).slice(2)}`)
      res.json({ years: await Promise.all(labels.map((year) => loadAccrualSnapshot(year))) })
      return
    }
    res.json(await loadAccrualSnapshot(fy))
  } catch (err) {
    next(err)
  }
})

masterRouter.put('/accruals', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const fy = String(req.body?.fy ?? '').trim()
    if (!fy) {
      res.status(400).json({ error: 'fy is required' })
      return
    }
    if (!hasMasterAccess(req)) {
      res.status(403).json({ error: 'Accrual override requires Master Access', code: 'MASTER_ACCESS_REQUIRED' })
      return
    }
    const raw = req.body?.override
    let override: number | null = null
    if (raw !== null && raw !== undefined && raw !== '') {
      override = Math.round(Number(raw) * 100) / 100
      if (!Number.isFinite(override) || override < 0) {
        res.status(400).json({ error: 'override must be a non-negative number or null' })
        return
      }
    }
    const supabase = getSupabase()
    const { data: existing, error: loadError } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', ACCRUAL_SETTING_KEY)
      .maybeSingle()
    if (loadError) {
      throw new Error(`Failed to load accruals: ${loadError.message}`)
    }
    const next = parseAccrualOverrides(existing?.value).filter((row) => row.fy !== fy)
    if (override != null) next.push({ fy, amount: override })
    const { error: saveError } = await supabase
      .from('app_settings')
      .upsert({ key: ACCRUAL_SETTING_KEY, value: JSON.stringify(next) }, { onConflict: 'key' })
    if (saveError) {
      res.status(400).json({ error: publicDbError(saveError, 'Could not save the change.') })
      return
    }
    res.json(await loadAccrualSnapshot(fy))
  } catch (err) {
    next(err)
  }
})
