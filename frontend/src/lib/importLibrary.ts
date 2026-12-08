import { apiDelete, apiGet, apiPost, apiUpload } from './api'

export interface ImportLibraryFolder {
  id: string
  name: string
  parent_id: string | null
  path: string
  created_by: string | null
  created_at: string
}

export interface ImportLibraryCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface ImportLibraryFile {
  id: string
  folder_id: string | null
  name: string
  original_name: string
  import_type: string
  format: string
  mime_type: string
  size_bytes: number
  checksum_sha256: string
  row_count: number
  column_count: number
  status: 'validated'
  validation: {
    checks: ImportLibraryCheck[]
    warnings: string[]
    groups: Array<{ name: string; rowCount: number; columnCount: number }>
  }
  uploaded_by: string | null
  created_at: string
}

export interface ImportLibraryResponse {
  folders: ImportLibraryFolder[]
  files: ImportLibraryFile[]
}

export async function fetchImportLibrary(): Promise<ImportLibraryResponse> {
  return apiGet<ImportLibraryResponse>('/api/import/library')
}

export async function createImportFolder(name: string, parentId: string | null): Promise<ImportLibraryFolder> {
  const result = await apiPost<{ folder: ImportLibraryFolder }>('/api/import/folders', { name, parentId })
  return result.folder
}

export async function removeImportFolder(id: string): Promise<void> {
  await apiDelete(`/api/import/folders/${id}`)
}

export async function uploadImportFile(
  file: File,
  folderId: string | null,
  importType: string,
): Promise<{ file: ImportLibraryFile; validation: { checks: ImportLibraryCheck[]; warnings: string[]; rowCount: number } }> {
  const form = new FormData()
  form.append('file', file)
  if (folderId) form.append('folderId', folderId)
  form.append('type', importType)
  return apiUpload('/api/import/files', form)
}

export async function removeImportFile(id: string): Promise<void> {
  await apiDelete(`/api/import/files/${id}`)
}

export async function getImportFileLink(id: string): Promise<string> {
  const result = await apiGet<{ url: string }>(`/api/import/files/${id}/link`)
  return result.url
}
