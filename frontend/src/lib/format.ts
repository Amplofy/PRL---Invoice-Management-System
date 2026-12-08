import { dateToCalendarYmd, parseCalendarYmd } from './calendarDate'

export const CURRENT_YEAR = new Date().getFullYear()

const numberFmt = new Intl.NumberFormat('en-PK', {
  maximumFractionDigits: 0,
})
const decimalFmts = new Map<number, Intl.NumberFormat>()

function moneyFormatter(digits: number): Intl.NumberFormat {
  if (digits <= 0) return numberFmt
  let fmt = decimalFmts.get(digits)
  if (!fmt) {
    fmt = new Intl.NumberFormat('en-PK', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    decimalFmts.set(digits, fmt)
  }
  return fmt
}

export function formatMoney(value: number | string | null | undefined, digits?: number): string {
  if (value === null || value === undefined || value === '') return '—'
  const num = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(num)) return '—'
  // Default display keeps whole rupees clean but never drops paise.
  const places = digits ?? (Math.abs(num - Math.round(num)) >= 0.005 ? 2 : 0)
  return moneyFormatter(places).format(Number(num.toFixed(places)))
}

export function formatCompactMoney(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const num = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(num)) return '—'
  const abs = Math.abs(num)
  const sign = num < 0 ? '-' : ''
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000
    return `${sign}${v >= 10 || abs % 1_000_000 === 0 ? v.toFixed(0) : v.toFixed(1)}M`
  }
  if (abs >= 1_000) {
    const v = abs / 1_000
    return `${sign}${v >= 10 || abs % 1_000 === 0 ? v.toFixed(0) : v.toFixed(1)}k`
  }
  return `${sign}${numberFmt.format(abs)}`
}

const percentFmt = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 1 })
export function formatPercent(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const num = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(num)) return '—'
  return `${percentFmt.format(num)}%`
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string') {
    const p = parseCalendarYmd(value)
    if (p) {
      const month = months[p.m - 1]
      if (month) return `${String(p.d).padStart(2, '0')}-${month}-${p.y}`
    }
  }
  const d = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return '—'
  const p = parseCalendarYmd(dateToCalendarYmd(d))
  if (!p) return '—'
  return `${String(p.d).padStart(2, '0')}-${months[p.m - 1]}-${p.y}`
}

/** Inclusive day count between two civil dates. */
export function serviceDayCount(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = from ? parseCalendarYmd(from) : null
  const b = to ? parseCalendarYmd(to) : null
  if (!a || !b) return null
  const diff = Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000)
  return diff >= 0 ? diff + 1 : null
}

/**
 * Service period text. A single date prints once, a span prints as a range;
 * the inclusive day count is appended whenever both dates are present.
 */
export function formatServicePeriod(from: string | null | undefined, to: string | null | undefined): string | null {
  const hasFrom = Boolean(from && parseCalendarYmd(from))
  const hasTo = Boolean(to && parseCalendarYmd(to))
  if (!hasFrom && !hasTo) return null
  const days = serviceDayCount(from, to)
  const dayText = days ? ` (${days} day${days === 1 ? '' : 's'})` : ''
  if (hasFrom && hasTo) {
    const fromText = formatDate(from)
    const toText = formatDate(to)
    return fromText === toText ? `${fromText}${dayText}` : `${fromText} – ${toText}${dayText}`
  }
  return hasFrom ? `From ${formatDate(from)}` : `To ${formatDate(to)}`
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  // A date-only string is a civil day, never an instant at UTC midnight.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return `${formatDate(value)} 00:00`
  }
  const d = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return formatDate(value)
  // Both halves must come from the same clock; formatDate would read the UTC day
  // while getHours reads the local one, which disagree around midnight.
  const datePart = `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${datePart} ${hh}:${mm}`
}

export function timeAgo(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const d = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return '—'
  const seconds = Math.floor((Date.now() - d.getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(months / 12)}y ago`
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
]
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function below100(n: number): string {
  if (n < 20) return ONES[n]
  const t = Math.floor(n / 10)
  const o = n % 10
  return o === 0 ? TENS[t] : `${TENS[t]}-${ONES[o]}`
}

function below1000(n: number): string {
  if (n < 100) return below100(n)
  const h = Math.floor(n / 100)
  const rest = n % 100
  return rest === 0 ? `${ONES[h]} Hundred` : `${ONES[h]} Hundred ${below100(rest)}`
}

/**
 * South-Asian numbering (lakh / crore) as used in Pakistan.
 * Recursion keeps the crore segment correct for values beyond 99 crore.
 */
export function numberToWords(value: number): string {
  if (!Number.isFinite(value)) return ''
  if (value === 0) return 'Zero'
  const sign = value < 0 ? 'Minus ' : ''
  let num = Math.abs(Math.floor(value))
  if (num === 0) return 'Zero'
  const parts: string[] = []
  const crore = Math.floor(num / 1_00_00_000)
  num %= 1_00_00_000
  const lakh = Math.floor(num / 1_00_000)
  num %= 1_00_000
  const thousand = Math.floor(num / 1000)
  const rest = num % 1000
  if (crore > 0) parts.push(`${numberToWords(crore)} Crore`)
  if (lakh > 0) parts.push(`${below100(lakh)} Lakh`)
  if (thousand > 0) parts.push(`${below100(thousand)} Thousand`)
  if (rest > 0) parts.push(below1000(rest))
  return sign + parts.join(' ')
}

export function formatAmountWords(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  const num = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(num)) return ''
  const abs = Math.abs(num)
  let whole = Math.floor(abs)
  let paise = Math.round((abs - whole) * 100)
  if (paise === 100) {
    whole += 1
    paise = 0
  }
  const sign = num < 0 ? 'Minus ' : ''
  let text = `Rupees ${sign}${numberToWords(whole)}`
  if (paise > 0) text += ` and ${below100(paise)} Paise`
  return `${text} only`
}

export function truncate(text: string, len = 40): string {
  if (text.length <= len) return text
  return `${text.slice(0, len - 1)}…`
}

export function initials(name: string | null | undefined): string {
  if (!name) return '?'
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}
