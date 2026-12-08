function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v)
  // Stop spreadsheet formula injection while leaving ordinary negative numbers numeric.
  if (/^[=+@\t\r]/.test(s) || /^-\D/.test(s)) s = `'${s}`
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCSV(rows: Array<Record<string, unknown>>): string {
  const header = Object.keys(rows[0] ?? {})
  return [header.map(csvCell).join(','), ...rows.map((r) => header.map((h) => csvCell(r[h])).join(','))].join('\n')
}

export function downloadCSV(filename: string, rows: Array<Record<string, unknown>>) {
  const blob = new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export type SortDirection = 'asc' | 'desc'

export function sortRows<T>(rows: T[], key: string | null, dir: SortDirection, valueOf?: (row: T, key: string) => string | number | null): T[] {
  if (!key) return rows
  const v = valueOf ?? ((row, k) => (row as Record<string, unknown>)[k] as string | number | null)
  const mult = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const av = v(a, key)
    const bv = v(b, key)
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * mult
    return String(av).localeCompare(String(bv)) * mult
  })
}

export function dateSortValue(d: string | null | undefined): number {
  if (!d) return 0
  const t = Date.parse(d)
  return Number.isNaN(t) ? 0 : t
}
