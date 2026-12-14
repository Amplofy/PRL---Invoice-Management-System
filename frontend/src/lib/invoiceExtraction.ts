import type { ContractLite, InvoiceServiceDraft, ServiceMatrixRow, UtilizationInvoice } from './invoice'
import type { ExtractedFile } from './universalExtract'
import {
  classifyInvoiceLabel,
  cleanText,
  containsPhrase,
  findAmountInLine,
  findDateTokens,
  isAmbiguousDateValue,
  normalizeKey,
  normalizeText,
  parseAmountValue,
  parseDateValue,
  parsePeriodValue,
  roundMoney,
  scanLabeledLine,
  tokenSimilarity,
  uniqueStrings,
  type InvoiceLabelAliases,
  type InvoiceLabelField,
} from './invoiceText.ts'
import {
  selectInvoiceTemplate,
  serviceRuleMatches,
  type InvoiceServiceColumnKey,
  type InvoiceTemplate,
  type InvoiceTemplateDefaults,
} from './invoiceTemplates.ts'

export type InvoiceFieldKey = Exclude<InvoiceLabelField, 'service_period'> | 'contract_id'
export type AnomalySeverity = 'error' | 'warning' | 'info'

export interface InvoiceExtractionFields {
  invoice_no: string | null
  invoice_date: string | null
  contract_id: string | null
  contract_no: string | null
  vendor_name: string | null
  amount: number | null
  subtotal: number | null
  tax: number | null
  service_from: string | null
  service_to: string | null
  tanker_name: string | null
  trips: number | null
  item_no: string | null
  location: string | null
  description: string | null
  remarks: string | null
}

export interface ExtractionEvidence {
  value: string | number
  confidence: number
  source: string
  raw: string
}

export interface ExtractionAnomaly {
  id: string
  severity: AnomalySeverity
  field?: string
  title: string
  detail: string
  source?: string
}

export interface ExtractedDocumentSummary {
  fileName: string
  format: string
  pages?: number
  textLength: number
  ocrPages: number
  confidence: number | null
  notes: string[]
}

export interface InvoiceExtraction {
  fields: InvoiceExtractionFields
  template: { id: string; name: string; vendorName: string } | null
  services: InvoiceServiceDraft[]
  evidence: Partial<Record<InvoiceFieldKey, ExtractionEvidence>>
  anomalies: ExtractionAnomaly[]
  documents: ExtractedDocumentSummary[]
  confidence: number
  text: string
}

export interface InvoiceExtractionOptions {
  contracts: ContractLite[]
  matrix: ServiceMatrixRow[]
  existingInvoices?: UtilizationInvoice[]
  excludeInvoiceId?: string
  maxInvoiceAmount?: number
  futureDateAllowed?: boolean
  today?: string
  templates?: InvoiceTemplate[]
  vendorId?: string | null
  templateId?: string | null
}

interface Candidate {
  field: InvoiceFieldKey
  value: string | number
  confidence: number
  source: string
  raw: string
  count: number
}

interface Chosen {
  value: string | number
  evidence: ExtractionEvidence
  alternatives: Candidate[]
}

interface ServiceSeed {
  description: string
  amount: number | null
  service_from: string | null
  service_to: string | null
  tanker_name: string
  trips: string
  location: string
  item_no: string
  product_id: string
  product: string
  t1: string
  t2: string
  t3: string
  cost_element: string
  source: string
  confidence: number
}

interface ResolvedService {
  draft: InvoiceServiceDraft
  matched: boolean
  warnings: string[]
}

interface ContractMatch {
  contract: ContractLite | null
  confidence: number
  reason: string
  conflicts: ContractLite[]
}

export const INVOICE_FIELD_LABELS: Record<InvoiceFieldKey, string> = {
  invoice_no: 'Invoice no',
  invoice_date: 'Invoice date',
  contract_id: 'Contract matched',
  contract_no: 'Contract no',
  vendor_name: 'Vendor',
  amount: 'Invoice amount',
  subtotal: 'Subtotal',
  tax: 'Tax',
  service_from: 'Service from',
  service_to: 'Service to',
  tanker_name: 'Tanker',
  trips: 'Trips',
  item_no: 'Item no',
  location: 'Location',
  description: 'Description',
  remarks: 'Remarks',
}

