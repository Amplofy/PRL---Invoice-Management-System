import { randomUUID } from 'node:crypto'
import { HttpError } from '../middleware/error.js'
import { getSupabase } from '../config/supabase.js'
import {
  MAX_IMPORT_BYTES,
  assertFolderDepth,
  sanitizeFolderName,
  validateImportFile,
  type ImportFileValidation,
} from './importValidation.js'

export const IMPORT_BUCKET = 'import-files'

export interface ImportFolder {
  id: string
  name: string
  parent_id: string | null
  path: string
  created_by: string | null
  created_at: string
}

export interface ImportFileRecord {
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
  validation: Pick<ImportFileValidation, 'checks' | 'warnings' | 'groups'>
  uploaded_by: string | null
  created_at: string
}

const MAX_FILE_ROWS = 100_000
const IMPORT_TYPES = new Set(['invoices', 'contracts', 'vendors', 'other'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `Invalid ${label}.`)
}

let bucketReady = false

async function ensureBucket(): Promise<void> {
  if (bucketReady) return
  const supabase = getSupabase()
  const existing = await supabase.storage.getBucket(IMPORT_BUCKET)
  if (!existing.error) {
    bucketReady = true
    return
  }
  const created = await supabase.storage.createBucket(IMPORT_BUCKET, {
    public: false,
    fileSizeLimit: MAX_IMPORT_BYTES,
    allowedMimeTypes: ['text/csv', 'application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  })
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
    throw new HttpError(503, 'Secure file storage is unavailable. The file was not saved.')
  }
  bucketReady = true
}

function fail(error: { message?: string; code?: string } | null, fallback: string): never {
  if (error?.code === '23505') throw new HttpError(409, 'A record with that name already exists here.')
  throw new HttpError(500, fallback)
}

function normalizeImportType(value?: string): string {
  return value && IMPORT_TYPES.has(value) ? value : 'other'
}

export async function listImportLibrary(): Promise<{ folders: ImportFolder[]; files: ImportFileRecord[] }> {
  const supabase = getSupabase()
  const [folders, files] = await Promise.all([
    supabase.from('import_folders').select('id,name,parent_id,path,created_by,created_at').order('path'),
    supabase
      .from('import_files')
      .select('id,folder_id,name,original_name,import_type,format,mime_type,size_bytes,checksum_sha256,row_count,column_count,status,validation,uploaded_by,created_at')
      .order('created_at', { ascending: false })
      .limit(500),
  ])
  if (folders.error) fail(folders.error, 'Could not load import folders.')
  if (files.error) fail(files.error, 'Could not load import files.')
  return {
    folders: (folders.data ?? []) as ImportFolder[],
    files: (files.data ?? []) as ImportFileRecord[],
  }
}

export async function createImportFolder(input: {
  name: string
  parentId?: string | null
  userId: string
}): Promise<ImportFolder> {
  const name = sanitizeFolderName(input.name)
  const supabase = getSupabase()
  let parent: Pick<ImportFolder, 'id' | 'path'> | null = null
  if (input.parentId) {
    assertUuid(input.parentId, 'parent folder id')
    const result = await supabase.from('import_folders').select('id,path').eq('id', input.parentId).maybeSingle()
    if (result.error) fail(result.error, 'Could not read the parent folder.')
    if (!result.data) throw new HttpError(404, 'Parent folder not found.')
    parent = result.data as Pick<ImportFolder, 'id' | 'path'>
  }
  const path = parent ? `${parent.path}/${name}` : name
  assertFolderDepth(path)
  const inserted = await supabase
    .from('import_folders')
    .insert({ name, parent_id: parent?.id ?? null, path, created_by: input.userId })
    .select('id,name,parent_id,path,created_by,created_at')
    .single()
  if (inserted.error) fail(inserted.error, 'Could not create the folder.')
  return inserted.data as ImportFolder
}

export async function deleteImportFolder(id: string): Promise<void> {
  assertUuid(id, 'folder id')
  const supabase = getSupabase()
  const [children, files] = await Promise.all([
    supabase.from('import_folders').select('id').eq('parent_id', id).limit(1),
    supabase.from('import_files').select('id').eq('folder_id', id).limit(1),
  ])
  if (children.error || files.error) throw new HttpError(500, 'Could not check the folder contents.')
  if ((children.data ?? []).length > 0) throw new HttpError(409, 'Delete the child folders first.')
  if ((files.data ?? []).length > 0) throw new HttpError(409, 'Delete the files in this folder first.')
  const removed = await supabase.from('import_folders').delete().eq('id', id).select('id').maybeSingle()
  if (removed.error) throw new HttpError(500, 'Could not delete the folder.')
  if (!removed.data) throw new HttpError(404, 'Folder not found.')
}

export async function saveImportFile(input: {
  buffer: Buffer
  originalname: string
  folderId?: string | null
  importType?: string
  userId: string
}): Promise<{ file: ImportFileRecord; validation: ImportFileValidation }> {
  const validation = await validateImportFile({ buffer: input.buffer, originalname: input.originalname })
  const supabase = getSupabase()
  if (input.folderId) {
    assertUuid(input.folderId, 'folder id')
    const folder = await supabase.from('import_folders').select('id').eq('id', input.folderId).maybeSingle()
    if (folder.error) throw new HttpError(500, 'Could not check the target folder.')
    if (!folder.data) throw new HttpError(404, 'Target folder not found.')
  }
  await ensureBucket()
  const id = randomUUID()
  const storagePath = `${input.userId}/${input.folderId ?? 'root'}/${id}-${validation.fileName}`
  const uploaded = await supabase.storage.from(IMPORT_BUCKET).upload(storagePath, input.buffer, {
    contentType: validation.mimeType,
    cacheControl: 'no-store',
    upsert: false,
  })
  if (uploaded.error) throw new HttpError(503, 'Secure file storage rejected the upload. The file was not saved.')

  const record = {
    id,
    folder_id: input.folderId ?? null,
    name: validation.fileName,
    original_name: validation.originalName,
    import_type: normalizeImportType(input.importType),
    format: validation.format,
    mime_type: validation.mimeType,
    size_bytes: validation.sizeBytes,
    checksum_sha256: validation.checksumSha256,
    row_count: validation.rowCount,
    column_count: validation.columnCount,
    status: 'validated',
    validation: { checks: validation.checks, warnings: validation.warnings, groups: validation.groups },
    uploaded_by: input.userId,
    storage_path: storagePath,
  }
  const inserted = await supabase
    .from('import_files')
    .insert(record)
    .select('id,folder_id,name,original_name,import_type,format,mime_type,size_bytes,checksum_sha256,row_count,column_count,status,validation,uploaded_by,created_at')
    .single()
  if (inserted.error) {
    await supabase.storage.from(IMPORT_BUCKET).remove([storagePath])
    fail(inserted.error, 'The validated file record could not be saved.')
  }
  return { file: inserted.data as ImportFileRecord, validation }
}

export async function deleteImportFile(id: string): Promise<void> {
  assertUuid(id, 'file id')
  const supabase = getSupabase()
  const found = await supabase.from('import_files').select('id,storage_path').eq('id', id).maybeSingle()
  if (found.error) throw new HttpError(500, 'Could not read the file record.')
  if (!found.data) throw new HttpError(404, 'File not found.')
  const row = found.data as { id: string; storage_path: string }
  const removedObject = await supabase.storage.from(IMPORT_BUCKET).remove([row.storage_path])
  if (removedObject.error) throw new HttpError(503, 'Could not remove the stored file; the record was kept.')
  const removed = await supabase.from('import_files').delete().eq('id', id)
  if (removed.error) throw new HttpError(500, 'Could not delete the file record.')
}

export async function createImportFileLink(id: string): Promise<string> {
  assertUuid(id, 'file id')
  const supabase = getSupabase()
  const found = await supabase.from('import_files').select('storage_path').eq('id', id).maybeSingle()
  if (found.error) throw new HttpError(500, 'Could not read the file record.')
  if (!found.data) throw new HttpError(404, 'File not found.')
  const signed = await supabase.storage.from(IMPORT_BUCKET).createSignedUrl((found.data as { storage_path: string }).storage_path, 60)
  if (signed.error || !signed.data?.signedUrl) throw new HttpError(503, 'Could not create a secure download link.')
  return signed.data.signedUrl
}

export function assertSafeImportRows(rows: unknown): asserts rows is Record<string, unknown>[] {
  if (!Array.isArray(rows) || rows.length === 0) throw new HttpError(400, 'No rows to import.')
  if (rows.length > MAX_FILE_ROWS) throw new HttpError(413, `Imports are limited to ${MAX_FILE_ROWS.toLocaleString()} rows.`)
  const columns = new Set<string>()
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new HttpError(400, `Row ${index + 1} is not a valid record.`)
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      columns.add(key)
      if (key.length > 120) throw new HttpError(400, `Row ${index + 1} has an invalid column name.`)
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new HttpError(400, `Row ${index + 1} has an unsafe column name.`)
      if (typeof value === 'number' && !Number.isFinite(value)) throw new HttpError(400, `Row ${index + 1} has a non-finite number.`)
      if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        throw new HttpError(400, `Row ${index + 1} contains a nested value. Import flat rows only.`)
      }
      if (typeof value === 'string') {
        if (value.length > 32_000) throw new HttpError(413, `Row ${index + 1} contains an oversized cell.`)
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new HttpError(400, `Row ${index + 1} contains control characters.`)
        if (/^[=+@]/.test(value.trim()) || /^-[A-Za-z(]/.test(value.trim())) {
          throw new HttpError(422, `Row ${index + 1}, column "${key}" contains a formula-like value. Import plain values only.`)
        }
      }
    }
  }
  if (columns.size > 200) throw new HttpError(413, 'Imports are limited to 200 columns.')
}
