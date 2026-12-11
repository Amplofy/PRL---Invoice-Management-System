import { Router, type Request } from 'express'
import { getSupabase } from '../config/supabase.js'
import { authRequired, requirePermission } from '../middleware/auth.js'
import { audit } from '../services/auditService.js'
import { LOCKED_FY_MESSAGE, fiscalBoundsIso, invoiceBudgetDate, invoiceBudgetFy, writeBlocked, writeBlockedForPayment } from '../services/fyLock.js'
import type { AuthUser } from '../types/index.js'
import { buildPoSerial } from '../services/poSerial.js'
import { invoiceApprovedAmount, PO_STATUS } from '../services/poFinance.js'
import { normalizeContractEmbed } from '../services/embed.js'
import { logDbError, publicDbError } from '../services/dbErrors.js'
import { getBooleanSetting, getNumberSetting, getSetting } from '../services/settingsService.js'
import { hasMasterAccess } from '../services/masterAccess.js'
import { HttpError } from '../middleware/error.js'
import { todayCivilYmd } from '../services/calendarDate.js'
import {
  assertCanApprove,
  assertCanReject,
  assertDeletable,
  assertEditable,
  canApprove,
  canReject,
  needsSecondApproval,
  normalizeInvoiceFields,
} from '../services/invoiceRules.js'
import {
  legacyServiceRows,
  normalizeInvoiceServices,
  replaceInvoiceServices,
  saveInvoiceServices,
  serviceSnapshot,
  type NormalizedInvoiceService,
} from '../services/invoiceServices.js'

export const invoicesRouter = Router()

function sortInvoiceServices(raw: unknown): NormalizedInvoiceService[] {
  if (!Array.isArray(raw)) return []
  return (raw as NormalizedInvoiceService[])
    .map((row) => ({ ...row, line_no: Number(row.line_no ?? 1), amount: Number(row.amount ?? 0) }))
    .sort((a, b) => a.line_no - b.line_no)
}

function serviceComparable(service: NormalizedInvoiceService) {
  return [
    service.t1,
    service.t2 ?? '',
    service.t3 ?? '',
    service.product_id ?? '',
    service.product ?? '',
    service.location ?? '',
    service.tanker_name ?? '',
    service.trips ?? '',
    service.cost_element ?? '',
    service.service_from ?? '',
    service.service_to ?? '',
    Number(service.amount ?? 0).toFixed(2),
  ]
}

function actorKey(req: { user?: AuthUser }): string {
  return req.user?.id || req.user?.email || 'anon'
}

function isAdminRole(role: string | undefined): boolean {
  return role === 'admin'
}

function truthySetting(value: string | null | undefined): boolean {
  const v = String(value ?? '').trim().toLowerCase()
  return v === 'true' || v === '1' || v === 'yes' || v === 'on'
}

async function shouldAutoGeneratePo(): Promise<boolean> {
  const raw = await getSetting('po_auto_generate')
  if (raw == null || raw === '') return true
  return truthySetting(raw)
}

async function autoApproveLimitRs(): Promise<number> {
  const n = Number(await getSetting('auto_approve_limit'))
  return Number.isFinite(n) && n > 0 ? n : 0
}

async function shouldNotifyOnSubmit(): Promise<boolean> {
  const raw = await getSetting('notify_on_submit')
  if (raw == null || raw === '') return true
  return truthySetting(raw)
}

async function enforceInvoiceSettings(
  fields: Record<string, unknown>,
  excludeId?: string,
): Promise<void> {
  const invoiceNo = typeof fields.invoice_no === 'string' ? fields.invoice_no.trim() : ''
  if (invoiceNo && (await getBooleanSetting('duplicate_check', true))) {
    const supabase = getSupabase()
    let query = supabase.from('invoices').select('id').eq('invoice_no', invoiceNo).limit(1)
    if (excludeId) query = query.neq('id', excludeId)
    const { data } = await query
    if ((data ?? []).length > 0) throw new HttpError(400, `Invoice number ${invoiceNo} already exists`)
  }

  const amount = Number(fields.amount)
  const max = await getNumberSetting('maximum_invoice_amount', 0)
  if (Number.isFinite(amount) && max > 0 && amount > max) {
    throw new HttpError(400, `Invoice amount exceeds the configured maximum of Rs ${max}`)
  }

  const invoiceDate = typeof fields.invoice_date === 'string' ? fields.invoice_date : ''
  if (invoiceDate && !(await getBooleanSetting('future_date_allowed', false)) && invoiceDate > todayCivilYmd()) {
    throw new HttpError(400, 'Future invoice dates are not allowed')
  }
}

