export type InvoiceLabelField =
  | 'invoice_no'
  | 'invoice_date'
  | 'contract_no'
  | 'vendor_name'
  | 'amount'
  | 'subtotal'
  | 'tax'
  | 'service_from'
  | 'service_to'
  | 'service_period'
  | 'tanker_name'
  | 'trips'
  | 'item_no'
  | 'location'
  | 'description'
  | 'remarks'

export type InvoiceLabelAliases = Partial<Record<InvoiceLabelField, string[]>>

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

const MONTH_PATTERN =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'this',
  'that',
  'our',
  'your',
  'm/s',
  'ms',
  'ltd',
  'limited',
  'pvt',
  'private',
  'company',
  'co',
])

export function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeText(value: unknown): string {
  return cleanText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeKey(value: unknown): string {
  return normalizeText(value).replace(/\s+/g, '')
}

export function uniqueStrings(values: Iterable<string>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const text = cleanText(value)
    if (!text) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function tokenSimilarity(left: unknown, right: unknown): number {
  const words = (value: unknown) =>
    new Set(
      normalizeText(value)
        .split(' ')
        .filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
    )
  const a = words(left)
  const b = words(right)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const word of a) if (b.has(word)) shared += 1
  return (2 * shared) / (a.size + b.size)
}

export function containsPhrase(haystack: unknown, needle: unknown): boolean {
  const text = normalizeText(haystack)
  const phrase = normalizeText(needle)
  if (!text || !phrase) return false
  return ` ${text} `.includes(` ${phrase} `)
}

export function parseAmountValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? roundMoney(value) : null
  const raw = cleanText(value)
  if (!raw) return null
  const negative = /^\(.*\)$/.test(raw) || /^-\s*/.test(raw)
  const match = raw.replace(/[^\d.,()-]/g, '').match(/\d[\d,]*(?:\.\d+)?/)
  if (!match) return null
  const number = Number(match[0].replace(/,/g, ''))
  if (!Number.isFinite(number)) return null
  return roundMoney(negative ? -Math.abs(number) : number)
}

function normalizeYear(year: number): number {
  if (year >= 100) return year
  return year < 70 ? 2000 + year : 1900 + year
}

function monthIndex(value: string | undefined): number | null {
  if (!value) return null
  const token = value.toLowerCase().slice(0, 3)
  const index = MONTHS.findIndex((month) => month.slice(0, 3) === token)
  return index >= 0 ? index + 1 : null
}

