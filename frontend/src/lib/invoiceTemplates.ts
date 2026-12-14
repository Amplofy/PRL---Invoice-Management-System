import type { ServiceMatrixRow } from './invoice'
import type { InvoiceLabelAliases } from './invoiceText.ts'
import { cleanText, containsPhrase, normalizeKey } from './invoiceText.ts'

export const INVOICE_TEMPLATE_SETTING_KEY = 'invoice_extraction_templates'

export type InvoiceServiceColumnKey =
  | 'description'
  | 'item_no'
  | 'amount'
  | 'service_from'
  | 'service_to'
  | 'service_period'
  | 'tanker_name'
  | 'trips'
  | 'location'
  | 'product'
  | 't1'
  | 't2'
  | 't3'
  | 'cost_element'

export type InvoiceColumnAliases = Partial<Record<InvoiceServiceColumnKey, string[]>>

export interface InvoiceTemplateDefaults {
  t1: string
  t2: string
  t3: string
  product_id: string
  product: string
  location: string
  cost_element: string
  tanker_name: string
  trips: string
}

export interface InvoiceTemplateServiceRule extends InvoiceTemplateDefaults {
  id: string
  match: string
}

export interface InvoiceTemplate {
  id: string
  name: string
  description: string
  vendorId: string
  vendorName: string
  enabled: boolean
  priority: number
  matchPhrases: string[]
  fileNamePatterns: string[]
  fieldAliases: InvoiceLabelAliases
  columnAliases: InvoiceColumnAliases
  defaults: InvoiceTemplateDefaults
  serviceRules: InvoiceTemplateServiceRule[]
}

export interface InvoiceTemplateLibrary {
  templates: InvoiceTemplate[]
}

export interface InvoiceTemplateMatch {
  template: InvoiceTemplate
  score: number
  reason: string
}

export function emptyInvoiceDefaults(): InvoiceTemplateDefaults {
  return {
    t1: '',
    t2: '',
    t3: '',
    product_id: '',
    product: '',
    location: '',
    cost_element: '',
    tanker_name: '',
    trips: '',
  }
}