function blankService(): InvoiceServiceDraft {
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

function rowText(row: Record<string, unknown>): string {
  if ('Field' in row && 'Value' in row) return `${cleanText(row.Field)}: ${cleanText(row.Value)}`
  const parts: string[] = []
  for (const [key, value] of Object.entries(row)) {
    const text = cleanText(value)
    if (!text) continue
    if (/^(?:paragraph|line|text|content)$/i.test(key)) parts.push(text)
    else if (/^(?:page|words|confidence|kind|field|value|source)$/i.test(key)) continue
    else parts.push(`${key}: ${text}`)
  }
  return parts.join(' | ')
}

function fileText(file: ExtractedFile): string {
  const lines: string[] = []
  const add = (value: string) => {
    for (const line of value.split(/\r?\n/)) {
      const text = cleanText(line)
      if (text) lines.push(text)
    }
  }
  if (file.document?.text) add(file.document.text)
  for (const group of file.groups) {
    if (group.textPreview && group.rows.length === 0) add(group.textPreview)
    for (const row of group.rows) add(rowText(row))
  }
  return uniqueStrings(lines).join('\n')
}

function documentConfidence(file: ExtractedFile): number | null {
  if (typeof file.document?.ocrConfidence === 'number') {
    return Math.max(0, Math.min(1, file.document.ocrConfidence))
  }
  const scores = file.groups
    .map((group) => group.confidence)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (scores.length === 0) return null
  return Math.max(0, Math.min(1, scores.reduce((sum, value) => sum + value, 0) / scores.length))
}

function documentSummary(file: ExtractedFile, text: string): ExtractedDocumentSummary {
  return {
    fileName: file.fileName,
    format: file.format,
    pages: file.document?.pageCount,
    textLength: file.textLength ?? text.length,
    ocrPages: file.document?.pagesOcred.length ?? 0,
    confidence: documentConfidence(file),
    notes: uniqueStrings([
      ...(file.notes ?? []),
      ...file.groups.flatMap((group) => group.warnings ?? []),
    ]),
  }
}

function candidateKey(field: InvoiceFieldKey, value: string | number): string {
  if (typeof value === 'number') return value.toFixed(2)
  if (field === 'invoice_date' || field === 'service_from' || field === 'service_to') return value
  return normalizeKey(value)
}

function addCandidate(
  candidates: Map<string, Candidate>,
  field: InvoiceFieldKey,
  value: string | number,
  confidence: number,
  source: string,
  raw: string,
) {
  if (typeof value === 'string' && !value.trim()) return
  const key = `${field}|${candidateKey(field, value)}`
  const existing = candidates.get(key)
  if (existing) {
    existing.count += 1
    existing.confidence = Math.max(existing.confidence, confidence)
    return
  }
  candidates.set(key, {
    field,
    value,
    confidence: Math.max(0, Math.min(1, confidence)),
    source,
    raw: cleanText(raw).slice(0, 240),
    count: 1,
  })
}

function addLabeledValue(
  candidates: Map<string, Candidate>,
  field: InvoiceLabelField,
  rawValue: unknown,
  confidence: number,
  source: string,
  rawLine: string,
) {
  if (field === 'service_period') {
    const period = parsePeriodValue(rawValue)
    if (period?.from) addCandidate(candidates, 'service_from', period.from, confidence, source, rawLine)
    if (period?.to) addCandidate(candidates, 'service_to', period.to, confidence, source, rawLine)
    return
  }

  const raw = cleanText(rawValue)
  if (!raw) return
  switch (field) {
    case 'amount':
    case 'subtotal':
    case 'tax': {
      const amount = parseAmountValue(raw)
      if (amount != null) addCandidate(candidates, field, amount, confidence, source, rawLine)
      return
    }
    case 'invoice_date':
    case 'service_from':
    case 'service_to': {
      const date = parseDateValue(raw)
      if (date) addCandidate(candidates, field, date.iso, confidence, source, rawLine)
      return
    }
    case 'trips': {
      const trips = Number.parseInt(raw.replace(/[^\d-]/g, ''), 10)
      if (Number.isInteger(trips) && trips >= 0) addCandidate(candidates, field, trips, confidence, source, rawLine)
      return
    }
    case 'invoice_no': {
      const value = raw.replace(/^[#:\s]+/, '').replace(/[.,;:\s]+$/, '')
      if (value) addCandidate(candidates, field, value, confidence, source, rawLine)
      return
    }
    case 'contract_no': {
      const value = raw
        .replace(/^[\s:|=,;–—/-]+/, '')
        .replace(/^(?:contract|agreement|purchase\s*order|work\s*order|po)\s*(?:no|number|#)?\s*[:#-]\s*/i, '')
        .replace(/^[\s:|=,;–—/-]+/, '')
        .trim()
      if (value) addCandidate(candidates, field, value, confidence, source, rawLine)
      return
    }
    default: {
      const value = raw.replace(/^[\s:|=,;–—/-]+/, '').replace(/[\s:|=,;–—/-]+$/, '')
      if (value) addCandidate(candidates, field, value, confidence, source, rawLine)
    }
  }
}

function labeledLineCandidates(
  candidates: Map<string, Candidate>,
  line: string,
  confidence: number,
  source: string,
  aliases?: InvoiceLabelAliases,
) {
  for (const labeled of scanLabeledLine(line, aliases)) {
    addLabeledValue(candidates, labeled.field, labeled.value, confidence, source, labeled.raw)
  }
}

function knownContractCandidates(
  candidates: Map<string, Candidate>,
  text: string,
  contracts: ContractLite[],
) {
  for (const contract of contracts) {
    if (contract.contract_no && containsPhrase(text, contract.contract_no)) {
      addCandidate(candidates, 'contract_no', contract.contract_no, 0.97, 'Known contract match', contract.contract_no)
    }
    if (contract.vendor && containsPhrase(text, contract.vendor)) {
      addCandidate(candidates, 'vendor_name', contract.vendor, 0.94, 'Known vendor match', contract.vendor)
    }
  }
}

function knownLocationCandidates(
  candidates: Map<string, Candidate>,
  text: string,
  matrix: ServiceMatrixRow[],
) {
  const locations = uniqueStrings(matrix.flatMap((row) => row.locations ?? []))
  for (const location of locations) {
    if (location.length >= 3 && containsPhrase(text, location)) {
      addCandidate(candidates, 'location', location, 0.78, 'Known catalog location', location)
    }
  }
}

function fallbackCandidates(
  candidates: Map<string, Candidate>,
  text: string,
  options: InvoiceExtractionOptions,
) {
  for (const match of text.matchAll(/\b(?:INV|INVOICE|BILL|DOC|VOUCHER)[\s./#-]*(?:NO\.?|NUMBER|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9./-]*\d[A-Z0-9./-]*)\b/gi)) {
    addCandidate(candidates, 'invoice_no', match[1]!, 0.74, 'Invoice-number pattern', match[0])
  }
  for (const match of text.matchAll(/\b([A-Z]{2,6}[-/]\d{3,}(?:[-/]\d+)*)\b/g)) {
    addCandidate(candidates, 'invoice_no', match[1]!, 0.62, 'Reference-number pattern', match[0])
  }
  for (const date of findDateTokens(text)) {
    addCandidate(candidates, 'invoice_date', date.iso, 0.54, 'Fallback date scan', date.raw)
  }
  for (const line of text.split('\n')) {
    const hasTotal = /\b(?:grand\s*total|total\s*amount|amount\s*due|invoice\s*total|net\s*payable|total\s*payable|total)\b/i.test(line)
    if (!hasTotal) continue
    const amount = findAmountInLine(line)
    if (amount) addCandidate(candidates, 'amount', amount.value, 0.86, 'Total line scan', line)
  }
  const tanker = text.match(/\b(?:tanker|vessel|ship|m\/t|m\.t\.?)\s*[:-]?\s*([A-Z0-9][A-Z0-9 .'-]{1,40})/i)
  if (tanker?.[1]) addCandidate(candidates, 'tanker_name', tanker[1], 0.76, 'Tanker pattern', tanker[0])
  const trips = text.match(/\b(\d{1,3})\s*(?:trips?|voyages?)\b/i)
  if (trips?.[1]) addCandidate(candidates, 'trips', Number(trips[1]), 0.84, 'Trips pattern', trips[0])
  const item = text.match(/\bitem\s*(?:no|number|#)?\s*[:-]?\s*([A-Z0-9][A-Z0-9./-]{1,24})\b/i)
  if (item?.[1]) addCandidate(candidates, 'item_no', item[1], 0.7, 'Item pattern', item[0])
  knownContractCandidates(candidates, text, options.contracts)
  knownLocationCandidates(candidates, text, options.matrix)
}

function collectCandidates(
  documents: Array<{ file: ExtractedFile; text: string }>,
  options: InvoiceExtractionOptions,
  template: InvoiceTemplate | null,
) {
  const candidates = new Map<string, Candidate>()
  const aliases = template?.fieldAliases

  for (const { file, text } of documents) {
    const confidence = documentConfidence(file) ?? 0.82
    const factor = 0.7 + 0.3 * confidence
    const add = (field: InvoiceLabelField, value: unknown, base: number, source: string, raw: string) =>
      addLabeledValue(candidates, field, value, base * factor, source, raw)

    for (const field of file.document?.fields ?? []) {
      const key = classifyInvoiceLabel(field.label, aliases)
      if (key) add(key, field.value, field.confidence || 0.9, `${file.fileName} · key values`, `${field.label}: ${field.value}`)
    }

    for (const group of file.groups) {
      const groupConfidence = (group.confidence ?? confidence) * factor
      const source = `${file.fileName} · ${group.name}`
      const columns = group.columns.map((column) => classifyInvoiceLabel(column, aliases))
      const hasServiceTable = columns.some((field) => field === 'description' || field === 'item_no')

      for (const row of group.rows) {
        if ('Field' in row && 'Value' in row) {
          const key = classifyInvoiceLabel(row.Field, aliases)
          if (key) add(key, row.Value, Number(row.Confidence) || groupConfidence, source, rowText(row))
          continue
        }

        for (let index = 0; index < group.columns.length; index += 1) {
          const field = columns[index]
          if (!field || field === 'description') continue
          const value = row[group.columns[index]!]
          if (cleanText(value) === '') continue
          const column = group.columns[index] ?? ''
          if (field === 'amount' && hasServiceTable && !/\btotal\b/i.test(column)) continue
          add(field, value, group.rows.length === 1 ? 0.93 : 0.87, source, `${column}: ${cleanText(value)}`)
        }

        if (group.rows.length === 1 && !hasServiceTable) labeledLineCandidates(candidates, rowText(row), groupConfidence, source, aliases)
      }

      if (!hasServiceTable && group.rows.length > 1) {
        for (const row of group.rows) labeledLineCandidates(candidates, rowText(row), groupConfidence, source, aliases)
      }
    }

    for (const line of text.split('\n')) {
      if (line.includes(' | ')) continue
      labeledLineCandidates(candidates, line, confidence, file.fileName, aliases)
    }
  }

  const allText = documents.map(({ text }) => text).join('\n')
  fallbackCandidates(candidates, allText, options)
  return candidates
}

function choose(candidates: Map<string, Candidate>, field: InvoiceFieldKey): Chosen | null {
  const list = [...candidates.values()]
    .filter((candidate) => candidate.field === field)
    .sort((left, right) => right.confidence - left.confidence || right.count - left.count)
  const best = list[0]
  if (!best) return null
  return {
    value: best.value,
    evidence: {
      value: best.value,
      confidence: best.confidence,
      source: best.source,
      raw: best.raw,
    },
    alternatives: list.slice(1),
  }
}

function asText(value: string | number | undefined | null): string | null {
  if (value === undefined || value === null) return null
  const text = cleanText(value)
  return text || null
}

function asNumber(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function findPeriodInText(text: string): { from: string; to: string } | null {
  const lines = text.split('\n')
  for (const line of lines) {
    if (!/\b(?:service|billing|invoice)\s*period\b|\bmonth\s*of\s*service\b|\bfrom\b.*\bto\b/i.test(line)) continue
    const period = parsePeriodValue(line)
    if (period?.from && period.to) return { from: period.from, to: period.to }
  }
  return null
}

function isTotalLine(value: string): boolean {
  return /^(?:sub\s*total|total|grand\s*total|tax|sales\s*tax|gst|vat|discount|less|balance|amount\s*in\s*words|net\s*payable|net\s*amount)\b/i.test(
    cleanText(value),
  )
}

function isNonServiceLine(value: string): boolean {
  return /\b(?:invoice\s*(?:no|number|date)|contract\s*(?:no|number)?|vendor|supplier|ntn|strn|bank|account|iban|swift|terms|tax|gst|vat|sub\s*total|total|grand\s*total|amount\s*due|net\s*payable)\b/i.test(
    cleanText(value),
  )
}

function serviceSeedKey(seed: ServiceSeed): string {
  return [
    normalizeKey(seed.description),
    seed.amount?.toFixed(2) ?? '',
    seed.service_from ?? '',
    seed.service_to ?? '',
    normalizeKey(seed.t1),
    normalizeKey(seed.t2),
    normalizeKey(seed.t3),
    normalizeKey(seed.product),
  ].join('|')
}

function pushSeed(seeds: Map<string, ServiceSeed>, seed: ServiceSeed) {
  const key = serviceSeedKey(seed)
  const existing = seeds.get(key)
  if (existing) {
    existing.confidence = Math.max(existing.confidence, seed.confidence)
    return
  }
  seeds.set(key, seed)
}

function serviceDescription(value: string, aliases?: InvoiceLabelAliases): string | null {
  const text = cleanText(value)
  if (!text) return null
  const head = text.split(/[:#]/)[0]?.trim() ?? ''
  const leading = head && head.split(/\s+/).length <= 3 ? classifyInvoiceLabel(head, aliases) : null
  if (leading && leading !== 'description') return null
  const stripped = text.replace(/^(?:description|particulars|item|service)\s*[:#-]\s*/i, '').trim()
  return stripped || null
}

const FIELD_TO_SERVICE_COLUMN: Partial<Record<InvoiceLabelField, InvoiceServiceColumnKey>> = {
  description: 'description',
  item_no: 'item_no',
  amount: 'amount',
  service_from: 'service_from',
  service_to: 'service_to',
  service_period: 'service_period',
  tanker_name: 'tanker_name',
  trips: 'trips',
  location: 'location',
}

function classifyServiceColumn(column: string, template: InvoiceTemplate | null): InvoiceServiceColumnKey | null {
  const normalized = normalizeText(column)
  if (!normalized) return null
  const custom = Object.entries(template?.columnAliases ?? {})
    .flatMap(([key, values]) => (values ?? []).map((value) => ({ key: key as InvoiceServiceColumnKey, alias: normalizeText(value) })))
    .filter((entry) => entry.alias)
    .sort((left, right) => right.alias.length - left.alias.length)
  for (const entry of custom) {
    if (normalized === entry.alias || normalized.startsWith(`${entry.alias} `)) return entry.key
  }
  const label = classifyInvoiceLabel(column, template?.fieldAliases)
  return label ? FIELD_TO_SERVICE_COLUMN[label] ?? null : null
}

function collectServiceSeeds(
  documents: Array<{ file: ExtractedFile; text: string }>,
  text: string,
  template: InvoiceTemplate | null,
): ServiceSeed[] {
  const seeds = new Map<string, ServiceSeed>()
  const aliases = template?.fieldAliases

  for (const { file } of documents) {
    for (const group of file.groups) {
      const columns = group.columns.map((column) => classifyServiceColumn(column, template))
      const descIndex = columns.findIndex((field) => field === 'description')
      const itemIndex = columns.findIndex((field) => field === 'item_no')
      const amountIndex = columns.findIndex((field) => field === 'amount')
      const fromIndex = columns.findIndex((field) => field === 'service_from')
      const toIndex = columns.findIndex((field) => field === 'service_to')
      const periodIndex = columns.findIndex((field) => field === 'service_period')
      const tankerIndex = columns.findIndex((field) => field === 'tanker_name')
      const tripsIndex = columns.findIndex((field) => field === 'trips')
      const locationIndex = columns.findIndex((field) => field === 'location')
      const productIndex = columns.findIndex((field) => field === 'product')
      const t1Index = columns.findIndex((field) => field === 't1')
      const t2Index = columns.findIndex((field) => field === 't2')
      const t3Index = columns.findIndex((field) => field === 't3')
      const costIndex = columns.findIndex((field) => field === 'cost_element')
      if (descIndex < 0 && itemIndex < 0 && amountIndex < 0) continue

      for (const row of group.rows) {
        const description = cleanText(row[group.columns[descIndex >= 0 ? descIndex : itemIndex] ?? ''] ?? '')
        const amount = amountIndex >= 0 ? parseAmountValue(row[group.columns[amountIndex]!]) : null
        if (!description && amount == null) continue
        if (description && isTotalLine(description)) continue
        if (!description && group.rows.length > 1) continue
        const fromRaw = fromIndex >= 0 ? row[group.columns[fromIndex]!] : ''
        const toRaw = toIndex >= 0 ? row[group.columns[toIndex]!] : ''
        const period = parsePeriodValue(`${cleanText(fromRaw)} ${cleanText(toRaw)}`) ??
          (periodIndex >= 0 ? parsePeriodValue(row[group.columns[periodIndex]!]) : null)
        pushSeed(seeds, {
          description,
          amount,
          service_from: fromIndex >= 0 ? parseDateValue(fromRaw)?.iso ?? null : period?.from ?? null,
          service_to: toIndex >= 0 ? parseDateValue(toRaw)?.iso ?? null : period?.to ?? null,
          tanker_name: tankerIndex >= 0 ? cleanText(row[group.columns[tankerIndex]!]) : '',
          trips: tripsIndex >= 0 ? cleanText(row[group.columns[tripsIndex]!]) : '',
          location: locationIndex >= 0 ? cleanText(row[group.columns[locationIndex]!]) : '',
          item_no: itemIndex >= 0 ? cleanText(row[group.columns[itemIndex]!]) : '',
          product_id: productIndex >= 0 ? cleanText(row[group.columns[productIndex]!]) : '',
          product: productIndex >= 0 ? cleanText(row[group.columns[productIndex]!]) : '',
          t1: t1Index >= 0 ? cleanText(row[group.columns[t1Index]!]) : '',
          t2: t2Index >= 0 ? cleanText(row[group.columns[t2Index]!]) : '',
          t3: t3Index >= 0 ? cleanText(row[group.columns[t3Index]!]) : '',
          cost_element: costIndex >= 0 ? cleanText(row[group.columns[costIndex]!]) : '',
          source: `${file.fileName} · ${group.name}`,
          confidence: group.confidence ?? 0.8,
        })
      }
    }
  }

  for (const line of text.split('\n')) {
    if (line.includes(' | ')) {
      const cells = line.split('|').map((cell) => cleanText(cell)).filter(Boolean)
      if (cells.length < 2) continue
      const description = serviceDescription(cells[0]!, aliases)
      const amountCell = cells[cells.length - 1]!
      const bareAmount = amountCell.replace(/\b(?:rs\.?|pkr|₨)\b/gi, '').trim()
      if (/:/.test(amountCell) || /^\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(amountCell) || /[A-Za-z]/.test(bareAmount)) continue
      const amount = parseAmountValue(amountCell)
      if (!description || amount == null || isTotalLine(description) || isNonServiceLine(description)) continue
      const period = parsePeriodValue(line)
      pushSeed(seeds, {
        description,
        amount,
        service_from: period?.from ?? null,
        service_to: period?.to ?? null,
        tanker_name: '',
        trips: '',
        location: '',
        item_no: '',
        product_id: '',
        product: '',
        t1: '',
        t2: '',
        t3: '',
        cost_element: '',
        source: 'Pipe-delimited line scan',
        confidence: 0.72,
      })
      continue
    }
    if (isTotalLine(line) || isNonServiceLine(line)) continue
    const amount = findAmountInLine(line)
    if (!amount) continue
    const description = serviceDescription(
      line
        .slice(0, amount.index)
        .replace(/[|;].*$/, '')
        .replace(/^\d+[.)]\s*/, '')
        .replace(/[-–—:]\s*$/, '')
        .trim(),
      aliases,
    )
    if (!description || description.split(/\s+/).filter(Boolean).length < 2) continue
    const period = parsePeriodValue(line)
    const tanker = line.match(/\b(?:tanker|vessel|ship|m\/t|m\.t\.?)\s*[:-]?\s*([A-Z0-9][A-Z0-9 .'-]{1,40})/i)
    const trips = line.match(/\b(\d{1,3})\s*(?:trips?|voyages?)\b/i)
    pushSeed(seeds, {
      description,
      amount: amount.value,
      service_from: period?.from ?? null,
      service_to: period?.to ?? null,
      tanker_name: cleanText(tanker?.[1]),
      trips: trips?.[1] ?? '',
      location: '',
      item_no: '',
      product_id: '',
      product: '',
      t1: '',
      t2: '',
      t3: '',
      cost_element: '',
      source: 'Service-line text scan',
      confidence: 0.68,
    })
  }

  return [...seeds.values()].sort((left, right) => right.confidence - left.confidence)
}

function matrixForContract(matrix: ServiceMatrixRow[], contract: ContractLite | null): ServiceMatrixRow[] {
  if (!contract) return matrix
  const linked = contract.services ?? []
  if (linked.length > 0) {
    return matrix.filter((row) =>
      linked.some(
        (service) =>
          service.t1 === row.t1 &&
          (service.t2 ?? '') === (row.t2 ?? '') &&
          (service.t3 ?? '') === (row.t3 ?? '') &&
          (service.product_id ? service.product_id === row.product_id : true),
      ),
    )
  }
  if (contract.service) {
    const names = contract.service
      .split(/[,;/]+/)
      .map((value) => value.trim())
      .filter(Boolean)
    return matrix.filter((row) => names.includes(row.t2 ?? ''))
  }
  return []
}

function productChoices(matrix: ServiceMatrixRow[], t1: string, t2: string, t3: string) {
  const seen = new Set<string>()
  const out: Array<{ value: string; label: string; code: string | null }> = []
  for (const row of matrix) {
    if (row.t1 !== t1 || (row.t2 ?? '') !== t2 || (row.t3 ?? '') !== t3 || !row.product_id) continue
    if (seen.has(row.product_id)) continue
    seen.add(row.product_id)
    out.push({ value: row.product_id, label: row.product_name ?? row.product_code ?? 'Product', code: row.product_code ?? null })
  }
  return out.sort((left, right) => left.label.localeCompare(right.label))
}

function locationsFor(row: ServiceMatrixRow | undefined): string[] {
  return uniqueStrings((row?.locations ?? []).map((value) => cleanText(value)).filter(Boolean))
}

function resolveService(
  seed: ServiceSeed,
  fields: InvoiceExtractionFields,
  contract: ContractLite | null,
  matrix: ServiceMatrixRow[],
  template: InvoiceTemplate | null,
): ResolvedService {
  const draft = blankService()
  draft.amount = seed.amount != null ? String(seed.amount) : ''
  draft.service_from = seed.service_from ?? fields.service_from ?? ''
  draft.service_to = seed.service_to ?? fields.service_to ?? ''
  draft.tanker_name = seed.tanker_name
  draft.trips = seed.trips
  draft.location = seed.location
  const warnings: string[] = []
  const scoped = matrixForContract(matrix, contract)
  const searchText = [seed.description, seed.item_no, seed.location, seed.tanker_name].filter(Boolean).join(' ')
  const rule = template?.serviceRules.find((candidate) => serviceRuleMatches(candidate, searchText))
  const target: InvoiceTemplateDefaults = {
    t1: rule?.t1 || seed.t1 || template?.defaults.t1 || '',
    t2: rule?.t2 || seed.t2 || template?.defaults.t2 || '',
    t3: rule?.t3 || seed.t3 || template?.defaults.t3 || '',
    product_id: rule?.product_id || seed.product_id || template?.defaults.product_id || '',
    product: rule?.product || seed.product || template?.defaults.product || '',
    location: rule?.location || seed.location || template?.defaults.location || '',
    cost_element: rule?.cost_element || seed.cost_element || template?.defaults.cost_element || '',
    tanker_name: rule?.tanker_name || seed.tanker_name || template?.defaults.tanker_name || '',
    trips: rule?.trips || seed.trips || template?.defaults.trips || '',
  }
  const explicitRow = target.t1
    ? scoped.find((row) =>
        normalizeKey(row.t1) === normalizeKey(target.t1) &&
        normalizeKey(row.t2 ?? '') === normalizeKey(target.t2) &&
        normalizeKey(row.t3 ?? '') === normalizeKey(target.t3) &&
        (!target.product_id || !row.product_id || row.product_id === target.product_id),
      )
    : undefined

  if (scoped.length === 0) {
    if (target.t1) {
      draft.t1 = target.t1
      draft.t2 = target.t2
      draft.t3 = target.t3
      draft.product_id = target.product_id
      draft.product = target.product
      draft.location = target.location
      draft.cost_element = target.cost_element
      draft.tanker_name = target.tanker_name
      draft.trips = target.trips
      warnings.push('Service was filled from the vendor invoice variant because no linked service matrix was available.')
      return { draft, matched: true, warnings }
    }
    warnings.push(
      contract
        ? `Contract ${contract.contract_no} has no linked service matrix rows; choose the service manually.`
        : 'No contract was identified, so the service could not be matched to the catalog.',
    )
    return { draft, matched: false, warnings }
  }
  const scored = scoped
    .map((row) => {
      const rowText = [row.t1, row.t2, row.t3, row.product_name, row.product_code].filter(Boolean).join(' ')
      let score = tokenSimilarity(searchText, rowText)
      if (row.product_name && containsPhrase(searchText, row.product_name)) score += 0.35
      if (row.product_code && containsPhrase(searchText, row.product_code)) score += 0.25
      for (const location of locationsFor(row)) if (containsPhrase(searchText, location)) score += 0.15
      if (row.t1 && containsPhrase(searchText, row.t1)) score += 0.08
      if (row.t2 && containsPhrase(searchText, row.t2)) score += 0.1
      if (row.t3 && containsPhrase(searchText, row.t3)) score += 0.12
      return { row, score }
    })
    .sort((left, right) => right.score - left.score)

  let best = explicitRow ? { row: explicitRow, score: 1 } : scored[0]
  if (!best || best.score < 0.3) {
    if (scoped.length === 1) {
      best = scored[0]
      warnings.push(`Only one service is available on this contract; ${scoped[0]!.t1} / ${scoped[0]!.t2 ?? ''} / ${scoped[0]!.t3 ?? ''} was selected.`)
    } else if ((contract?.services ?? []).length === 1) {
      const linked = contract!.services![0]!
      const row = scoped.find((candidate) => candidate.t1 === linked.t1 && (candidate.t2 ?? '') === (linked.t2 ?? '') && (candidate.t3 ?? '') === (linked.t3 ?? ''))
      if (row) {
        best = { row, score: 0.3 }
        warnings.push('The contract has a single linked service, so it was selected for review.')
      }
    }
  }

  if (!best || best.score < 0.3) {
    if (target.t1) {
      draft.t1 = target.t1
      draft.t2 = target.t2
      draft.t3 = target.t3
      draft.product_id = target.product_id
      draft.product = target.product
      draft.location = target.location
      draft.cost_element = target.cost_element
      draft.tanker_name = target.tanker_name
      draft.trips = target.trips
      warnings.push('Service was filled from the vendor invoice variant defaults; confirm it before saving.')
      return { draft, matched: true, warnings }
    }
    warnings.push(`Service "${seed.description || 'line item'}" could not be matched to the contract service matrix.`)
    return { draft, matched: false, warnings }
  }

  const row = best.row
  if (scored[1] && scored[1].score >= best.score - 0.08 && `${scored[1].row.t1}|${scored[1].row.t2}|${scored[1].row.t3}` !== `${row.t1}|${row.t2}|${row.t3}`) {
    warnings.push('More than one catalog service matched this line; confirm the selected Type / Service / Detail.')
  }

  draft.t1 = row.t1
  draft.t2 = row.t2 ?? ''
  draft.t3 = row.t3 ?? ''
  draft.cost_element = template?.defaults.cost_element || row.cost_element || ''

  const products = productChoices(scoped, row.t1, row.t2 ?? '', row.t3 ?? '')
  const product =
    products.find((choice) => containsPhrase(searchText, choice.label) || (choice.code ? containsPhrase(searchText, choice.code) : false)) ??
    (products.length === 1 ? products[0] : undefined)
  if (product) {
    draft.product_id = product.value
    draft.product = product.label
  } else if (target.product_id) {
    draft.product_id = target.product_id
    draft.product = target.product
  } else if (products.length > 1) {
    warnings.push('Product could not be identified from the document; select it before saving.')
  }

  const locations = locationsFor(row)
  const knownLocation =
    locations.find((location) => normalizeKey(location) === normalizeKey(seed.location)) ??
    locations.find((location) => containsPhrase(searchText, location)) ??
    locations.find((location) => normalizeKey(location) === normalizeKey(template?.defaults.location ?? ''))
  if (knownLocation) draft.location = knownLocation
  else if (template?.defaults.location) draft.location = template.defaults.location
  else if (locations.length === 1) draft.location = locations[0]!
  else if (locations.length > 1 && seed.location) warnings.push(`Location "${seed.location}" is not in the catalog for this service.`)
  else if (locations.length > 1) warnings.push('Location could not be identified from the document; select it before saving.')

  if (row.tanker_required) {
    draft.tanker_name = seed.tanker_name || fields.tanker_name || template?.defaults.tanker_name || ''
    if (!draft.tanker_name) warnings.push('This service requires a tanker name, but none was found.')
  } else {
    draft.tanker_name = ''
  }

  if (row.trips) {
    draft.trips = seed.trips || (fields.trips != null ? String(fields.trips) : '') || template?.defaults.trips || ''
  } else {
    draft.trips = ''
  }

  return { draft, matched: true, warnings }
}

function matchContract(
  contracts: ContractLite[],
  text: string,
  contractNo: string | null,
  vendorName: string | null,
  serviceText: string,
  invoiceDate: string | null,
): ContractMatch {
  const scored = contracts.map((contract) => {
    let score = 0
    const reasons: string[] = []
    if (contractNo) {
      const left = normalizeKey(contractNo)
      const right = normalizeKey(contract.contract_no)
      if (left && right) {
        if (left === right) {
          score += 0.9
          reasons.push('contract number')
        } else if (left.includes(right) || right.includes(left)) {
          score += 0.72
          reasons.push('contract number')
        }
      }
    }
    if (containsPhrase(text, contract.contract_no)) {
      score += 0.4
      reasons.push('document text')
    }
    if (vendorName && contract.vendor) {
      const similarity = tokenSimilarity(vendorName, contract.vendor)
      if (similarity >= 0.6) {
        score += 0.45 * similarity
        reasons.push('vendor')
      }
    }
    const serviceLabels = [contract.service ?? '', ...(contract.services ?? []).map((service) => `${service.t1} ${service.t2 ?? ''} ${service.t3 ?? ''}`)].join(' ')
    if (serviceText && serviceLabels.trim()) {
      const similarity = tokenSimilarity(serviceText, serviceLabels)
      if (similarity > 0.2) {
        score += 0.25 * similarity
        reasons.push('service description')
      }
    }
    if (invoiceDate && contract.start_date && contract.end_date && invoiceDate >= contract.start_date && invoiceDate <= contract.end_date) {
      score += 0.08
      reasons.push('date window')
    }
    if (contract.status && /closed|expired/i.test(contract.status)) score -= 0.12
    return { contract, score, reason: reasons.join(', ') }
  }).sort((left, right) => right.score - left.score)

  const best = scored[0]
  if (!best || best.score < 0.55) return { contract: null, confidence: best?.score ?? 0, reason: '', conflicts: [] }
  const conflicts = scored
    .slice(1)
    .filter((candidate) => candidate.score >= best.score - 0.05 && candidate.contract.id !== best.contract.id)
    .map((candidate) => candidate.contract)
  return { contract: best.contract, confidence: Math.min(1, best.score), reason: best.reason, conflicts }
}

function serviceTotal(services: InvoiceServiceDraft[]): number {
  return roundMoney(services.reduce((sum, service) => sum + (Number(service.amount) || 0), 0))
}

function anomalyCollector() {
  const anomalies: ExtractionAnomaly[] = []
  const seen = new Set<string>()
  const add = (severity: AnomalySeverity, title: string, detail: string, field?: string, source?: string) => {
    const key = `${severity}|${title}|${field ?? ''}|${detail}`
    if (seen.has(key)) return
    seen.add(key)
    anomalies.push({ id: `scan-${anomalies.length + 1}`, severity, title, detail, field, source })
  }
  return { anomalies, add }
}

export function buildInvoiceExtraction(files: ExtractedFile[], options: InvoiceExtractionOptions): InvoiceExtraction {
  const documents = files.map((file) => ({ file, text: fileText(file) }))
  const text = documents.map(({ text: body }) => body).join('\n\n')
  const summaries = documents.map(({ file, text: body }) => documentSummary(file, body))
  const requestedTemplate = options.templateId
    ? (options.templates ?? []).find((candidate) => candidate.id === options.templateId && candidate.enabled) ?? null
    : null
  const templateMatch = requestedTemplate
    ? { template: requestedTemplate, score: 1, reason: 'manual selection' }
    : selectInvoiceTemplate(options.templates ?? [], text, options.vendorId, files.map((file) => file.fileName))
  const template = templateMatch?.template ?? null
  const candidates = collectCandidates(documents, options, template)
  const chosen: Partial<Record<InvoiceFieldKey, Chosen>> = {}
  for (const field of Object.keys(INVOICE_FIELD_LABELS) as InvoiceFieldKey[]) {
    const choice = choose(candidates, field)
    if (choice) chosen[field] = choice
  }

  const fields: InvoiceExtractionFields = {
    invoice_no: asText(chosen.invoice_no?.value),
    invoice_date: asText(chosen.invoice_date?.value),
    contract_id: null,
    contract_no: asText(chosen.contract_no?.value),
    vendor_name: asText(chosen.vendor_name?.value),
    amount: asNumber(chosen.amount?.value),
    subtotal: asNumber(chosen.subtotal?.value),
    tax: asNumber(chosen.tax?.value),
    service_from: asText(chosen.service_from?.value),
    service_to: asText(chosen.service_to?.value),
    tanker_name: asText(chosen.tanker_name?.value),
    trips: asNumber(chosen.trips?.value),
    item_no: asText(chosen.item_no?.value),
    location: asText(chosen.location?.value),
    description: asText(chosen.description?.value),
    remarks: asText(chosen.remarks?.value),
  }

  if (!fields.service_from || !fields.service_to) {
    const period = findPeriodInText(text)
    if (period) {
      fields.service_from ||= period.from
      fields.service_to ||= period.to
      if (!chosen.service_from) {
        chosen.service_from = {
          value: period.from,
          evidence: { value: period.from, confidence: 0.7, source: 'Service-period text scan', raw: period.from },
          alternatives: [],
        }
      }
      if (!chosen.service_to) {
        chosen.service_to = {
          value: period.to,
          evidence: { value: period.to, confidence: 0.7, source: 'Service-period text scan', raw: period.to },
          alternatives: [],
        }
      }
    }
  }

  let seeds = collectServiceSeeds(documents, text, template)
  if (seeds.length === 0 && (fields.description || fields.amount != null)) {
    seeds = [
      {
        description: fields.description ?? '',
        amount: fields.amount,
        service_from: fields.service_from,
        service_to: fields.service_to,
        tanker_name: fields.tanker_name ?? '',
        trips: fields.trips != null ? String(fields.trips) : '',
        location: fields.location ?? '',
        item_no: fields.item_no ?? '',
        product_id: '',
        product: '',
        t1: '',
        t2: '',
        t3: '',
        cost_element: '',
        source: 'Document fields',
        confidence: 0.55,
      },
    ]
  }

  const match = matchContract(
    options.contracts,
    text,
    fields.contract_no,
    fields.vendor_name,
    seeds.map((seed) => seed.description).join(' '),
    fields.invoice_date,
  )
  if (match.contract) {
    fields.contract_id = match.contract.id
    fields.contract_no = match.contract.contract_no
    chosen.contract_id = {
      value: match.contract.id,
      evidence: { value: match.contract.contract_no, confidence: match.confidence, source: `Contract match${match.reason ? ` (${match.reason})` : ''}`, raw: match.contract.contract_no },
      alternatives: [],
    }
  }

  const resolved = seeds.map((seed) => resolveService(seed, fields, match.contract, options.matrix, template))
  const services = resolved.map(({ draft }) => draft)
  if (services.length === 0) {
    const draft = blankService()
    draft.amount = fields.amount != null ? String(fields.amount) : ''
    draft.service_from = fields.service_from ?? ''
    draft.service_to = fields.service_to ?? ''
    services.push(draft)
  }

  if (fields.amount == null && services.length === 1 && Number(services[0]!.amount) > 0) {
    fields.amount = roundMoney(Number(services[0]!.amount))
    chosen.amount = {
      value: fields.amount,
      evidence: { value: fields.amount, confidence: 0.72, source: 'Service-line total', raw: services[0]!.amount },
      alternatives: [],
    }
  } else if (fields.amount == null && serviceTotal(services) > 0) {
    fields.amount = serviceTotal(services)
    chosen.amount = {
      value: fields.amount,
      evidence: { value: fields.amount, confidence: 0.66, source: 'Sum of service lines', raw: String(fields.amount) },
      alternatives: [],
    }
  }
  if (fields.amount != null && services.length === 1 && !(Number(services[0]!.amount) > 0)) {
    services[0]!.amount = String(fields.amount)
  }

  fields.description ||= seeds[0]?.description || null
  fields.item_no ||= seeds[0]?.item_no || null
  fields.location ||= services[0]?.location || null
  fields.tanker_name ||= services[0]?.tanker_name || null
  if (fields.trips == null && services[0]?.trips) {
    const trips = Number.parseInt(services[0].trips, 10)
    if (Number.isInteger(trips)) fields.trips = trips
  }
  fields.service_from ||= services[0]?.service_from || null
  fields.service_to ||= services[0]?.service_to || null

  const evidence: Partial<Record<InvoiceFieldKey, ExtractionEvidence>> = {}
  for (const field of Object.keys(chosen) as InvoiceFieldKey[]) {
    const choice = chosen[field]
    if (choice) evidence[field] = choice.evidence
  }

  const { anomalies, add } = anomalyCollector()
  const addConflict = (field: InvoiceFieldKey, label: string, severity: AnomalySeverity) => {
    const choice = chosen[field]
    if (!choice) return
    const alternatives = choice.alternatives.filter((candidate) => candidate.confidence >= 0.7)
    if (alternatives.length === 0) return
    add(
      severity,
      `Conflicting ${label}`,
      `Documents contain ${alternatives.length + 1} different values. Using ${String(choice.value)}; also found ${alternatives.map((candidate) => String(candidate.value)).join(', ')}.`,
      field,
      alternatives.map((candidate) => candidate.source).join('; '),
    )
  }
  addConflict('invoice_no', 'invoice numbers', 'error')
  addConflict('amount', 'invoice totals', 'error')
  addConflict('invoice_date', 'invoice dates', 'warning')
  addConflict('contract_no', 'contract numbers', 'warning')
  addConflict('vendor_name', 'vendor names', 'warning')
  addConflict('service_from', 'service start dates', 'warning')
  addConflict('service_to', 'service end dates', 'warning')

  if (summaries.length > 1) add('info', 'Multiple documents combined', `${summaries.length} documents were read together. The highest-confidence value wins, and conflicts are listed above.`)
  if (template) {
    add('info', 'Invoice variant applied', `${template.name}${template.vendorName ? ` · ${template.vendorName}` : ''}${templateMatch?.reason ? ` (${templateMatch.reason})` : ''}.`, undefined, template.name)
  } else if ((options.templates ?? []).some((candidate) => candidate.enabled)) {
    add('info', 'No vendor variant matched', 'General extraction rules were used. Add or tune a variant in Administration → Invoice variants to map this surveyor’s labels and columns.')
  }
  if (!text.trim()) add('error', 'No readable text', 'The selected documents did not produce readable text. Try a clearer scan or another file.')
  if (summaries.some((document) => document.textLength < 40)) add('warning', 'Very little text was found', 'At least one document contains almost no readable text. Verify the scan quality.')
  for (const document of summaries) {
    if (document.confidence != null && document.confidence < 0.65) {
      add('warning', 'Low OCR confidence', `${document.fileName} was read with ${Math.round(document.confidence * 100)}% confidence. Check names, numbers and decimal points.`, undefined, document.fileName)
    }
    if (document.ocrPages > 0) {
      add('info', 'Scanned pages read with OCR', `${document.fileName}: ${document.ocrPages} page(s) were read with OCR.`, undefined, document.fileName)
    }
    if (document.notes.length > 0) add('info', 'Document notes', `${document.fileName}: ${document.notes.join(' · ')}`, undefined, document.fileName)
  }

  if (!fields.invoice_no) add('error', 'Invoice number not found', 'Enter the invoice number manually before saving.', 'invoice_no')
  if (!fields.invoice_date) add('error', 'Invoice date not found', 'Enter the invoice date manually before saving.', 'invoice_date')
  else if (isAmbiguousDateValue(evidence.invoice_date?.raw)) add('warning', 'Ambiguous invoice date', `The date ${evidence.invoice_date?.raw} could be DD/MM or MM/DD. Confirm it before saving.`, 'invoice_date')
  if (!fields.contract_id) add('error', 'Contract not identified', fields.contract_no ? `Contract "${fields.contract_no}" was not matched to the contract list. Select the correct contract manually.` : 'No contract number or vendor match was found. Select the contract manually.', 'contract_id')
  if (fields.amount == null) add('error', 'Invoice amount not found', 'Add a service-line amount or the invoice total before saving.', 'amount')
  else if (fields.amount <= 0) add('error', 'Invalid invoice amount', 'The extracted total is zero or negative.', 'amount')
  if (fields.trips != null && (!Number.isInteger(fields.trips) || fields.trips < 0)) add('error', 'Invalid trip count', 'Trips must be a non-negative whole number.', 'trips')

  const missingService = services.every((service) => !service.t1 || !service.t2 || !service.t3)
  if (missingService) add('error', 'Service not matched', 'The Type / Service / Detail fields could not be filled from the document. Select them manually.', 'services')
  if (!fields.service_from || !fields.service_to) add('warning', 'Service period not found', 'Service From and Service To are required. Add them before saving.', 'service_from')
  if (fields.service_from && fields.service_to && fields.service_to < fields.service_from) add('error', 'Service dates are reversed', 'Service To is before Service From.', 'service_to')
  if (fields.invoice_date && fields.service_to && fields.invoice_date < fields.service_to) add('warning', 'Invoice predates service end', `Invoice date ${fields.invoice_date} is before the service period ends on ${fields.service_to}.`, 'invoice_date')

  if (fields.invoice_no && options.existingInvoices?.some((invoice) => invoice.id !== options.excludeInvoiceId && normalizeKey(invoice.invoice_no) === normalizeKey(fields.invoice_no))) {
    add('error', 'Duplicate invoice number', `Invoice ${fields.invoice_no} already exists in the system.`, 'invoice_no')
  }
  const today = options.today ?? new Date().toISOString().slice(0, 10)
  if (fields.invoice_date && !options.futureDateAllowed && fields.invoice_date > today) {
    add('error', 'Future invoice date', `Invoice date ${fields.invoice_date} is after today (${today}).`, 'invoice_date')
  }
  if (fields.amount != null && options.maxInvoiceAmount !== undefined && fields.amount > options.maxInvoiceAmount) {
    add('error', 'Invoice exceeds maximum amount', `Extracted amount ${fields.amount.toFixed(2)} is above the configured maximum.`, 'amount')
  }

  if (match.contract) {
    if (match.conflicts.length > 0) add('warning', 'Several contracts matched', `Also matched: ${match.conflicts.map((contract) => contract.contract_no).join(', ')}. Confirm the contract.`, 'contract_id')
    if (match.contract.status && /closed|expired/i.test(match.contract.status)) add('warning', 'Contract is closed or expired', `${match.contract.contract_no} is marked ${match.contract.status}. Master access may be required.`, 'contract_id')
    if (fields.vendor_name && match.contract.vendor && tokenSimilarity(fields.vendor_name, match.contract.vendor) < 0.45) {
      add('warning', 'Vendor does not match contract', `Document vendor "${fields.vendor_name}" differs from contract vendor "${match.contract.vendor}".`, 'vendor_name')
    }
    if (Number(match.contract.value) > 0 && fields.amount != null) {
      const used = (options.existingInvoices ?? [])
        .filter((invoice) => invoice.contract_id === match.contract!.id && invoice.id !== options.excludeInvoiceId && /^(?:Approved|Accepted|Paid)$/.test(invoice.status))
        .reduce((sum, invoice) => sum + Number(invoice.amount ?? 0), 0)
      const remaining = roundMoney(Number(match.contract.value) - used)
      if (fields.amount > remaining + 0.01) add('error', 'Invoice exceeds contract balance', `Remaining balance is ${remaining.toFixed(2)}; extracted amount is ${fields.amount.toFixed(2)}.`, 'amount')
    }
    if (match.contract.start_date && fields.service_from && fields.service_from < match.contract.start_date) add('warning', 'Service starts before contract', `Service From ${fields.service_from} is before contract start ${match.contract.start_date}.`, 'service_from')
    if (match.contract.end_date && fields.service_to && fields.service_to > match.contract.end_date) add('warning', 'Service ends after contract', `Service To ${fields.service_to} is after contract end ${match.contract.end_date}.`, 'service_to')
  }

  const total = serviceTotal(services)
  if (fields.amount != null && services.length > 0 && Math.abs(total - fields.amount) > 0.05) {
    add('warning', 'Service total differs from invoice total', `Service lines add up to ${total.toFixed(2)}; the document total is ${fields.amount.toFixed(2)}. Check tax, rounding or line amounts.`, 'amount')
  }
  if (fields.subtotal != null && fields.tax != null && fields.amount != null && Math.abs(roundMoney(fields.subtotal + fields.tax) - fields.amount) > 0.05) {
    add('warning', 'Subtotal and tax do not add up', `Subtotal ${fields.subtotal.toFixed(2)} + tax ${fields.tax.toFixed(2)} does not equal ${fields.amount.toFixed(2)}.`, 'amount')
  }
  if (fields.tax != null && fields.tax > 0) add('info', 'Tax line detected', 'The invoice form has no separate tax field; verify that the service-line amounts include the tax treatment shown on the document.', 'tax')
  if (services.length > 1 && services.some((service) => !(Number(service.amount) > 0))) add('warning', 'A service line has no amount', 'Every service line needs an amount before the invoice can be saved.', 'services')

  for (const warning of resolved.flatMap((service) => service.warnings)) add('warning', 'Service mapping needs review', warning, 'services')
  if (/\b(?:USD|US\$|EUR|GBP|AED|SAR|INR)\b|[$€£]/i.test(text)) add('warning', 'Foreign currency detected', 'This system records amounts in PKR. Convert or confirm the amount before saving.', 'amount')
  if (/\b(?:proforma|pro-forma|quotation|quote)\b/i.test(text)) add('warning', 'Document may not be a tax invoice', 'The document mentions proforma or quotation. Confirm that it is the final invoice.')
  if (/\b(?:credit\s*note|debit\s*note)\b/i.test(text)) add('warning', 'Credit or debit note detected', 'Confirm that this document should be entered as an invoice.')
  if (/\b(?:cancelled|canceled|void)\b/i.test(text)) add('error', 'Document appears cancelled', 'The document contains a cancellation or void marker.')

  const weights: Array<[InvoiceFieldKey, number]> = [
    ['invoice_no', 0.18],
    ['invoice_date', 0.12],
    ['contract_id', 0.2],
    ['amount', 0.2],
    ['vendor_name', 0.05],
    ['service_from', 0.05],
    ['service_to', 0.05],
  ]
  const weighted = weights.reduce((sum, [field, weight]) => sum + (chosen[field]?.evidence.confidence ?? 0) * weight, 0)
  const serviceScore = services.length > 0 ? resolved.filter((service) => service.matched).length / services.length : 0
  const documentScore = summaries.length > 0 ? summaries.reduce((sum, document) => sum + (document.confidence ?? 0.82), 0) / summaries.length : 0
  const confidence = Math.round(Math.max(0, Math.min(1, weighted + serviceScore * 0.15)) * (0.8 + 0.2 * documentScore) * 100) / 100

  return {
    fields,
    template: template ? { id: template.id, name: template.name, vendorName: template.vendorName } : null,
    services,
    evidence,
    anomalies,
    documents: summaries,
    confidence,
    text: text.slice(0, 120_000),
  }
}

export function extractInvoiceFromText(
  text: string,
  options: InvoiceExtractionOptions,
  fileName = 'Pasted invoice text',
): InvoiceExtraction {
  return buildInvoiceExtraction(
    [
      {
        fileName,
        format: 'text',
        groups: [
          {
            name: 'Document text',
            rowCount: text.split(/\r?\n/).length,
            rows: [],
            columns: ['Paragraph'],
            source: 'text',
            confidence: 0.75,
            textPreview: text.slice(0, 900),
          },
        ],
        notes: [],
        textLength: text.length,
      },
    ],
    options,
  )
}
