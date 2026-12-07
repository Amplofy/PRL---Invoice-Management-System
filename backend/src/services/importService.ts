import { getSupabase } from '../config/supabase.js'
import { HttpError } from '../middleware/error.js'
import { LOCKED_FY_MESSAGE, writeBlocked } from './fyLock.js'
import { parseImportDate } from './calendarDate.js'
import type { ImportBatch, ImportPreviewRow, ImportType } from '../types/index.js'
import { legacyServiceRows, replaceInvoiceServices, saveInvoiceServices } from './invoiceServices.js'
import { assertSafeImportRows } from './importLibrary.js'

const INVOICE_STATUSES = ['Pending', 'Approved', 'Rejected', 'Draft', 'Void', 'Paid']
const CONTRACT_STATUSES = ['Open', 'Closed', 'Expiring', 'Expired']

async function getSetting(key: string): Promise<string | null> {
  const supabase = getSupabase()
  const { data } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle()
  return (data as { value?: string } | null)?.value ?? null
}

function asString(v: unknown): string {
  return String(v ?? '').trim()
}

function parseNumericCell(v: unknown): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return null
  let body = String(v)
    .replace(/\u00a0/g, ' ')
    .replace(/\b(?:rs|pkr|usd|inr|sar|aed)\b\.?/gi, ' ')
    .replace(/[$€£¥₹]/g, ' ')
    .trim()
  if (!body) return null
  const negative = /^\(.*\)$/.test(body) || /^-\s*/.test(body) || /(^|[^/])-\s*$/.test(body)
  body = body
    .replace(/^\((.*)\)$/, '$1')
    .replace(/^-/, '')
    .replace(/-$/, '')
    .replace(/\/-$/, '')
    .replace(/\/$/, '')
    .replace(/\s+/g, '')
  if (!/^[0-9][0-9.,]*$/.test(body)) return null
  const cleaned = body.replace(/^[.,]+|[.,]+$/g, '')
  if (!cleaned) return null

  // A single comma with a 3+ digit tail is grouping; a single dot is decimal.
  // Whichever separator comes last is the decimal point; the other is grouping.
  const lastDot = cleaned.lastIndexOf('.')
  const lastComma = cleaned.lastIndexOf(',')
  let decimal: '.' | ',' | null = null
  if (lastDot >= 0 && lastComma >= 0) {
    decimal = lastDot > lastComma ? '.' : ','
  } else if (lastComma >= 0) {
    const tail = cleaned.slice(lastComma + 1)
    decimal = tail.length > 0 && tail.length <= 2 ? ',' : null
  } else if (lastDot >= 0) {
    const groups = cleaned.split('.')
    if (groups.length > 2) {
      const tail = groups.at(-1) ?? ''
      decimal = tail.length > 0 && tail.length <= 2 ? '.' : null
    } else {
      decimal = '.'
    }
  }

  let normalized: string
  if (decimal) {
    const index = decimal === '.' ? lastDot : lastComma
    const whole = cleaned.slice(0, index).replace(/[.,]/g, '')
    const fraction = cleaned.slice(index + 1).replace(/[.,]/g, '')
    normalized = fraction ? `${whole}.${fraction}` : whole
  } else {
    normalized = cleaned.replace(/[.,]/g, '')
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  const n = Number(normalized)
  if (!Number.isFinite(n)) return null
  return negative ? -Math.abs(n) : n
}

function asNumber(v: unknown): number {
  const n = parseNumericCell(v)
  return n === null ? NaN : n
}

/**
 * Imported dates must land exactly as written in the file, so parsing delegates
 * to the canonical, timezone-independent reader (see services/calendarDate.ts).
 */
const asDate = parseImportDate

/**
 * `invoices.approved_date` is a timestamptz. Pinning the imported civil date to
 * UTC midnight keeps the day stable whatever the database session timezone is.
 */
function dateOnlyToUtcTimestamp(ymd: string | null): string | null {
  return ymd ? `${ymd}T00:00:00.000Z` : null
}