function dateFromParts(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseDateValue(value: unknown): { iso: string; ambiguous: boolean } | null {
  const text = cleanText(value)
    .replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/\s+/g, ' ')
  if (!text) return null

  let match = text.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/)
  if (match) {
    const iso = dateFromParts(Number(match[1]), Number(match[2]), Number(match[3]))
    if (iso) return { iso, ambiguous: false }
  }

  match = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/)
  if (match) {
    const day = Number(match[1])
    const month = Number(match[2])
    const iso = dateFromParts(normalizeYear(Number(match[3])), month, day)
    if (iso) return { iso, ambiguous: day <= 12 && month <= 12 }
  }

  match = text.match(new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_PATTERN})\\.?,?\\s+(\\d{2,4})\\b`, 'i'))
  if (match) {
    const month = monthIndex(match[2])
    if (month) {
      const iso = dateFromParts(normalizeYear(Number(match[3])), month, Number(match[1]))
      if (iso) return { iso, ambiguous: false }
    }
  }

  match = text.match(new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'i'))
  if (match) {
    const month = monthIndex(match[1])
    if (month) {
      const iso = dateFromParts(Number(match[3]), month, Number(match[2]))
      if (iso) return { iso, ambiguous: false }
    }
  }

  return null
}

export interface DateToken {
  iso: string
  raw: string
  index: number
  ambiguous: boolean
}

export function findDateTokens(value: unknown): DateToken[] {
  const text = cleanText(value)
  if (!text) return []
  const pattern = new RegExp(
    `\\b(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{1,2}\\s+${MONTH_PATTERN}\\.?,?\\s+\\d{2,4}|${MONTH_PATTERN}\\.?\\s+\\d{1,2},?\\s+\\d{4})\\b`,
    'gi',
  )
  const out: DateToken[] = []
  for (const match of text.matchAll(pattern)) {
    const parsed = parseDateValue(match[0])
    if (!parsed) continue
    const index = match.index ?? 0
    if (out.some((token) => token.index === index)) continue
    out.push({ ...parsed, raw: match[0], index })
  }
  return out
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function parsePeriodValue(value: unknown): { from: string | null; to: string | null } | null {
  const text = cleanText(value)
  if (!text) return null

  const range = text.match(
    new RegExp(
      `\\b(\\d{1,2})\\s*(?:(${MONTH_PATTERN})\\.?\\s*)?[-–—]\\s*(\\d{1,2})\\s+(${MONTH_PATTERN})\\.?,?\\s+(\\d{2,4})\\b`,
      'i',
    ),
  )
  if (range) {
    const month = monthIndex(range[2] ?? range[4])
    if (month) {
      const year = normalizeYear(Number(range[5]))
      const from = dateFromParts(year, month, Number(range[1]))
      const to = dateFromParts(year, month, Number(range[3]))
      if (from && to) return { from, to }
    }
  }

  const monthDayRange = text.match(
    new RegExp(
      `\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})\\s*[-–—]\\s*(${MONTH_PATTERN})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`,
      'i',
    ),
  )
  if (monthDayRange) {
    const fromMonth = monthIndex(monthDayRange[1])
    const toMonth = monthIndex(monthDayRange[3])
    if (fromMonth && toMonth) {
      const year = Number(monthDayRange[5])
      const from = dateFromParts(year, fromMonth, Number(monthDayRange[2]))
      const to = dateFromParts(year, toMonth, Number(monthDayRange[4]))
      if (from && to) return { from, to }
    }
  }

  const sameMonthRange = text.match(
    new RegExp(`\\b(\\d{1,2})\\s*[-–—]\\s*(\\d{1,2})\\s+(${MONTH_PATTERN})\\.?,?\\s+(\\d{4})\\b`, 'i'),
  )
  if (sameMonthRange) {
    const month = monthIndex(sameMonthRange[3])
    if (month) {
      const year = Number(sameMonthRange[4])
      const from = dateFromParts(year, month, Number(sameMonthRange[1]))
      const to = dateFromParts(year, month, Number(sameMonthRange[2]))
      if (from && to) return { from, to }
    }
  }

  const dates = findDateTokens(text)
  if (dates.length >= 2) return { from: dates[0]!.iso, to: dates[1]!.iso }
  if (dates.length === 1) return { from: dates[0]!.iso, to: dates[0]!.iso }

  const monthYear = text.match(new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{4})\\b`, 'i'))
  if (monthYear) {
    const month = monthIndex(monthYear[1])
    if (month) {
      const year = Number(monthYear[2])
      const from = dateFromParts(year, month, 1)
      const to = dateFromParts(year, month, lastDayOfMonth(year, month))
      if (from && to) return { from, to }
    }
  }

  return null
}

export function isAmbiguousDateValue(value: unknown): boolean {
  const match = cleanText(value).match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/)
  if (!match) return false
  return Number(match[1]) <= 12 && Number(match[2]) <= 12
}

export interface LineAmount {
  value: number
  raw: string
  index: number
}

export function findAmountInLine(value: unknown): LineAmount | null {
  const line = cleanText(value)
  if (!line) return null
  const pattern =
    /(?<![\d/.-])(?:rs\.?|pkr|₨)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{2}|\d{3,})(?![\d/.-])/gi
  let last: LineAmount | null = null
  for (const match of line.matchAll(pattern)) {
    const amount = parseAmountValue(match[1])
    if (amount == null) continue
    last = { value: amount, raw: match[0].trim(), index: match.index ?? 0 }
  }
  return last
}

