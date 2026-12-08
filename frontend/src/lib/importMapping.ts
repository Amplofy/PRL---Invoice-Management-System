import type { SourceColumn } from './importParser'
import { dateToCalendarYmd, excelSerialToYmd, parseCalendarText } from './calendarDate'

export type ImportType = 'invoices' | 'contracts' | 'vendors'
export type FieldType = 'text' | 'number' | 'date' | 'status'

export interface ElementDef {
  key: string
  label: string
  type: FieldType
  required: boolean
  aliases: string[]
  /** Allowed raw values for status fields; anything else normalizes to null with a warning. */
  allowed?: string[]
}

export interface MappingEntry {
  columnKey: string | null
  confidence: 'high' | 'low' | 'manual'
}

export type MappingState = Record<string, MappingEntry>

export const IMPORT_SCHEMAS: Record<ImportType, ElementDef[]> = {
  invoices: [
    { key: 'serial_no', label: 'Serial No', type: 'text', required: false, aliases: ['serial no', 'serial number', 'sr no', 's no', 'sno', 'sl no', 'serial', 'sr', 'seq', 'sequence'] },
    { key: 'processing_date', label: 'Processing Date', type: 'date', required: false, aliases: ['processing date', 'processed on', 'process date', 'received date', 'receipt date'] },
    { key: 'invoice_no', label: 'Invoice No', type: 'text', required: true, aliases: ['invoice no', 'invoice', 'invoice number', 'bill no', 'bill number', 'bill', 'inv no', 'inv number', 'document no', 'doc no', 'voucher no'] },
    { key: 'invoice_date', label: 'Invoice Date', type: 'date', required: true, aliases: ['invoice date', 'bill date', 'date', 'dated', 'inv date'] },
    { key: 't1', label: 'Service Type 1', type: 'text', required: false, aliases: ['t1', 'type1', 'service type 1', 'service type', 'activity 1', 'operation'] },
    { key: 't2', label: 'Service Type 2', type: 'text', required: false, aliases: ['t2', 'type2', 'service type 2', 'activity 2', 'service'] },
    { key: 't3', label: 'Service Type 3', type: 'text', required: false, aliases: ['t3', 'type3', 'service type 3', 'activity 3', 'description', 'service description', 'item description'] },
    { key: 'product', label: 'Product', type: 'text', required: false, aliases: ['product', 'product name', 'product code', 'product description', 'item name', 'material', 'commodity'] },
    { key: 'location', label: 'Location', type: 'text', required: false, aliases: ['location', 'site', 'place', 'terminal', 'port', 'where'] },
    { key: 'tanker_name', label: 'Tanker Name', type: 'text', required: false, aliases: ['tanker name', 'tanker', 'vehicle no', 'truck no', 'vehicle', 'truck'] },
    { key: 'trips', label: 'Trips', type: 'number', required: false, aliases: ['trips', 'trip', 'no of trips', 'number of trips', 'trip count'] },
    { key: 'item_no', label: 'Item No', type: 'text', required: false, aliases: ['item no', 'item', 'item number', 'line no', 'line item', 'line'] },
    { key: 'cost_element', label: 'Cost Element', type: 'text', required: false, aliases: ['cost element', 'cost', 'element', 'cost centre', 'cost center', 'gl account', 'gl'] },
    { key: 'service_from', label: 'Service From', type: 'date', required: false, aliases: ['service from', 'service start', 'period from', 'period start', 'from', 'services month', 'service month', 'svc month', 'month of service'] },
    { key: 'service_to', label: 'Service To', type: 'date', required: false, aliases: ['service to', 'service end', 'period to', 'period end', 'to'] },
    { key: 'amount', label: 'Amount', type: 'number', required: true, aliases: ['amount', 'invoice amount', 'bill amount', 'net amount', 'total amount', 'value', 'net value', 'total', 'amount rs', 'gross amount'] },
    { key: 'status', label: 'Status', type: 'status', required: false, allowed: ['pending', 'approved', 'rejected', 'draft', 'void', 'paid'], aliases: ['status', 'invoice status', 'approval status', 'state'] },
    { key: 'approved_by', label: 'Approved By', type: 'text', required: false, aliases: ['approved by', 'approver', 'approved person', 'authorized by', 'authorised by'] },
    { key: 'approved_date', label: 'Approved Date', type: 'date', required: false, aliases: ['approved date', 'approval date', 'approved on', 'date approved', 'approval on'] },
    { key: 'approved_amount', label: 'Approved Amount', type: 'number', required: false, aliases: ['approved amount', 'approved value', 'sanctioned amount', 'approved amt', 'approved total', 'approved snapshot', 'approval snapshot', 'snapshot amount'] },
    { key: 'contract_no', label: 'Contract No', type: 'text', required: true, aliases: ['contract no', 'contract', 'contract number', 'contract id', 'agreement no', 'agreement', 'lc no'] },
    { key: 'remarks', label: 'Remarks', type: 'text', required: false, aliases: ['remarks', 'remark', 'comments', 'comment', 'notes', 'note'] },
  ],
  contracts: [
    { key: 'contract_no', label: 'Contract No', type: 'text', required: true, aliases: ['contract no', 'contract', 'contract number', 'contract id', 'agreement no', 'agreement'] },
    { key: 'vendor', label: 'Vendor Name', type: 'text', required: true, aliases: ['vendor', 'vendor name', 'supplier', 'supplier name', 'party', 'party name', 'contractor'] },
    { key: 'service', label: 'Service', type: 'text', required: false, aliases: ['service', 'service category', 'service type', 'category', 'scope', 'work'] },
    { key: 'start_date', label: 'Start Date', type: 'date', required: true, aliases: ['start date', 'from date', 'from', 'commencement', 'commencement date', 'effective from', 'wef'] },
    { key: 'end_date', label: 'End Date', type: 'date', required: true, aliases: ['end date', 'to date', 'to', 'expiry', 'expiry date', 'valid till', 'valid until', 'upto'] },
    { key: 'value', label: 'Contract Value', type: 'number', required: true, aliases: ['contract value', 'value', 'amount', 'contract amount', 'total value', 'total amount'] },
    { key: 'status', label: 'Status', type: 'status', required: false, allowed: ['open', 'closed', 'expiring'], aliases: ['status', 'contract status', 'state'] },
  ],
  vendors: [
    { key: 'name', label: 'Vendor Name', type: 'text', required: true, aliases: ['name', 'vendor name', 'vendor', 'supplier', 'supplier name', 'party', 'party name'] },
    { key: 'email', label: 'Email', type: 'text', required: false, aliases: ['email', 'e mail', 'email address', 'mail', 'contact email'] },
  ],
}

