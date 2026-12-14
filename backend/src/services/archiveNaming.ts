import path from 'node:path'

export interface ArchiveNameMeta {
  serialNo?: string | null
  invoiceNo?: string | null
  reportNo?: string | null
  entryDate?: string | null
}

function segment(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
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
  const ext = path.extname(String(originalName ?? '')).toLowerCase()
  const safeExt = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''
  return `${archiveStem(meta)}${safeExt}`
}