const LABEL_ALTERNATION = [
  'invoice\\s*(?:no|num|number|#|ref)\\.?',
  'inv\\s*(?:no|#)\\.?',
  'bill\\s*(?:no|number)\\.?',
  'document\\s*(?:no|number)\\.?',
  'voucher\\s*(?:no|number)\\.?',
  'invoice\\s*date',
  'bill\\s*date',
  'inv\\s*date',
  'date\\s*of\\s*invoice',
  'dated',
  'service\\s*from',
  'period\\s*from',
  'service\\s*start',
  'period\\s*start',
  'from\\s*date',
  'service\\s*to',
  'period\\s*to',
  'service\\s*end',
  'period\\s*end',
  'to\\s*date',
  'service\\s*period',
  'billing\\s*period',
  'month\\s*of\\s*service',
  'contract\\s*(?:no|number|#)?',
  'agreement\\s*(?:no|number)?',
  'purchase\\s*order\\s*(?:no|number)?',
  'work\\s*order\\s*(?:no|number)?',
  'po\\s*(?:no|number)?',
  'vendor\\s*\\/\\s*surveyor',
  'vendor',
  'supplier',
  'billed\\s*by',
  'bill\\s*from',
  'seller',
  'contractor',
  'surveyor',
  'sub\\s*total',
  'taxable\\s*amount',
  'sales\\s*tax',
  'gst',
  'vat',
  'tax\\s*amount',
  'tax',
  'grand\\s*total',
  'total\\s*amount',
  'amount\\s*due',
  'invoice\\s*total',
  'net\\s*payable',
  'total\\s*payable',
  'total',
  'amount',
  'value',
  'tanker',
  'vessel',
  'ship',
  'trips?',
  'voyages?',
  'no\\.?\\s*of\\s*trips?',
  'number\\s*of\\s*trips?',
  'no\\.?\\s*of\\s*voyages?',
  'item\\s*(?:no|number|#)',
  'location',
  'port',
  'berth',
  'terminal',
  'site',
  'description\\s*(?:of\\s*(?:service|charges))?',
  'particulars',
  'service\\s*description',
  'nature\\s*of\\s*service',
  'service',
  'remarks',
  'notes',
  'comments',
  'date',
].sort((left, right) => right.length - left.length)

const LABEL_AT = new RegExp(`(?:^|[|;]\\s*|\\s{2,})(${LABEL_ALTERNATION.join('|')})\\s*(?:[:#]\\s*|\\s+)`, 'gi')

