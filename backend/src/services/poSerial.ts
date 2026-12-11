import { getSetting } from './settingsService.js'

const DEFAULT_PATTERN = '{prefix}{timestamp}'

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

export function formatPoSerial(pattern: string, prefix: string, now: Date): string {
  const values: Record<string, string> = {
    prefix,
    YYYY: String(now.getUTCFullYear()),
    YY: String(now.getUTCFullYear()).slice(-2),
    MM: pad(now.getUTCMonth() + 1),
    DD: pad(now.getUTCDate()),
    HH: pad(now.getUTCHours()),
    mm: pad(now.getUTCMinutes()),
    ss: pad(now.getUTCSeconds()),
    timestamp: String(now.getTime()),
  }
  const serial = (pattern.trim() || DEFAULT_PATTERN).replace(/\{(prefix|YYYY|YY|MM|DD|HH|mm|ss|timestamp)\}/g, (_match, token: string) => values[token] ?? '')
  return serial.trim() || `PO-${now.getTime()}`
}

/**
 * Build the next payment-order serial from the admin pattern. The pattern is
 * intentionally timestamp-based so concurrent approvals cannot collide without
 * a database sequence.
 */
export async function buildPoSerial(now = new Date()): Promise<string> {
  const prefix = (await getSetting('po_serial_prefix')) ?? 'PO-'
  const pattern = (await getSetting('po_serial_pattern'))?.trim() || DEFAULT_PATTERN
  return formatPoSerial(pattern, prefix, now)
}