async function enforceContractBalance(
  contractId: string | null | undefined,
  amount: number,
  excludeInvoiceId?: string,
): Promise<void> {
  if (!contractId || !Number.isFinite(amount) || amount <= 0) return
  const supabase = getSupabase()
  const [{ data: contract }, { data: rows }] = await Promise.all([
    supabase.from('contracts').select('id, value').eq('id', contractId).maybeSingle(),
    supabase.from('invoices').select('id, amount, approved_amount, status').eq('contract_id', contractId),
  ])
  if (!contract) throw new HttpError(400, 'Contract not found')
  const value = Number(contract.value ?? 0)
  // A zero-value contract carries no cap; do not block every invoice on it.
  if (!Number.isFinite(value) || value <= 0) return
  const used = (rows ?? [])
    .filter((row) => row.id !== excludeInvoiceId)
    .filter((row) => ['Approved', 'Paid', 'Accepted'].includes(String(row.status ?? '')))
    .reduce((sum, row) => sum + invoiceApprovedAmount(row), 0)
  const remaining = Math.round((value - used) * 100) / 100
  if (amount > remaining + 0.005) {
    throw new HttpError(400, `Invoice amount exceeds remaining contract balance (Rs ${remaining.toFixed(2)})`)
  }
}

function parseApprovedAmount(raw: unknown, invoiceAmount: number): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new HttpError(400, 'Approved amount cannot be negative')
  if (value === 0) return null
  if (value > invoiceAmount) throw new HttpError(400, 'Approved amount cannot exceed the invoice amount')
  return Math.round(value * 100) / 100
}

async function secondApprovalRequired(status: string, amount: number): Promise<boolean> {
  const [required, limit] = await Promise.all([
    getBooleanSetting('require_second_approval', false),
    getNumberSetting('auto_approve_limit', 0),
  ])
  return needsSecondApproval(status, amount, required, limit)
}

async function reassignContractVendor(
  supabase: ReturnType<typeof getSupabase>,
  contractId: string,
  vendorId: string,
): Promise<string | null> {
  const { data: vendor } = await supabase.from('vendors').select('id').eq('id', vendorId).maybeSingle()
  if (!vendor) return 'Vendor not found'
  const { error } = await supabase
    .from('contracts')
    .update({ vendor_id: vendorId, updated_at: new Date().toISOString() })
    .eq('id', contractId)
  return error ? publicDbError(error, 'Could not reassign the contract vendor.') : null
}

async function applyMasterVendorChange(
  req: Request,
  contractId: string | null | undefined,
): Promise<{ error?: string; code?: string }> {
  const body = req.body ?? {}
  const vendorId = typeof body.vendor_id === 'string' ? body.vendor_id.trim() : ''
  if (!vendorId) return {}
  if (!hasMasterAccess(req) || !isAdminRole((req as { user?: AuthUser }).user?.role)) {
    return { error: 'Changing invoice vendor requires Master Access', code: 'MASTER_ACCESS_REQUIRED' }
  }
  if (!contractId) return { error: 'Select a contract before changing vendor' }
  const err = await reassignContractVendor(getSupabase(), contractId, vendorId)
  if (err) return { error: err }
  await audit('Update', 'Contract', contractId, 'Vendor reassigned from invoice via Master Access')
  return {}
}