function isDateValid(d: string | null): boolean {
  if (!d) return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const day = Number(m[3])
  // Date.parse silently rolls 31/02/2026 into March, so verify the parts survive.
  const probe = new Date(Date.UTC(y, mo - 1, day))
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === day
}

const GENERIC_ALIASES = new Set([
  'invoice', 'date', 'contract', 'value', 'amount', 'vendor', 'name', 'status', 'state',
  'note', 'notes', 'trip', 'product', 'location', 'service', 'description', 'line', 'item',
  'cost', 'from', 'to', 'email', 'party', 'category', 'scope', 'work', 'serial', 'sr',
  'sno', 'seq', 'bill', 'start', 'end', 'supplier', 'contractor', 'material', 'commodity',
  'site', 'place', 'terminal', 'port', 'tanker', 'vehicle', 'truck', 'element', 'gl',
  'approver', 'total', 'month', 't1', 't2', 't3', 'inv', 'expiry', 'commencement', 'wef', 'upto',
])

/** Header text without parenthetical units or currency noise, for exact matching. */
function headerBase(original: string): string {
  return original
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(?:rs|pkr|usd|inr|sar|aed|in)\b\.?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function mapToColumn(row: Record<string, unknown>, aliases: string[]): unknown {
  let best: { alias: string; value: unknown; exact: boolean } | null = null
  for (const key of Object.keys(row)) {
    const original = key.toLowerCase()
    const base = headerBase(original)
    const norm = base.replace(/[^a-z0-9]/g, '')
    const rawNorm = original.replace(/[^a-z0-9]/g, '')
    for (const a of aliases) {
      const an = a.toLowerCase().replace(/[^a-z0-9]/g, '')
      const exact = norm === an || rawNorm === an
      const escaped = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const boundary = !GENERIC_ALIASES.has(an) &&
        new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(base)
      if (!exact && !boundary) continue
      const v = row[key]
      if (v === '' || v == null) continue
      if (!best || (exact && !best.exact) || (exact === best.exact && an.length > best.alias.length)) {
        best = { alias: an, value: v, exact }
      }
    }
  }
  return best?.value ?? null
}

export function validateVendorRow(row: Record<string, unknown>): string[] {
  const errors: string[] = []
  const name = asString(mapToColumn(row, ['name', 'vendorname', 'vendor_name', 'vendor', 'supplier', 'suppliername', 'party', 'partyname']))
  if (!name) errors.push('Vendor name is required')
  return errors
}

export function validateContractRow(row: Record<string, unknown>): string[] {
  const errors: string[] = []
  const no = asString(mapToColumn(row, ['contractno', 'contract_no', 'contractid', 'contractnumber', 'contract', 'agreementno', 'agreement', 'lcno']))
  const vendor = asString(mapToColumn(row, ['vendor', 'vendorname', 'vendor_name', 'supplier', 'suppliername', 'party', 'partyname', 'contractor']))
  const start = asDate(mapToColumn(row, ['start', 'startdate', 'start_date', 'fromdate', 'from', 'commencementdate', 'commencement', 'effectivefrom', 'wef']))
  const end = asDate(mapToColumn(row, ['end', 'enddate', 'end_date', 'todate', 'to', 'expiry', 'expirydate', 'validtill', 'validuntil', 'upto']))
  const value = asNumber(mapToColumn(row, ['value', 'amount', 'contractvalue', 'contractamount', 'totalvalue', 'totalamount']))
  if (!no) errors.push('Contract number is required')
  if (!vendor) errors.push('Vendor name is required')
  if (!start || !isDateValid(start)) errors.push('Valid start date is required')
  if (!end || !isDateValid(end)) errors.push('Valid end date is required')
  if (start && end && isDateValid(start) && isDateValid(end) && new Date(end) < new Date(start)) {
    errors.push('End date cannot be before start date')
  }
  if (Number.isNaN(value) || value < 0) errors.push('Contract value must be a positive number')
  return errors
}

export async function validateInvoiceRow(row: Record<string, unknown>): Promise<string[]> {
  const errors: string[] = []
  const invoiceNo = asString(mapToColumn(row, ['invoiceno', 'invoice_no', 'invoicenumber', 'invoice', 'billno', 'billnumber', 'bill', 'invno', 'invnumber', 'documentno', 'docno', 'voucherno']))
  const amount = asNumber(mapToColumn(row, ['amount', 'value', 'invoiceamount', 'billamount', 'netamount', 'totalamount', 'netvalue', 'total', 'amountrs', 'grossamount']))
  const approved = parseNumericCell(mapToColumn(row, ['approvedamount', 'approved_amount', 'approvedamt', 'approvedvalue', 'sanctionedamount', 'approvedtotal', 'approvedsnapshot', 'approvalsnapshot', 'snapshotamount']))
  const trips = parseNumericCell(mapToColumn(row, ['trips', 'trip', 'nooftrips', 'tripcount', 'numberoftrips']))
  const invoiceDate = asDate(mapToColumn(row, ['invoicedate', 'invoice_date', 'billdate', 'invdate', 'date', 'dated']))
  const processingDate = asDate(mapToColumn(row, ['processingdate', 'processing_date', 'processedon', 'processdate', 'receiveddate', 'receiptdate']))
  const serviceFrom = asDate(mapToColumn(row, ['servicefrom', 'service_from', 'servicestart', 'periodfrom', 'periodstart', 'from', 'servicesmonth', 'servicemonth', 'svcmonth', 'monthofservice']))
  const serviceTo = asDate(mapToColumn(row, ['serviceto', 'service_to', 'serviceend', 'periodto', 'periodend', 'to']))
  const contractNo = asString(mapToColumn(row, ['contractno', 'contract_no', 'contractnumber', 'contractid', 'contract', 'agreementno', 'agreement', 'lcno']))

  if (!invoiceNo) errors.push('Invoice number is required')
  const roundedAmount = Number.isNaN(amount) ? NaN : Math.round(amount * 100) / 100
  const roundedApproved = approved === null ? null : Math.round(approved * 100) / 100
  if (Number.isNaN(amount) || amount <= 0) errors.push('Amount must be a positive number')
  else if (roundedAmount <= 0) errors.push('Amount must be at least 0.01')
  if (roundedApproved !== null && roundedApproved < 0) errors.push('Approved amount cannot be negative')
  if (roundedApproved !== null && roundedApproved > 0 && !Number.isNaN(amount) && roundedApproved > roundedAmount)
    errors.push('Approved amount cannot exceed the invoice amount')
  if (trips !== null && (!Number.isInteger(trips) || trips < 0))
    errors.push('Trips must be a non-negative whole number')
  if (!invoiceDate || !isDateValid(invoiceDate)) errors.push('Valid invoice date is required')
  if (!processingDate || !isDateValid(processingDate))
    errors.push('Valid processing date is required')
  if (serviceFrom && !isDateValid(serviceFrom)) errors.push('Service From must be a valid date')
  if (serviceTo && !isDateValid(serviceTo)) errors.push('Service To must be a valid date')
  if (serviceFrom && serviceTo && isDateValid(serviceFrom) && isDateValid(serviceTo) && serviceTo < serviceFrom)
    errors.push('Service To cannot be before Service From')
  if (!contractNo) errors.push('Contract number is required')

  if (!Number.isNaN(amount)) {
    const maxRaw = await getSetting('maximum_invoice_amount')
    const max = Number(maxRaw)
    if (Number.isFinite(max) && max > 0 && roundedAmount > max) {
      errors.push(`Amount exceeds maximum allowed (${max})`)
    }
  }

  if (contractNo) {
    const supabase = getSupabase()
    const { data: existing } = await supabase
      .from('invoices')
      .select('id')
      .eq('invoice_no', invoiceNo)
      .maybeSingle()
    if (existing) errors.push('Invoice number already exists in system')
    const { data: contract } = await supabase
      .from('contracts')
      .select('id, start_date, end_date')
      .eq('contract_no', contractNo)
      .maybeSingle()
    if (!contract) {
      errors.push(`Contract ${contractNo} not found`)
    } else if (invoiceDate && isDateValid(invoiceDate)) {
      const d = new Date(invoiceDate)
      const s = new Date(contract.start_date as string)
      const e = new Date(contract.end_date as string)
      if (d < s || d > e) errors.push('Invoice date outside contract period')
    }
  }

  return errors
}

export async function validateRows(
  type: ImportType,
  rows: Record<string, unknown>[],
): Promise<ImportPreviewRow[]> {
  const preview: ImportPreviewRow[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    let errors: string[] = []
    if (type === 'vendors') errors = validateVendorRow(row)
    else if (type === 'contracts') errors = validateContractRow(row)
    else errors = await validateInvoiceRow(row)
    preview.push({ index: i + 1, data: row, errors, valid: errors.length === 0 })
  }
  return preview
}

function str(row: Record<string, unknown>, key: string): string | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

/**
 * Parse a spreadsheet numeric cell. Blank, missing, null and undefined values
 * stay null so they do not become a real 0 (which previously turned every
 * imported invoice's approved_amount into 0 and blanked out PO amounts).
 */
export function optionalNumber(row: Record<string, unknown>, key: string): number | null {
  return parseNumericCell(row[key])
}

function statusOf(row: Record<string, unknown>, allowed: string[], fallback: string): string {
  const s = str(row, 'status')
  if (!s) return fallback
  const hit = allowed.find((a) => a.toLowerCase() === s.toLowerCase())
  return hit ?? fallback
}

const FY_QUERY_CHUNK = 200

function chunk<T>(items: T[], size = FY_QUERY_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * Imports write directly to the tables, so they must honour the fiscal-year
 * lock exactly like the invoice and contract endpoints. Both the incoming
 * budget date and the stored date are checked: an overwrite can move a row out
 * of a closed year, but it must not mutate the closed-year record to do so.
 */
export async function assertImportWritable(
  type: ImportType,
  rows: Record<string, unknown>[],
  userKey: string,
  allowLocked = false,
): Promise<void> {
  if (allowLocked || type === 'vendors' || rows.length === 0) return
  const supabase = getSupabase()
  const key = userKey || 'anon'
  const blocked = (date: string | null | undefined): boolean => writeBlocked(key, date) !== null

  if (type === 'contracts') {
    const numbers = [...new Set(rows.map((row) => str(row, 'contract_no')).filter((v): v is string => !!v))]
    const stored = new Map<string, string | null>()
    for (const part of chunk(numbers)) {
      const { data } = await supabase.from('contracts').select('contract_no, start_date').in('contract_no', part)
      for (const row of data ?? []) stored.set(String(row.contract_no), (row.start_date as string | null) ?? null)
    }
    for (const row of rows) {
      const no = str(row, 'contract_no')
      if (!no) continue
      if (blocked(stored.get(no)) || blocked(str(row, 'start_date'))) {
        throw new HttpError(423, LOCKED_FY_MESSAGE)
      }
    }
    return
  }

  const numbers = [...new Set(rows.map((row) => str(row, 'invoice_no')).filter((v): v is string => !!v))]
  const stored = new Map<string, { service_from: string | null; invoice_date: string | null }>()
  for (const part of chunk(numbers)) {
    const { data } = await supabase
      .from('invoices')
      .select('invoice_no, service_from, invoice_date')
      .in('invoice_no', part)
    for (const row of data ?? []) {
      stored.set(String(row.invoice_no), {
        service_from: (row.service_from as string | null) ?? null,
        invoice_date: (row.invoice_date as string | null) ?? null,
      })
    }
  }
  for (const row of rows) {
    const no = str(row, 'invoice_no')
    const previous = no ? stored.get(no) : undefined
    const nextDate = str(row, 'service_from') ?? str(row, 'invoice_date')
    if (blocked(previous?.service_from) || blocked(previous?.invoice_date) || blocked(nextDate)) {
      throw new HttpError(423, LOCKED_FY_MESSAGE)
    }
  }
}

/** Insert canonical rows into the real tables. With overwrite=true, rows whose
 * unique key already exists are updated with the imported values instead of skipped. */
export async function applyImportRows(
  type: ImportType,
  rows: Record<string, unknown>[],
  userId?: string,
  overwrite = false,
): Promise<{ imported: number; skipped: number; updated: number }> {
  const supabase = getSupabase()
  let imported = 0
  let skipped = 0
  let updated = 0

  if (type === 'vendors') {
    for (const row of rows) {
      const name = str(row, 'name')
      if (!name) {
        skipped++
        continue
      }
      const email = str(row, 'email')
      const { data: existing } = await supabase.from('vendors').select('id').eq('name', name).maybeSingle()
      if (existing && overwrite) {
        const { error } = await supabase
          .from('vendors')
          .update(email ? { name, email } : { name })
          .eq('id', existing.id)
        if (error) skipped++
        else updated++
      } else if (existing) {
        skipped++
      } else {
        const { error } = await supabase
          .from('vendors')
          .insert(email ? { name, email } : { name })
        if (error) skipped++
        else imported++
      }
    }
    return { imported, skipped, updated }
  }

  if (type === 'contracts') {
    for (const row of rows) {
      const no = str(row, 'contract_no')
      const vendorName = str(row, 'vendor')
      const start = asDate(str(row, 'start_date'))
      const end = asDate(str(row, 'end_date'))
      const value = optionalNumber(row, 'value')
      if (!no || !vendorName || !start || !end || end < start || (value !== null && value < 0)) {
        skipped++
        continue
      }
      const { data: vendor } = await supabase
        .from('vendors')
        .select('id')
        .eq('name', vendorName)
        .maybeSingle()
      let vendorId: string | null = vendor?.id ?? null
      if (!vendorId) {
        const { data: nv, error: nvErr } = await supabase
          .from('vendors')
          .insert({ name: vendorName })
          .select('id')
          .single()
        if (!nvErr && nv) vendorId = nv.id
      }
      if (!vendorId) {
        skipped++
        continue
      }
      const payload = {
        contract_no: no,
        vendor_id: vendorId,
        service: str(row, 'service') ?? 'General',
        start_date: start,
        end_date: end,
        value: value === null ? 0 : Math.round(value * 100) / 100,
        status: statusOf(row, CONTRACT_STATUSES, 'Open'),
      }
      const { data: existing } = await supabase.from('contracts').select('id').eq('contract_no', no).maybeSingle()
      if (existing && overwrite) {
        const { error } = await supabase.from('contracts').update(payload).eq('id', existing.id)
        if (error) skipped++
        else updated++
      } else if (existing) {
        skipped++
      } else {
        const { error } = await supabase.from('contracts').insert(payload)
        if (error) skipped++
        else imported++
      }
    }
    return { imported, skipped, updated }
  }

  // invoices
  const { data: productRows } = await supabase.from('products').select('id, name, code')
  const productByName = new Map<string, { id: string; name: string }>()
  const productByCode = new Map<string, { id: string; name: string }>()
  for (const product of productRows ?? []) {
    const entry = { id: String(product.id), name: String(product.name) }
    productByName.set(entry.name.trim().toLowerCase(), entry)
    productByCode.set(String(product.code).trim().toUpperCase(), entry)
  }

  for (const row of rows) {
    const invoiceNo = str(row, 'invoice_no')
    const rawAmount = optionalNumber(row, 'amount')
    const amount = rawAmount === null ? null : Math.round(rawAmount * 100) / 100
    const invoiceDateRaw = str(row, 'invoice_date')
    const invoiceDate = asDate(invoiceDateRaw)
    const contractNo = str(row, 'contract_no')
    if (!invoiceNo || amount === null || amount <= 0 || !invoiceDate || !contractNo) {
      skipped++
      continue
    }
    const processingRaw = str(row, 'processing_date')
    const processingDate = asDate(processingRaw)
    const serviceFromRaw = str(row, 'service_from')
    const serviceFrom = asDate(serviceFromRaw)
    const serviceToRaw = str(row, 'service_to')
    const serviceTo = asDate(serviceToRaw)
    const approvedRaw = str(row, 'approved_date')
    const approvedDate = asDate(approvedRaw)
    const trips = optionalNumber(row, 'trips')
    const rawApprovedAmount = optionalNumber(row, 'approved_amount')
    const approvedAmount = rawApprovedAmount === null ? null : Math.round(rawApprovedAmount * 100) / 100
    if (
      (processingRaw && !processingDate) ||
      (serviceFromRaw && !serviceFrom) ||
      (serviceToRaw && !serviceTo) ||
      (approvedRaw && !approvedDate) ||
      (serviceFrom && serviceTo && serviceTo < serviceFrom) ||
      (trips !== null && (!Number.isInteger(trips) || trips < 0)) ||
      (approvedAmount !== null && (approvedAmount < 0 || (approvedAmount > 0 && approvedAmount > amount)))
    ) {
      skipped++
      continue
    }
    const { data: contract } = await supabase
      .from('contracts')
      .select('id')
      .eq('contract_no', contractNo)
      .maybeSingle()
    if (!contract) {
      skipped++
      continue
    }
    const productRaw = str(row, 'product')
    const product = productRaw
      ? productByName.get(productRaw.trim().toLowerCase()) ?? productByCode.get(productRaw.trim().toUpperCase())
      : undefined
    const productId = product?.id ?? null
    const productName = product?.name ?? productRaw
    const { data: existing } = await supabase
      .from('invoices')
      .select('*')
      .eq('invoice_no', invoiceNo)
      .maybeSingle()
    let status = statusOf(row, INVOICE_STATUSES, existing?.status ?? 'Pending')
    const nextServiceFrom = serviceFrom ?? null
    const nextServiceTo = serviceTo ?? null
    const existingServiceFrom = existing?.service_from ? String(existing.service_from).slice(0, 10) : null
    const existingServiceTo = existing?.service_to ? String(existing.service_to).slice(0, 10) : null
    const periodChanged =
      nextServiceFrom !== existingServiceFrom || nextServiceTo !== existingServiceTo
    if (
      existing &&
      ['Approved', 'Paid', 'Accepted'].includes(String(existing.status ?? '')) &&
      (Number(existing.amount) !== amount || existing.contract_id !== contract.id || periodChanged)
    ) {
      status = 'Pending'
    }
    const approvalStatus = ['Approved', 'Paid', 'Accepted'].includes(status)
    const existingApprovalStatus = ['Approved', 'Paid', 'Accepted'].includes(String(existing?.status ?? ''))
    if (
      existing &&
      ['Paid', 'Void'].includes(String(existing.status ?? '')) &&
      (Number(existing.amount) !== amount ||
        existing.contract_id !== contract.id ||
        periodChanged ||
        status !== existing.status)
    ) {
      skipped++
      continue
    }
    const keepApproval = Boolean(existing && approvalStatus && existingApprovalStatus)
    const approvedAmountValue = approvalStatus
      ? approvedAmount !== null && approvedAmount > 0
        ? approvedAmount
        : keepApproval && Number(existing?.approved_amount) > 0
          ? Number(existing?.approved_amount)
          : null
      : null
    const payload = {
      serial_no: str(row, 'serial_no'),
      processing_date: processingDate ?? invoiceDate,
      contract_id: contract.id,
      invoice_no: invoiceNo,
      invoice_date: invoiceDate,
      t1: str(row, 't1'),
      t2: str(row, 't2'),
      t3: str(row, 't3'),
      product_id: productId,
      product: productName,
      location: str(row, 'location'),
      tanker_name: str(row, 'tanker_name'),
      trips,
      item_no: str(row, 'item_no'),
      cost_element: str(row, 'cost_element'),
      service_from: serviceFrom,
      service_to: serviceTo,
      amount,
      status,
      approved_by: approvalStatus
        ? str(row, 'approved_by') ?? (keepApproval ? existing?.approved_by ?? null : null)
        : null,
      approved_date: approvalStatus
        ? approvedDate
          ? dateOnlyToUtcTimestamp(approvedDate)
          : keepApproval
            ? existing?.approved_date ?? null
            : null
        : null,
      approved_amount: approvedAmountValue,
      remarks: str(row, 'remarks'),
      ...(existing && !(approvalStatus && existingApprovalStatus)
        ? {
            first_approved_by: null,
            first_approved_at: null,
            second_approved_by: null,
            second_approved_at: null,
          }
        : {}),
      updated_at: new Date().toISOString(),
      updated_by: userId ?? null,
    }
    if (existing && overwrite) {
      const { count: serviceCount } = await supabase
        .from('invoice_services')
        .select('id', { count: 'exact', head: true })
        .eq('invoice_id', existing.id)
      if ((serviceCount ?? 0) > 1) {
        skipped++
        continue
      }
      const { error } = await supabase.from('invoices').update(payload).eq('id', existing.id)
      if (error) skipped++
      else {
        await replaceInvoiceServices(supabase, existing.id, legacyServiceRows(payload))
        updated++
      }
    } else if (existing) {
      skipped++
    } else {
      const { data: created, error } = await supabase
        .from('invoices')
        .insert({ ...payload, created_by: userId })
        .select('id')
        .single()
      if (error || !created) skipped++
      else {
        await saveInvoiceServices(supabase, created.id, legacyServiceRows(payload))
        imported++
      }
    }
  }
  return { imported, skipped, updated }
}

const DUP_KEY: Record<ImportType, { column: string; label: string }> = {
  invoices: { column: 'invoice_no', label: 'invoice no' },
  contracts: { column: 'contract_no', label: 'contract no' },
  vendors: { column: 'name', label: 'vendor name' },
}

const DUP_TABLE: Record<ImportType, string> = {
  invoices: 'invoices',
  contracts: 'contracts',
  vendors: 'vendors',
}

/** Detect rows whose unique key already exists in the system. */
export async function detectConflicts(
  type: ImportType,
  rows: Record<string, unknown>[],
): Promise<string[]> {
  const supabase = getSupabase()
  const { column, label } = DUP_KEY[type]
  const table = DUP_TABLE[type]
  const conflicts: string[] = []
  for (const row of rows) {
    const key = str(row, column)
    if (!key) continue
    const { data } = await supabase.from(table).select(column).eq(column, key).maybeSingle()
    if (data) conflicts.push(`${label} "${key}" already exists in system`)
  }
  return conflicts
}

export async function listBatches(): Promise<ImportBatch[]> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('import_batches')
    .select('*')
    .order('status', { ascending: true }) // pending first
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw new Error(`Failed to load import batches: ${error.message}`)
  return (data ?? []) as unknown as ImportBatch[]
}

export async function decideBatch(
  id: string,
  decision: 'approved' | 'rejected',
  decidedBy: string,
  overwrite = false,
  allowLocked = false,
  userKey = decidedBy,
): Promise<ImportBatch | null> {
  const supabase = getSupabase()
  const { data: batch } = await supabase
    .from('import_batches')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (!batch) return null
  if ((batch as ImportBatch).status !== 'pending') {
    throw new Error(`Batch already ${String((batch as ImportBatch).status)}`)
  }
  if (decision === 'approved') {
    const rows = ((batch as ImportBatch).rows ?? []) as Record<string, unknown>[]
    assertSafeImportRows(rows)
    await assertImportWritable((batch as ImportBatch).import_type, rows, userKey, allowLocked)
    await applyImportRows((batch as ImportBatch).import_type, rows, decidedBy, overwrite)
  }
  const { data: updated, error } = await supabase
    .from('import_batches')
    .update({ status: decision, decided_by: decidedBy, decided_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single()
  if (error) throw new Error(`Failed to update batch: ${error.message}`)
  return updated as unknown as ImportBatch
}

export async function createBatch(
  type: ImportType,
  rows: Record<string, unknown>[],
  conflicts: string[],
  fileName: string,
  submittedBy: string,
  mode: 'append' | 'overwrite' = 'append',
): Promise<ImportBatch> {
  assertSafeImportRows(rows)
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('import_batches')
    .insert({
      import_type: type,
      file_name: fileName,
      total_rows: rows.length,
      duplicate_rows: conflicts.length,
      status: 'pending',
      mode,
      rows,
      conflicts,
      submitted_by: submittedBy,
    })
    .select()
    .single()
  if (error) throw new Error(`Failed to save import batch: ${error.message}`)
  return data as unknown as ImportBatch
}