export function newInvoiceTemplateId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `variant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function emptyInvoiceTemplate(name = 'New invoice variant', vendorId = '', vendorName = ''): InvoiceTemplate {
  return {
    id: newInvoiceTemplateId(),
    name,
    description: '',
    vendorId,
    vendorName,
    enabled: true,
    priority: 0,
    matchPhrases: [],
    fileNamePatterns: [],
    fieldAliases: {},
    columnAliases: {},
    defaults: emptyInvoiceDefaults(),
    serviceRules: [],
  }
}

export function emptyServiceRule(): InvoiceTemplateServiceRule {
  return { id: newInvoiceTemplateId(), match: '', ...emptyInvoiceDefaults() }
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.map((entry) => cleanText(entry)).filter(Boolean))]
  }
  if (typeof value === 'string') {
    return [...new Set(value.split(/[\n,]+/).map((entry) => cleanText(entry)).filter(Boolean))]
  }
  return []
}

function aliasMap(value: unknown, keys: readonly string[]): Record<string, string[]> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, string[]> = {}
  for (const key of keys) {
    const list = stringList((value as Record<string, unknown>)[key])
    if (list.length) out[key] = list
  }
  return out
}

function templateDefaults(value: unknown): InvoiceTemplateDefaults {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    t1: cleanText(source.t1),
    t2: cleanText(source.t2),
    t3: cleanText(source.t3),
    product_id: cleanText(source.product_id),
    product: cleanText(source.product),
    location: cleanText(source.location),
    cost_element: cleanText(source.cost_element),
    tanker_name: cleanText(source.tanker_name),
    trips: cleanText(source.trips),
  }
}

const FIELD_KEYS = [
  'invoice_no',
  'invoice_date',
  'contract_no',
  'vendor_name',
  'amount',
  'subtotal',
  'tax',
  'service_from',
  'service_to',
  'service_period',
  'tanker_name',
  'trips',
  'item_no',
  'location',
  'description',
  'remarks',
] as const

const COLUMN_KEYS: InvoiceServiceColumnKey[] = [
  'description',
  'item_no',
  'amount',
  'service_from',
  'service_to',
  'service_period',
  'tanker_name',
  'trips',
  'location',
  'product',
  't1',
  't2',
  't3',
  'cost_element',
]

function normalizeTemplate(value: unknown, index: number): InvoiceTemplate | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  const name = cleanText(source.name) || `Invoice variant ${index + 1}`
  const rules = Array.isArray(source.serviceRules) ? source.serviceRules : []
  return {
    id: cleanText(source.id) || newInvoiceTemplateId(),
    name,
    description: cleanText(source.description),
    vendorId: cleanText(source.vendorId),
    vendorName: cleanText(source.vendorName),
    enabled: source.enabled !== false,
    priority: Number.isFinite(Number(source.priority)) ? Number(source.priority) : 0,
    matchPhrases: stringList(source.matchPhrases),
    fileNamePatterns: stringList(source.fileNamePatterns),
    fieldAliases: aliasMap(source.fieldAliases, FIELD_KEYS),
    columnAliases: aliasMap(source.columnAliases, COLUMN_KEYS),
    defaults: templateDefaults(source.defaults),
    serviceRules: rules
      .map((rule, ruleIndex) => {
        if (!rule || typeof rule !== 'object') return null
        const row = rule as Record<string, unknown>
        return {
          id: cleanText(row.id) || `rule-${index}-${ruleIndex}-${Math.random().toString(36).slice(2, 7)}`,
          match: cleanText(row.match),
          ...templateDefaults(row),
        }
      })
      .filter((rule): rule is InvoiceTemplateServiceRule => Boolean(rule?.match)),
  }
}

export function parseInvoiceTemplateLibrary(value: unknown): InvoiceTemplateLibrary {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return { templates: [] }
  try {
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { templates?: unknown }).templates)
        ? (parsed as { templates: unknown[] }).templates
        : []
    const templates = list
      .map((entry, index) => normalizeTemplate(entry, index))
      .filter((entry): entry is InvoiceTemplate => Boolean(entry))
    return { templates }
  } catch {
    return { templates: [] }
  }
}

export function invoiceTemplateSettings(library: InvoiceTemplateLibrary): Array<{ key: string; value: string }> {
  return [{ key: INVOICE_TEMPLATE_SETTING_KEY, value: JSON.stringify({ templates: library.templates }) }]
}

function wildcardMatch(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i').test(value)
}

export function selectInvoiceTemplate(
  templates: InvoiceTemplate[],
  text: string,
  vendorId?: string | null,
  fileNames: string[] = [],
): InvoiceTemplateMatch | null {
  const enabled = templates.filter((template) => template.enabled)
  if (enabled.length === 0) return null
  const haystack = `${text}\n${fileNames.join('\n')}`
  const scored = enabled
    .map((template) => {
      let score = Math.max(0, Number(template.priority) || 0) * 0.01
      const reasons: string[] = []
      if (vendorId && template.vendorId) {
        if (template.vendorId === vendorId) {
          score += 10
          reasons.push('selected vendor')
        } else {
          score -= 4
        }
      } else if (!template.vendorId) {
        score += 0.5
        reasons.push('general variant')
      }
      if (template.vendorName && containsPhrase(haystack, template.vendorName)) {
        score += 6
        reasons.push('vendor name')
      }
      for (const phrase of template.matchPhrases) {
        if (containsPhrase(haystack, phrase)) {
          score += 3
          reasons.push(`phrase "${phrase}"`)
        }
      }
      for (const pattern of template.fileNamePatterns) {
        if (fileNames.some((fileName) => wildcardMatch(pattern, fileName))) {
          score += 2
          reasons.push(`file "${pattern}"`)
        }
      }
      return { template, score, reason: reasons.join(', ') || 'lowest available variant' }
    })
    .sort((left, right) => right.score - left.score)
  const best = scored[0]
  if (!best) return null
  if (best.score <= 0) {
    if (enabled.length > 1) return null
    if (best.template.vendorId && best.template.vendorId !== vendorId) return null
  }
  return best
}

export function templateDefaultsFromMatrix(row: ServiceMatrixRow): InvoiceTemplateDefaults {
  return {
    t1: row.t1,
    t2: row.t2 ?? '',
    t3: row.t3 ?? '',
    product_id: row.product_id ?? '',
    product: row.product_name ?? row.product_code ?? '',
    location: (row.locations ?? [])[0] ?? '',
    cost_element: row.cost_element ?? '',
    tanker_name: '',
    trips: '',
  }
}

export function serviceRuleMatches(rule: InvoiceTemplateServiceRule, searchText: string): boolean {
  return Boolean(rule.match && containsPhrase(searchText, rule.match))
}

export function sameService(a: InvoiceTemplateDefaults, b: InvoiceTemplateDefaults): boolean {
  return normalizeKey(a.t1) === normalizeKey(b.t1) && normalizeKey(a.t2) === normalizeKey(b.t2) && normalizeKey(a.t3) === normalizeKey(b.t3)
}