invoicesRouter.get('/invoices', authRequired, requirePermission('invoice.view'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { status, contract, search, fy, limit } = req.query as Record<string, string | undefined>
    const MAX = 10_000
    const cap = Math.min(Math.max(Number(limit) || MAX, 1), MAX)
    let query = supabase
      .from('invoices')
      .select('*, contracts(contract_no, service, vendor_id, vendors(name, email))')
      .order('created_at', { ascending: false })
      .limit(cap)

    if (status && status !== 'all') query = query.eq('status', status)
    if (contract && contract !== 'all') query = query.eq('contract_id', contract)
    if (search) {
      // Keep only characters that cannot break out of a PostgREST filter and
      // strip SQL/PostgREST wildcards so `%` cannot turn into a match-all query.
      const term = search
        .replace(/[^a-zA-Z0-9 /\-.]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100)
      if (term) {
        const like = `%${term}%`
        query = query.or(`invoice_no.ilike.${like},serial_no.ilike.${like}`)
      }
    }
    if (fy && fy !== 'all') {
      const bounds = fiscalBoundsIso(fy)
      if (bounds) {
        query = query.or(
          `and(service_from.gte.${bounds.start},service_from.lte.${bounds.end}),and(service_from.is.null,invoice_date.gte.${bounds.start},invoice_date.lte.${bounds.end})`,
        )
      }
    }

    const { data, error } = await query
    if (error) {
      throw new Error(`Failed to load invoices: ${error.message}`)
    }
    let invoices = data ?? []
    if (fy && fy !== 'all') {
      invoices = invoices.filter((row) => invoiceBudgetFy(row) === fy)
    }
    const total = invoices.length
    const limited = Boolean(limit) && Number(limit) > 0
    const sliced = limited ? invoices.slice(0, cap) : invoices
    res.json({
      invoices: sliced.map((row) => ({ ...row, contracts: normalizeContractEmbed((row as { contracts?: unknown }).contracts) })),
      fy: fy ?? 'all',
      total,
      hasMore: limited ? total > sliced.length : total === cap,
    })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.get('/invoices/:id', authRequired, requirePermission('invoice.view'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('invoices')
      .select('*, contracts(*, vendors(name, email)), invoice_services(*)')
      .eq('id', req.params.id)
      .maybeSingle()
    if (error || !data) {
      res.status(404).json({ error: 'Invoice not found' })
      return
    }
    const services = sortInvoiceServices((data as { invoice_services?: unknown }).invoice_services)
    res.json({
      invoice: {
        ...data,
        services: services.length ? services : legacyServiceRows(data as Record<string, unknown>),
        contracts: normalizeContractEmbed((data as { contracts?: unknown }).contracts),
      },
    })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.post('/invoices', authRequired, requirePermission('invoice.create'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const user = (req as { user?: { id?: string; email?: string } }).user
    const services = Array.isArray(body.services) && body.services.length
      ? await normalizeInvoiceServices(String(body.contract_id ?? ''), body.services, hasMasterAccess(req))
      : null
    const fields = normalizeInvoiceFields(
      services ? { ...body, ...serviceSnapshot(services) } : body,
      { partial: false },
    )
    if (!fields.invoice_date) throw new HttpError(400, 'Invoice date is required')
    if (!fields.contract_id) throw new HttpError(400, 'Contract is required')
    await enforceInvoiceSettings(fields)
    await enforceContractBalance(String(fields.contract_id ?? ''), Number(fields.amount))
    const locked = hasMasterAccess(req)
      ? null
      : writeBlocked(actorKey(req as { user?: AuthUser }), invoiceBudgetDate(fields))
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const vendorChange = await applyMasterVendorChange(req, String(fields.contract_id ?? '') || null)
    if (vendorChange.error) {
      res.status(vendorChange.code === 'MASTER_ACCESS_REQUIRED' ? 403 : 400).json({
        error: vendorChange.error,
        code: vendorChange.code,
      })
      return
    }
    const now = new Date().toISOString()
    const { data, error } = await supabase
      .from('invoices')
      .insert({
        ...fields,
        processing_date: fields.processing_date ?? fields.invoice_date ?? null,
        status: 'Pending',
        created_by: user?.email,
        updated_by: user?.email,
        updated_at: now,
      })
      .select()
      .single()
    if (error) {
      res.status(400).json({ error: publicDbError(error, 'Could not save invoice.') })
      return
    }
    if (services) {
      try {
        await saveInvoiceServices(supabase, data.id, services)
      } catch (err) {
        await supabase.from('invoices').delete().eq('id', data.id)
        throw err
      }
    }
    await audit('Create', 'Invoice', data.id, `Invoice ${data.invoice_no} created`)
    let invoice = data
    let autoApproved = false
    let po: { id: string } | null = null
    const amount = Number(invoice.amount ?? 0)
    const limit = await autoApproveLimitRs()
    if (limit > 0 && amount > 0 && amount <= limit) {
      const now = new Date().toISOString()
      const { data: approved, error: approveErr } = await supabase
        .from('invoices')
        .update({
          status: 'Approved',
          approved_by: 'auto-approve',
          approved_date: now,
          approved_amount: amount,
          updated_at: now,
          updated_by: user?.email,
        })
        .eq('id', invoice.id)
        .select()
        .single()
      if (!approveErr && approved) {
        invoice = approved
        autoApproved = true
        await audit('AutoApprove', 'Invoice', invoice.id, `Invoice ${invoice.invoice_no} auto-approved (Rs ${amount} ≤ ${limit})`)
        if (await shouldAutoGeneratePo()) {
          const generated = await createPo(supabase, invoice.id, user?.email)
          if (!generated.error) po = generated.po
        }
      }
    }
    const notifyApprovers = !autoApproved && (await shouldNotifyOnSubmit())
    if (notifyApprovers) {
      await audit('NotifyApprovers', 'Invoice', invoice.id, `Invoice ${invoice.invoice_no} submitted for approval`)
    }
    res.status(201).json({ invoice: { ...invoice, services: services ?? legacyServiceRows(invoice) }, autoApproved, po, notifyApprovers })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.put('/invoices/:id', authRequired, requirePermission('invoice.update'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const body = req.body ?? {}
    const user = (req as { user?: { email?: string } }).user
    const master = hasMasterAccess(req)
    const { data: existing } = await supabase.from('invoices').select('*').eq('id', req.params.id).maybeSingle()
    if (!existing) {
      res.status(404).json({ error: 'Invoice not found' })
      return
    }
    const { data: existingServiceRows } = await supabase
      .from('invoice_services')
      .select('*')
      .eq('invoice_id', req.params.id)
      .order('line_no')
    assertEditable(existing.status, master)
    const rowVersion = Number(body.row_version)
    if (!Number.isInteger(rowVersion) || rowVersion < 1) {
      throw new HttpError(428, 'row_version is required; reload the invoice and try again')
    }
    const { row_version: _rowVersion, masterAccess: _masterAccess, vendor_id: _vendorId, ...rawFields } = body
    const requestedContract = String(rawFields.contract_id ?? existing.contract_id ?? '')
    const currentServices = sortInvoiceServices(existingServiceRows)
    const currentRaw = currentServices.length ? currentServices : legacyServiceRows(existing as Record<string, unknown>)
    const hasServicePayload = Array.isArray(rawFields.services) && rawFields.services.length > 0
    let servicePayload: NormalizedInvoiceService[] | null = null
    if (hasServicePayload) {
      servicePayload = await normalizeInvoiceServices(requestedContract, rawFields.services, hasMasterAccess(req))
    } else if (requestedContract !== (existing.contract_id ?? '')) {
      servicePayload = await normalizeInvoiceServices(requestedContract, currentRaw, hasMasterAccess(req))
    }
    const fields = normalizeInvoiceFields(
      servicePayload ? { ...rawFields, ...serviceSnapshot(servicePayload) } : rawFields,
      { partial: true },
    )
    if (fields.invoice_date !== undefined && !fields.invoice_date) {
      throw new HttpError(400, 'Invoice date is required')
    }
    if (fields.contract_id !== undefined && !fields.contract_id) {
      throw new HttpError(400, 'Contract is required')
    }
    await enforceInvoiceSettings(fields, String(req.params.id))
    if (currentServices.length && !servicePayload) {
      const summaryFields = [
        't1', 't2', 't3', 'product_id', 'product', 'location', 'tanker_name', 'trips',
        'cost_element', 'service_from', 'service_to', 'amount',
      ]
      const changed = summaryFields.filter(
        (field) =>
          fields[field] !== undefined &&
          String(fields[field] ?? '') !== String((existing as Record<string, unknown>)[field] ?? ''),
      )
      if (changed.length) {
        throw new HttpError(
          400,
          'This invoice has service lines; update the service lines instead of the invoice summary fields',
        )
      }
    }
    if (
      fields.contract_id !== undefined &&
      fields.contract_id !== existing.contract_id &&
      !master
    ) {
      throw new HttpError(403, 'Changing the contract requires Master Access')
    }
    const contractChanged = fields.contract_id !== undefined && fields.contract_id !== existing.contract_id
    if (fields.amount !== undefined || contractChanged) {
      const nextContractId = String(
        (fields.contract_id !== undefined ? fields.contract_id : existing.contract_id) ?? '',
      )
      const nextAmount = fields.amount !== undefined ? Number(fields.amount) : Number(existing.amount)
      await enforceContractBalance(nextContractId, nextAmount, String(req.params.id))
    }
    const key = actorKey(req as { user?: AuthUser })
    const locked = master
      ? null
      : writeBlocked(key, invoiceBudgetDate(existing)) || writeBlocked(key, invoiceBudgetDate(fields))
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const vendorChange = await applyMasterVendorChange(
      req,
      (fields.contract_id as string | null | undefined) ?? existing.contract_id,
    )
    if (vendorChange.error) {
      res.status(vendorChange.code === 'MASTER_ACCESS_REQUIRED' ? 403 : 400).json({
        error: vendorChange.error,
        code: vendorChange.code,
      })
      return
    }
    const amountChanged = fields.amount !== undefined && Number(fields.amount) !== Number(existing.amount)
    const serviceWindowChanged =
      (fields.service_from !== undefined &&
        String(fields.service_from ?? '') !== String(existing.service_from ?? '')) ||
      (fields.service_to !== undefined && String(fields.service_to ?? '') !== String(existing.service_to ?? ''))
    const servicesChanged = Boolean(
      servicePayload &&
        JSON.stringify(servicePayload.map(serviceComparable)) !== JSON.stringify(currentRaw.map(serviceComparable)),
    )
    const needsReapproval = amountChanged || contractChanged || serviceWindowChanged || servicesChanged
    if (needsReapproval) {
      const { data: pos } = await supabase.from('po_versions').select('id').eq('invoice_id', req.params.id).limit(1)
      if ((pos ?? []).length) {
        throw new HttpError(
          409,
          'Cannot change amount, contract, or service period after a payment order has been generated',
        )
      }
    }
    const { data, error } = await supabase
      .from('invoices')
      .update({
        ...fields,
        ...(needsReapproval
          ? {
              status: 'Pending',
              approved_by: null,
              approved_date: null,
              approved_amount: null,
              first_approved_by: null,
              first_approved_at: null,
              second_approved_by: null,
              second_approved_at: null,
            }
          : {}),
        row_version: rowVersion + 1,
        updated_at: new Date().toISOString(),
        updated_by: user?.email,
      })
      .eq('id', req.params.id)
      .eq('row_version', rowVersion)
      .select()
      .single()
    if (error || !data) {
      res.status(409).json({ error: 'Invoice changed since it was loaded; reload and try again' })
      return
    }
    if (servicePayload) await replaceInvoiceServices(supabase, data.id, servicePayload)
    await audit('Update', 'Invoice', data.id, `Invoice ${data.invoice_no} updated`)
    res.json({
      invoice: {
        ...data,
        services: servicePayload ?? (currentServices.length ? currentServices : legacyServiceRows(data)),
      },
    })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.delete('/invoices/:id', authRequired, requirePermission('invoice.delete'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data: existing } = await supabase
      .from('invoices')
      .select('invoice_date, service_from, status')
      .eq('id', req.params.id)
      .maybeSingle()
    if (!existing) {
      res.status(404).json({ error: 'Invoice not found' })
      return
    }
    assertDeletable(existing.status)
    const locked = writeBlocked(actorKey(req as { user?: AuthUser }), invoiceBudgetDate(existing))
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const { data: pos } = await supabase.from('po_versions').select('id').eq('invoice_id', req.params.id)
    if ((pos ?? []).length) {
      res.status(400).json({ error: 'Cannot delete invoice with generated payment orders' })
      return
    }
    const { data: deleted, error } = await supabase
      .from('invoices')
      .delete()
      .eq('id', req.params.id)
      .eq('status', existing.status)
      .select('id')
    if (error || !deleted?.length) {
      res.status(409).json({ error: 'Invoice changed while deleting; reload and try again' })
      return
    }
    await audit('Delete', 'Invoice', String(req.params.id), 'Invoice deleted')
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

async function createPo(
  supabase: ReturnType<typeof getSupabase>,
  invoiceId: string,
  email: string | undefined,
): Promise<{ po: { id: string } | null; created: boolean; error?: string }> {
  const { data: existing } = await supabase
    .from('po_versions')
    .select('id')
    .eq('invoice_id', invoiceId)
    .limit(1)
  if ((existing ?? []).length) return { po: existing![0], created: false }
  const serial = await buildPoSerial()
  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, invoice_no, amount, approved_amount')
    .eq('id', invoiceId)
    .maybeSingle()
  const amount = invoiceApprovedAmount(invoice)
  if (amount <= 0) return { po: null, created: false, error: 'Invoice has no approved amount to pay' }
  const { data: po, error } = await supabase
    .from('po_versions')
    .insert({
      invoice_id: invoiceId,
      serial_no: serial,
      generated_by: email,
      status: PO_STATUS.Generated,
      amount,
    })
    .select()
    .single()
  if (error) return { po: null, created: false, error: error.message }
  const { error: histError } = await supabase.from('po_history').insert({
    po_id: po.id,
    invoice_id: invoiceId,
    action: 'Generated',
    actor: email ?? null,
    amount,
    remarks: 'Payment order generated; awaiting finance approval',
  })
  if (histError) logDbError('[po_history]', histError)
  await audit('GeneratePO', 'PaymentOrder', po.id, `PO ${serial} generated for invoice ${invoiceId}`)
  return { po, created: true }
}

invoicesRouter.post('/invoices/bulk-approve', authRequired, requirePermission('invoice.approve'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const user = (req as { user?: { id?: string; email?: string } }).user
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []
    if (ids.length === 0) {
      res.status(400).json({ error: 'No invoices selected' })
      return
    }
    const now = new Date().toISOString()
    let approved = 0
    let poCreated = 0
    let awaitingSecond = 0
    const failed: string[] = []
    const skipped: string[] = []
    for (const id of ids) {
      const { data: inv } = await supabase.from('invoices').select('*').eq('id', id).maybeSingle()
      if (!inv) {
        failed.push(id)
        continue
      }
      if (!canApprove(inv.status)) {
        skipped.push(id)
        continue
      }
      const locked = writeBlocked(actorKey(req as { user?: AuthUser }), invoiceBudgetDate(inv))
      if (locked) {
        res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
        return
      }
      try {
        await enforceContractBalance(String(inv.contract_id ?? ''), invoiceApprovedAmount(inv), String(inv.id))
      } catch {
        failed.push(id)
        continue
      }
      const second = await secondApprovalRequired(inv.status, invoiceApprovedAmount(inv))
      const approvedSnapshot = Number(inv.approved_amount) > 0 ? inv.approved_amount : null
      if (second && !inv.first_approved_by) {
        const { data: firstRows, error } = await supabase
          .from('invoices')
          .update({
            first_approved_by: user?.email ?? null,
            first_approved_at: now,
            approved_amount: approvedSnapshot,
            row_version: (Number(inv.row_version) || 1) + 1,
            updated_at: now,
            updated_by: user?.email,
          })
          .eq('id', id)
          .eq('row_version', Number(inv.row_version) || 1)
          .select('id')
        if (error || !firstRows?.length) {
          failed.push(id)
          continue
        }
        awaitingSecond++
        await audit('FirstApprove', 'Invoice', id, `Invoice ${inv.invoice_no ?? id} recorded first approval`)
        continue
      }
      if (second && inv.first_approved_by === user?.email) {
        skipped.push(id)
        continue
      }
      const { data: approvedRows, error } = await supabase
        .from('invoices')
        .update({
          status: 'Approved',
          approved_by: user?.email,
          approved_date: now,
          approved_amount: approvedSnapshot,
          ...(second ? { second_approved_by: user?.email ?? null, second_approved_at: now } : {}),
          row_version: (Number(inv.row_version) || 1) + 1,
          updated_at: now,
          updated_by: user?.email,
        })
        .eq('id', id)
        .eq('row_version', Number(inv.row_version) || 1)
        .select('id')
      if (error || !approvedRows?.length) {
        failed.push(id)
        continue
      }
      approved++
      await audit('BulkApprove', 'Invoice', id, `Invoice ${inv.invoice_no ?? id} bulk-approved`)
      if (await shouldAutoGeneratePo()) {
        const { created } = await createPo(supabase, id, user?.email)
        if (created) poCreated++
      }
    }
    res.json({ approved, poCreated, awaitingSecond, failed, skipped })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.post('/invoices/bulk-reject', authRequired, requirePermission('invoice.reject'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const user = (req as { user?: { email?: string } }).user
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []
    const reason = String(req.body?.reason ?? '').trim()
    if (ids.length === 0) {
      res.status(400).json({ error: 'No invoices selected' })
      return
    }
    if (!reason) {
      res.status(400).json({ error: 'Rejection reason is required' })
      return
    }
    const now = new Date().toISOString()
    let rejected = 0
    const skipped: string[] = []
    for (const id of ids) {
      const { data: inv } = await supabase.from('invoices').select('*').eq('id', id).maybeSingle()
      if (!inv) {
        skipped.push(id)
        continue
      }
      if (!canReject(inv.status)) {
        skipped.push(id)
        continue
      }
      const locked = writeBlocked(actorKey(req as { user?: AuthUser }), invoiceBudgetDate(inv))
      if (locked) {
        res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
        return
      }
      const { data: rejectedRows, error } = await supabase
        .from('invoices')
        .update({
          status: 'Rejected',
          approved_by: user?.email,
          approved_date: now,
          approved_amount: null,
          first_approved_by: null,
          first_approved_at: null,
          second_approved_by: null,
          second_approved_at: null,
          remarks: reason,
          row_version: (Number(inv.row_version) || 1) + 1,
          updated_at: now,
          updated_by: user?.email,
        })
        .eq('id', id)
        .eq('row_version', Number(inv.row_version) || 1)
        .select('id')
      if (error || !rejectedRows?.length) {
        skipped.push(id)
        continue
      }
      rejected++
      await audit('BulkReject', 'Invoice', id, `Invoice ${inv.invoice_no ?? id} bulk-rejected: ${reason}`)
    }
    res.json({ rejected, skipped })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.post('/invoices/:id/approve', authRequired, requirePermission('invoice.approve'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const user = (req as { user?: { email?: string } }).user
    const { remarks, approvedAmount } = req.body ?? {}
    const { data: existing } = await supabase.from('invoices').select('*').eq('id', req.params.id).maybeSingle()
    if (!existing) {
      res.status(404).json({ error: 'Invoice not found' })
      return
    }
    assertCanApprove(existing.status)
    const locked = writeBlocked(actorKey(req as { user?: AuthUser }), invoiceBudgetDate(existing))
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const invoiceAmount = Number(existing.amount) || 0
    const approved = parseApprovedAmount(approvedAmount, invoiceAmount)
    const effectiveAmount = approved ?? invoiceApprovedAmount(existing)
    const previousApproved = Number(existing.approved_amount) > 0 ? existing.approved_amount : null
    await enforceContractBalance(String(existing.contract_id ?? ''), effectiveAmount, existing.id)
    const second = await secondApprovalRequired(existing.status, effectiveAmount)
    const now = new Date().toISOString()
    const remarksValue = remarks !== undefined ? String(remarks).trim() || null : existing.remarks
    const rowVersion = Number(existing.row_version) || 1

    if (second && !existing.first_approved_by) {
      const { data, error } = await supabase
        .from('invoices')
        .update({
          first_approved_by: user?.email ?? null,
          first_approved_at: now,
          approved_amount: approved ?? previousApproved,
          remarks: remarksValue,
          row_version: rowVersion + 1,
          updated_at: now,
          updated_by: user?.email,
        })
        .eq('id', req.params.id)
        .eq('row_version', rowVersion)
        .select()
        .single()
      if (error || !data) {
        res.status(409).json({ error: 'Invoice changed while approving; reload and try again' })
        return
      }
      await audit('FirstApprove', 'Invoice', data.id, `Invoice ${data.invoice_no} recorded first approval`)
      res.json({ invoice: data, po: null, requiresSecondApproval: true })
      return
    }

    if (second && existing.first_approved_by === user?.email) {
      res.status(400).json({ error: 'Second approval must be given by a different user' })
      return
    }

    const { data, error } = await supabase
      .from('invoices')
      .update({
        status: 'Approved',
        approved_by: user?.email,
        approved_date: now,
        approved_amount: approved ?? previousApproved,
        remarks: remarksValue,
        ...(second ? { second_approved_by: user?.email ?? null, second_approved_at: now } : {}),
        row_version: rowVersion + 1,
        updated_at: now,
        updated_by: user?.email,
      })
      .eq('id', req.params.id)
      .eq('row_version', rowVersion)
      .select()
      .single()
    if (error || !data) {
      res.status(409).json({ error: 'Invoice changed while approving; reload and try again' })
      return
    }
    await audit(
      second ? 'SecondApprove' : 'Approve',
      'Invoice',
      data.id,
      `Invoice ${data.invoice_no} approved${second ? ' by second approver' : ''}`,
    )
    let po: { id: string } | null = null
    if (await shouldAutoGeneratePo()) {
      const generated = await createPo(supabase, data.id, user?.email)
      if (generated.error) {
        throw new Error(`Invoice approved but PO generation failed: ${generated.error}`)
      }
      po = generated.po
    }
    res.json({ invoice: data, po, requiresSecondApproval: false })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.post('/invoices/:id/reject', authRequired, requirePermission('invoice.reject'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const user = (req as { user?: { email?: string } }).user
    const reason = String(req.body?.reason ?? '').trim()
    if (!reason) {
      res.status(400).json({ error: 'Rejection reason is required' })
      return
    }
    const { data: existing } = await supabase.from('invoices').select('*').eq('id', req.params.id).maybeSingle()
    if (!existing) {
      res.status(404).json({ error: 'Invoice not found' })
      return
    }
    assertCanReject(existing.status)
    const locked = writeBlocked(actorKey(req as { user?: AuthUser }), invoiceBudgetDate(existing))
    if (locked) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: locked, code: 'FY_LOCKED' })
      return
    }
    const now = new Date().toISOString()
    const { data, error } = await supabase
      .from('invoices')
      .update({
        status: 'Rejected',
        approved_by: user?.email,
        approved_date: now,
        approved_amount: null,
        first_approved_by: null,
        first_approved_at: null,
        second_approved_by: null,
        second_approved_at: null,
        remarks: reason,
        row_version: (Number(existing.row_version) || 1) + 1,
        updated_at: now,
        updated_by: user?.email,
      })
      .eq('id', req.params.id)
      .eq('row_version', Number(existing.row_version) || 1)
      .select()
      .single()
    if (error || !data) {
      res.status(409).json({ error: 'Invoice changed while rejecting; reload and try again' })
      return
    }
    await audit('Reject', 'Invoice', data.id, `Invoice ${data.invoice_no} rejected: ${reason}`)
    res.json({ invoice: data })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.post('/invoices/:id/po', authRequired, requirePermission('po.generate'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const user = (req as { user?: { email?: string } }).user
    const { data: invoice } = await supabase
      .from('invoices')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle()
    if (!invoice) {
      res.status(404).json({ error: 'Invoice not found' })
      return
    }
    const lockedPo = writeBlockedForPayment(actorKey(req as { user?: AuthUser }), invoice.invoice_date, invoice.status, invoice.service_from)
    if (lockedPo) {
      res.status(403).json({ error: LOCKED_FY_MESSAGE, fy: lockedPo, code: 'FY_LOCKED' })
      return
    }
    if (invoice.status !== 'Approved') {
      res.status(400).json({ error: 'Payment order requires an approved invoice' })
      return
    }
    const invoiceId = String(req.params.id)
    const { po, created, error: poError } = await createPo(supabase, invoiceId, user?.email)
    if (poError) {
      res.status(400).json({ error: poError })
      return
    }
    if (po) {
      res.status(created ? 201 : 200).json({ po })
      return
    }
    res.status(400).json({ error: 'Could not generate payment order' })
  } catch (err) {
    next(err)
  }
})

invoicesRouter.get('/invoices/:id/po', authRequired, requirePermission('invoice.view'), async (req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('po_versions')
      .select('*')
      .eq('invoice_id', req.params.id)
      .order('generated_at', { ascending: false })
    if (error) {
      throw new Error(`Failed to load payment orders: ${error?.message}`)
    }
    res.json({ poVersions: data ?? [] })
  } catch (err) {
    next(err)
  }
})
