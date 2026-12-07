export interface LinkSource {
  id: string
  label: string
  side: 'A' | 'B'
  fileName: string
  format: string
  groupName: string
  baseKey: string
  linkKey: string
  columns: string[]
  rows: Array<Record<string, unknown>>
  matched: number
  unmatched: number
  duplicateKeys: number
  createdAt: string
}

export interface LinkDraft {
  label: string
  fileName: string
  format: string
  groupName: string
  baseKey: string
  linkKey: string
  columns: string[]
  rows: Array<Record<string, unknown>>
}

function linkKey(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function buildLink(side: 'A' | 'B', draft: LinkDraft): LinkSource {
  const index = new Map<string, number>()
  let duplicateKeys = 0
  for (const row of draft.rows) {
    const key = linkKey(row[draft.linkKey])
    if (!key) continue
    if (index.has(key)) duplicateKeys += 1
    else index.set(key, 1)
  }
  return {
    id: uid(),
    label: draft.label.trim() || draft.fileName.replace(/\.[^.]+$/, ''),
    side,
    fileName: draft.fileName,
    format: draft.format,
    groupName: draft.groupName,
    baseKey: draft.baseKey,
    linkKey: draft.linkKey,
    columns: [...draft.columns],
    rows: draft.rows,
    matched: 0,
    unmatched: 0,
    duplicateKeys,
    createdAt: new Date().toISOString(),
  }
}

export interface ApplyLinksResult {
  rows: Array<Record<string, unknown>>
  columns: string[]
  links: LinkSource[]
}

/** Left-join one or more secondary files onto the primary rows by key. */
export function applyLinks(
  rows: Array<Record<string, unknown>>,
  columns: string[],
  links: LinkSource[],
): ApplyLinksResult {
  if (links.length === 0) return { rows, columns, links }

  let outRows = rows.map((row) => ({ ...row }))
  const outColumns = [...columns]
  const usedLabels = new Set<string>()
  const updatedLinks: LinkSource[] = []

  for (const link of links) {
    let label = link.label
    let suffix = 2
    while (usedLabels.has(label.toLowerCase())) {
      label = `${link.label} ${suffix++}`
    }
    usedLabels.add(label.toLowerCase())

    const index = new Map<string, Record<string, unknown>>()
    let duplicateKeys = 0
    for (const sourceRow of link.rows) {
      const key = linkKey(sourceRow[link.linkKey])
      if (!key) continue
      if (index.has(key)) duplicateKeys += 1
      else index.set(key, sourceRow)
    }

    let matched = 0
    const prefixed = link.columns.map((column) => `${label} · ${column}`)
    outRows = outRows.map((row) => {
      const key = linkKey(row[link.baseKey])
      const sourceRow = key ? index.get(key) : undefined
      if (sourceRow) matched += 1
      const patch: Record<string, unknown> = {}
      link.columns.forEach((column, i) => {
        patch[prefixed[i]!] = sourceRow?.[column] ?? ''
      })
      return { ...row, ...patch }
    })

    for (const column of prefixed) {
      if (!outColumns.includes(column)) outColumns.push(column)
    }

    updatedLinks.push({
      ...link,
      label,
      matched,
      unmatched: Math.max(0, rows.length - matched),
      duplicateKeys,
    })
  }

  return { rows: outRows, columns: outColumns, links: updatedLinks }
}
