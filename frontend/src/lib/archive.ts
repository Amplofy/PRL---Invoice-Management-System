import { apiBlob, apiGet, apiPost, apiUpload } from './api'
import { buildArchiveFileName, type ArchiveNameMeta } from './archiveNaming'
import { todayCalendarYmd } from './calendarDate'

export type ArchiveRecordType = 'invoice' | 'report' | 'summary' | 'contract' | 'vendor' | 'other'

export interface ArchiveMeta extends ArchiveNameMeta {
  recordType: ArchiveRecordType
}

export interface ArchiveSelection {
  enabled: boolean
  folderPath: string
  meta: ArchiveMeta
}

export interface ArchiveConfig {
  rootLabel: string
  path: string
  canSave?: boolean
  canView?: boolean
  allowLocalSave?: boolean
  access?: 'none' | 'view' | 'save'
}

export interface ArchiveFolderEntry {
  name: string
  path: string
}

export interface ArchiveFileEntry {
  name: string
  path: string
  sizeBytes: number
  modifiedAt: string
}

export interface ArchiveBrowseResult {
  rootLabel: string
  path: string
  parentPath: string | null
  folders: ArchiveFolderEntry[]
  files: ArchiveFileEntry[]
}

export interface ArchiveSavedFile {
  name: string
  path: string
  sizeBytes: number
  createdAt: string
}

export interface ArchiveSaveResult {
  folderPath: string
  rootLabel: string
  files: ArchiveSavedFile[]
}

export function createArchiveSelection(overrides: Partial<ArchiveMeta> = {}): ArchiveSelection {
  return {
    enabled: true,
    folderPath: '',
    meta: {
      recordType: 'invoice',
      serialNo: '',
      invoiceNo: '',
      reportNo: '',
      entryDate: todayCalendarYmd(),
      ...overrides,
    },
  }
}

export function archiveFileNamePreview(selection: ArchiveSelection, files: File[]): string {
  const first = files[0]
  return buildArchiveFileName(selection.meta, first?.name ?? '.pdf')
}

export async function fetchArchiveConfig(): Promise<ArchiveConfig> {
  return apiGet<ArchiveConfig>('/api/archive/config')
}

export async function browseArchive(path = ''): Promise<ArchiveBrowseResult> {
  return apiGet<ArchiveBrowseResult>(`/api/archive/browse?path=${encodeURIComponent(path)}`)
}

export async function createArchiveFolder(parentPath: string, name: string): Promise<ArchiveFolderEntry> {
  const result = await apiPost<{ folder: ArchiveFolderEntry }>('/api/archive/folders', { parentPath, name })
  return result.folder
}

export async function saveArchiveFiles(
  files: File[],
  folderPath: string,
  meta: ArchiveMeta,
): Promise<ArchiveSaveResult> {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.append('folderPath', folderPath)
  form.append('serialNo', meta.serialNo ?? '')
  form.append('invoiceNo', meta.invoiceNo ?? '')
  form.append('reportNo', meta.reportNo ?? '')
  form.append('entryDate', meta.entryDate ?? '')
  form.append('recordType', meta.recordType)
  return apiUpload<ArchiveSaveResult>('/api/archive/files', form)
}

export async function fetchArchiveFile(path: string): Promise<Blob> {
  return apiBlob(`/api/archive/file?path=${encodeURIComponent(path)}`)
}
