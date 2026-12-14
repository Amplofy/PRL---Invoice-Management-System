import { createReadStream } from 'node:fs'
import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from '../middleware/error.js'
import { buildArchiveFileName, type ArchiveNameMeta } from './archiveNaming.js'
import { loadArchiveSettings } from './archiveSettings.js'
import { sanitizeFolderName } from './importValidation.js'

const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024
const DEFAULT_ARCHIVE_FOLDERS = ['Invoices', 'Reports', 'Summaries', 'Other']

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

async function rootPath(): Promise<string> {
  return (await loadArchiveSettings()).rootPath
}

async function ensureRoot(): Promise<string> {
  const root = await rootPath()
  await mkdir(root, { recursive: true })
  await Promise.all(DEFAULT_ARCHIVE_FOLDERS.map((folder) => mkdir(path.join(root, folder), { recursive: true })))
  return root
}

export function normalizeArchivePath(input: unknown): string {
  const raw = String(input ?? '').replace(/\\/g, '/').trim()
  if (!raw) return ''
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) {
    throw new HttpError(400, 'Archive paths must be relative to the configured server folder.')
  }
  const segments = raw.split('/').filter(Boolean)
  if (segments.length === 0) return ''
  if (segments.some((part) => part === '.' || part === '..' || part.includes('\u0000'))) {
    throw new HttpError(400, 'Archive paths cannot contain parent-directory references.')
  }
  return segments.join('/')
}

function assertInsideRoot(root: string, target: string): void {
  const fromRoot = path.relative(root, target)
  if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
    throw new HttpError(400, 'Archive path escapes the configured server folder.')
  }
}

async function resolveArchivePath(
  input: unknown,
  kind: 'folder' | 'file' | null,
): Promise<{ root: string; target: string; relative: string }> {
  const root = await realpath(await ensureRoot())
  const relative = normalizeArchivePath(input)
  const requested = path.resolve(root, relative)
  assertInsideRoot(root, requested)
  if (!kind) return { root, target: requested, relative }
  const target = await realpath(requested).catch(() => null)
  if (!target) throw new HttpError(404, kind === 'folder' ? 'Archive folder not found.' : 'Archive file not found.')
  assertInsideRoot(root, target)
  const info = await stat(target)
  if (kind === 'folder' && !info.isDirectory()) throw new HttpError(400, 'The selected archive path is not a folder.')
  if (kind === 'file' && !info.isFile()) throw new HttpError(400, 'The selected archive path is not a file.')
  return { root, target, relative }
}

export async function browseArchive(input: unknown): Promise<ArchiveBrowseResult> {
  const { target, relative } = await resolveArchivePath(input, 'folder')
  const entries = await readdir(target, { withFileTypes: true })
  const folders: ArchiveFolderEntry[] = []
  const files: ArchiveFileEntry[] = []
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const entryPath = relative ? `${relative}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      folders.push({ name: entry.name, path: entryPath })
    } else if (entry.isFile()) {
      const info = await stat(path.join(target, entry.name))
      files.push({
        name: entry.name,
        path: entryPath,
        sizeBytes: info.size,
        modifiedAt: info.mtime.toISOString(),
      })
    }
  }
  folders.sort((a, b) => a.name.localeCompare(b.name))
  files.sort((a, b) => a.name.localeCompare(b.name))
  const parentPath = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : relative ? '' : null
  const settings = await loadArchiveSettings()
  return { rootLabel: settings.rootLabel, path: relative, parentPath, folders, files }
}

export async function createArchiveFolder(input: { parentPath?: unknown; name: unknown }): Promise<ArchiveFolderEntry> {
  const name = sanitizeFolderName(String(input.name ?? ''))
  const { target, relative } = await resolveArchivePath(input.parentPath, 'folder')
  const folderPath = relative ? `${relative}/${name}` : name
  const next = path.join(target, name)
  try {
    await mkdir(next)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new HttpError(409, 'A folder with that name already exists here.')
    }
    throw new HttpError(503, 'Could not create the archive folder.')
  }
  return { name, path: folderPath }
}

async function uniqueTarget(folder: string, fileName: string): Promise<{ target: string; name: string }> {
  const ext = path.extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length)
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const name = attempt === 0 ? fileName : `${stem}-${attempt + 1}${ext}`
    const target = path.join(folder, name)
    const exists = await stat(target).then(() => true).catch(() => false)
    if (!exists) return { target, name }
  }
  throw new HttpError(409, 'Could not allocate a unique archive file name.')
}

export async function saveArchiveFiles(input: {
  files: Array<{ buffer: Buffer; originalname: string }>
  folderPath?: unknown
  meta: ArchiveNameMeta
}): Promise<{ folderPath: string; rootLabel: string; files: ArchiveSavedFile[] }> {
  if (input.files.length === 0) throw new HttpError(400, 'No files were provided for archiving.')
  const { target: folder, relative } = await resolveArchivePath(input.folderPath, 'folder')
  const saved: ArchiveSavedFile[] = []
  for (const file of input.files) {
    if (!file.buffer?.length) throw new HttpError(400, `"${file.originalname}" is empty.`)
    if (file.buffer.length > MAX_ARCHIVE_BYTES) throw new HttpError(413, `"${file.originalname}" exceeds the 20 MB archive limit.`)
    const desired = buildArchiveFileName(input.meta, file.originalname)
    const { target, name } = await uniqueTarget(folder, desired)
    await writeFile(target, file.buffer, { flag: 'wx' })
    saved.push({
      name,
      path: relative ? `${relative}/${name}` : name,
      sizeBytes: file.buffer.length,
      createdAt: new Date().toISOString(),
    })
  }
  const settings = await loadArchiveSettings()
  return { folderPath: relative, rootLabel: settings.rootLabel, files: saved }
}

export async function openArchiveFile(input: unknown): Promise<{
  stream: ReturnType<typeof createReadStream>
  name: string
  contentType: string
  sizeBytes: number
}> {
  const relative = normalizeArchivePath(input)
  if (!relative) throw new HttpError(400, 'A file path is required.')
  const { target } = await resolveArchivePath(relative, 'file')
  const info = await stat(target).catch(() => null)
  if (!info || !info.isFile()) throw new HttpError(404, 'Archive file not found.')
  const ext = path.extname(target).toLowerCase()
  const contentTypes: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.csv': 'text/csv; charset=utf-8',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.html': 'text/plain; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  }
  return {
    stream: createReadStream(target),
    name: path.basename(target),
    contentType: contentTypes[ext] ?? 'application/octet-stream',
    sizeBytes: info.size,
  }
}