const LABEL_RULES: Array<{ field: InvoiceLabelField; test: RegExp }> = [
  {
    field: 'invoice_no',
    test: /\b(?:invoice|inv|bill|document|doc|voucher)\s*(?:no|num|number|ref)\b/,
  },
  {
    field: 'service_from',
    test: /\b(?:service|period)\s*from\b|\b(?:service|period)\s*start\b|\bfrom\s*date\b|\bcommencement\b/,
  },
  {
    field: 'service_to',
    test: /\b(?:service|period)\s*to\b|\b(?:service|period)\s*end\b|\bto\s*date\b|\bexpiry\b/,
  },
  {
    field: 'service_period',
    test: /\b(?:service|billing|invoice)\s*period\b|\bmonth\s*of\s*service\b|\bperiod\b/,
  },
  {
    field: 'contract_no',
    test: /\b(?:contract|agreement|purchase\s*order|work\s*order|po)\b/,
  },
  {
    field: 'invoice_date',
    test: /\b(?:invoice|bill|inv)\s*date\b|\bdate\s*of\s*invoice\b|\bdated\b|\bdate\b/,
  },
  {
    field: 'vendor_name',
    test: /\b(?:vendor|supplier|billed\s*by|bill\s*from|seller|contractor|surveyor|party)\b/,
  },
  {
    field: 'subtotal',
    test: /\b(?:sub\s*total|taxable\s*amount|basic\s*amount|net\s*amount\s*before\s*tax)\b/,
  },
  {
    field: 'tax',
    test: /\b(?:sales\s*tax|gst|vat|tax\s*amount|tax)\b/,
  },
  {
    field: 'amount',
    test: /\b(?:grand\s*total|total\s*amount|amount\s*due|invoice\s*total|net\s*payable|total\s*payable|total|amount|value)\b/,
  },
  {
    field: 'tanker_name',
    test: /\b(?:tanker|vessel|ship|m\.?t\.?)\b/,
  },
  {
    field: 'trips',
    test: /\b(?:trips?|voyages?)\b/,
  },
  {
    field: 'item_no',
    test: /\bitem\s*(?:no|number|#)\b/,
  },
  {
    field: 'location',
    test: /\b(?:location|port|berth|terminal|site)\b/,
  },
  {
    field: 'description',
    test: /\b(?:description|particulars|service\s*description|nature\s*of\s*service|item|service|charges)\b/,
  },
  {
    field: 'remarks',
    test: /\b(?:remarks|notes|comments)\b/,
  },
]

function customLabelEntries(aliases?: InvoiceLabelAliases): Array<{ field: InvoiceLabelField; pattern: string }> {
  if (!aliases) return []
  const out: Array<{ field: InvoiceLabelField; pattern: string }> = []
  for (const [field, values] of Object.entries(aliases) as Array<[InvoiceLabelField, string[] | undefined]>) {
    for (const value of values ?? []) {
      const text = cleanText(value)
      if (!text) continue
      out.push({ field, pattern: text.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+') })
    }
  }
  return out
}

export function classifyInvoiceLabel(label: unknown, aliases?: InvoiceLabelAliases): InvoiceLabelField | null {
  const text = normalizeText(label)
  if (!text) return null
  for (const [field, values] of Object.entries(aliases ?? {}) as Array<[InvoiceLabelField, string[] | undefined]>) {
    for (const value of values ?? []) {
      const alias = normalizeText(value)
      if (alias && (text === alias || text.startsWith(`${alias} `))) return field
    }
  }
  for (const rule of LABEL_RULES) if (rule.test.test(text)) return rule.field
  return null
}

const customLabelCache = new Map<string, RegExp | null>()

function labelAtFor(aliases?: InvoiceLabelAliases): RegExp {
  if (!aliases) return LABEL_AT
  const key = JSON.stringify(aliases)
  const cached = customLabelCache.get(key)
  if (cached) return cached
  const custom = customLabelEntries(aliases).map((entry) => entry.pattern)
  if (custom.length === 0) {
    customLabelCache.set(key, null)
    return LABEL_AT
  }
  const alternation = [...custom, ...LABEL_ALTERNATION].sort((left, right) => right.length - left.length).join('|')
  const pattern = new RegExp(`(?:^|[|;]\\s*|\\s{2,})(${alternation})\\s*(?:[:#]\\s*|\\s+)`, 'gi')
  customLabelCache.set(key, pattern)
  return pattern
}

export interface LabeledValue {
  field: InvoiceLabelField
  value: string
  raw: string
}

export function scanLabeledLine(line: unknown, aliases?: InvoiceLabelAliases): LabeledValue[] {
  const text = cleanText(line)
  if (!text) return []
  const matches = [...text.matchAll(new RegExp(labelAtFor(aliases).source, 'gi'))]
  if (matches.length === 0) return []
  const out: LabeledValue[] = []
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index]!
    const field = classifyInvoiceLabel(match[1], aliases)
    if (!field) continue
    const start = (match.index ?? 0) + match[0].length
    const end = matches[index + 1]?.index ?? text.length
    const value = text
      .slice(start, end)
      .split('|')[0]!
      .replace(/^[\s:|=,;–—-]+/, '')
      .replace(/[\s:|=,;–—-]+$/, '')
      .trim()
    if (!value) continue
    // A table header such as "Invoice No Invoice Date Contract No" is not a value.
    if (!/\d/.test(value)) {
      const labelWords = normalizeText(value).match(/\b(?:invoice|date|contract|vendor|supplier|tanker|vessel|trips|item|location|port|description|service|amount|total|tax|subtotal|from|to)\b/g)
      if ((labelWords?.length ?? 0) >= 2) continue
    }
    out.push({ field, value, raw: text })
  }
  return out
}
