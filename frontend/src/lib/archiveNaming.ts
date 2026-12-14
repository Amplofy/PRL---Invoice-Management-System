export interface ArchiveNameMeta {
  serialNo?: string | null
  invoiceNo?: string | null
  reportNo?: string | null
  entryDate?: string | null
}

function segment(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKC')
    .split('')
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join('')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80)
}

function archiveDate(value: string | null | undefined): string {
  const raw = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  return new Date().toISOString().slice(0, 10)
}

export function archiveStem(meta: ArchiveNameMeta): string {
  const parts = [
    segment(meta.serialNo),
    segment(meta.invoiceNo),
    segment(meta.reportNo),
  ].filter(Boolean)
  if (parts.length === 0) parts.push(archiveDate(meta.entryDate))
  return parts.join('-').slice(0, 220) || 'record'
}

export function buildArchiveFileName(meta: ArchiveNameMeta, originalName: string): string {
  const ext = String(originalName ?? '').match(/(\.[a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() ?? ''
  return `${archiveStem(meta)}${ext}`
}