export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

function tokenize(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean)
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
function headerBase(header: string): string {
  return header
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(?:rs|pkr|usd|inr|sar|aed|in)\b\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function scoreHeader(el: ElementDef, header: string, samples: unknown[]): number {
  const base = headerBase(header)
  const h = norm(base)
  const raw = norm(header)
  if (!h) return 0
  let best = 0
  for (const alias of el.aliases) {
    const a = norm(alias)
    if (h === a || raw === a) best = Math.max(best, 1)
    else if (!GENERIC_ALIASES.has(a) && a.length >= 4 && (h.includes(a) || a.includes(h))) {
      best = Math.max(best, 0.85)
    } else if (!GENERIC_ALIASES.has(a)) {
      const ht = tokenize(base)
      const at = tokenize(alias)
      const overlap = at.filter((t) => ht.includes(t)).length
      if (overlap > 0) best = Math.max(best, (0.45 * overlap) / at.length)
    }
  }
  if (el.type === 'number' && samples.length > 0) {
    const numeric = samples.filter((v) => typeof v === 'number' || /^[\sRs.,()-]*\d[\d,.]*$/.test(String(v))).length
    if (numeric === samples.length && best > 0) best = Math.min(1, best + 0.1)
  }
  if (el.type === 'date' && samples.length > 0) {
    const dated = samples.filter((v) => v instanceof Date || /\d{1,4}[-/]\d{1,2}[-/]\d{1,4}/.test(String(v))).length
    if (dated >= Math.ceil(samples.length / 2) && best > 0) best = Math.min(1, best + 0.1)
  }
  if (el.type === 'status' && samples.length > 0) {
    const allowed = new Set((el.allowed ?? []).map((a) => a.toLowerCase()))
    const hits = samples.filter((v) => allowed.has(String(v).trim().toLowerCase())).length
    // Samples prove this is some other "status" column (e.g. "Accepted"); ignore it
    // so the column that really carries approval values wins the name match.
    if (hits === 0) return 0
    if (best > 0) best = Math.min(1, best + 0.1)
  }
  return best
}

export function autoMap(columns: SourceColumn[], schema: ElementDef[]): MappingState {
  const state: MappingState = {}
  const taken = new Set<string>()
  const candidates: Array<{ el: ElementDef; col: SourceColumn; score: number }> = []
  for (const el of schema) {
    for (const col of columns) {
      const score = scoreHeader(el, col.header, col.samples)
      if (score > 0.44) candidates.push({ el, col, score })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  for (const { el, col, score } of candidates) {
    if (state[el.key]?.columnKey || taken.has(col.key)) continue
    state[el.key] = { columnKey: col.key, confidence: score >= 0.85 ? 'high' : 'low' }
    taken.add(col.key)
  }
  for (const el of schema) {
    if (!state[el.key]) state[el.key] = { columnKey: null, confidence: 'high' }
  }
  return state
}

function iso(d: Date): string {
  return dateToCalendarYmd(d)
}

/**
 * Canonical YYYY-MM-DD for an imported date cell. Every branch resolves the date
 * from the value itself (Excel serial or the day/month/year written in the text)
 * so the browser timezone never moves an imported date.
 */
export function normalizeDate(raw: unknown): { value: string | null; warning?: string } {
  if (raw === null || raw === undefined || raw === '') return { value: null }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? { value: null } : { value: iso(raw) }
  }
  if (typeof raw === 'number') {
    if (raw > 20000 && raw < 80000) return { value: excelSerialToYmd(raw) }
    return { value: null, warning: `unreadable date "${raw}"` }
  }
  const s = String(raw).replace(/\u00a0/g, ' ').trim()
  if (!s) return { value: null }
  if (/^\d{5}(\.\d+)?$/.test(s)) return { value: excelSerialToYmd(Number(s)) }
  const parsed = parseCalendarText(s)
  if (parsed) return parsed
  return { value: null, warning: `unreadable date "${s}"` }
}

/** Parse accounting text, Indian/European grouping and currency suffixes. */
export function parseNumericCell(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'boolean') return null
  let body = String(raw)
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

export function normalizeNumber(raw: unknown): { value: number | null; warning?: string } {
  if (raw === null || raw === undefined || raw === '') return { value: null }
  const parsed = parseNumericCell(raw)
  if (parsed === null) {
    return { value: null, warning: `unreadable number "${String(raw).trim()}"` }
  }
  return { value: Math.round(parsed * 100) / 100 }
}

export function normalizeText(raw: unknown): { value: string | null } {
  if (raw === null || raw === undefined) return { value: null }
  const s = String(raw).replace(/\u00a0/g, ' ').trim()
  return { value: s === '' ? null : s }
}

export function normalizeStatus(
  raw: unknown,
  allowed: string[],
): { value: string | null; warning?: string } {
  const { value } = normalizeText(raw)
  if (!value) return { value: null }
  const low = value.toLowerCase()
  const hit = allowed.find((a) => a.toLowerCase() === low)
  if (hit) return { value: hit.charAt(0).toUpperCase() + hit.slice(1).toLowerCase() }
  return { value: null, warning: `unknown status "${value}" — imports as default` }
}

export function normalizeValue(
  type: FieldType,
  raw: unknown,
  allowed?: string[],
): { value: string | number | null; warning?: string } {
  if (type === 'date') return normalizeDate(raw)
  if (type === 'number') return normalizeNumber(raw)
  if (type === 'status') return normalizeStatus(raw, allowed ?? [])
  return normalizeText(raw)
}

const TEMPLATE_STORAGE_KEY = 'prl-eoms-import-templates-v2'
const templates = new Map<string, MappingState>()
let templatesLoaded = false

function templateKey(type: ImportType, signature: string): string {
  return `${type}::${signature}`
}

function loadTemplates(): void {
  if (templatesLoaded) return
  templatesLoaded = true
  try {
    const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, { mapping?: MappingState }>
    for (const [key, value] of Object.entries(parsed)) {
      if (value?.mapping) templates.set(key, value.mapping)
    }
  } catch {
    // storage unavailable or corrupt — start with an empty template set
  }
}

function persistTemplates(): void {
  try {
    const payload: Record<string, { mapping: MappingState }> = {}
    for (const [key, mapping] of templates) payload[key] = { mapping }
    localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // storage unavailable — templates stay in memory for this session
  }
}

export function signatureOf(columns: SourceColumn[]): string {
  return columns.map((c) => norm(c.header)).join('|')
}

export function loadTemplate(type: ImportType, signature: string): MappingState | null {
  loadTemplates()
  return templates.get(templateKey(type, signature)) ?? null
}

export function saveTemplate(type: ImportType, signature: string, mapping: MappingState): void {
  loadTemplates()
  templates.set(templateKey(type, signature), mapping)
  persistTemplates()
}

export function clearImportTemplates(): void {
  templates.clear()
  templatesLoaded = true
  try {
    localStorage.removeItem(TEMPLATE_STORAGE_KEY)
  } catch {
    // storage unavailable — nothing to clear
  }
}

export function applyMapping(
  rows: Record<string, unknown>[],
  columns: SourceColumn[],
  schema: ElementDef[],
  mapping: MappingState,
): Record<string, unknown>[] {
  const colByKey = new Map(columns.map((c) => [c.key, c]))
  return rows.map((row) => {
    const out: Record<string, unknown> = {}
    for (const el of schema) {
      const entry = mapping[el.key]
      const col = entry?.columnKey ? colByKey.get(entry.columnKey) : undefined
      if (!col) {
        out[el.key] = null
        continue
      }
      const raw = row[col.key]
      const { value, warning } = normalizeValue(el.type, raw, el.allowed)
      if (warning) out[`${el.key}__warn`] = warning
      out[el.key] = value ?? null
    }
    return out
  })
}
