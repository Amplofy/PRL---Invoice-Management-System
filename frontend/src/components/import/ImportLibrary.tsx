import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle, CheckCircle2, ChevronRight, Download, FileSpreadsheet, FileText, Folder,
  FolderPlus, Loader2, ShieldCheck, Trash2, Upload, XCircle,
} from 'lucide-react'
import Button from '../ui/Button'
import { Field, Select } from '../ui/Field'
import { useToast } from '../ui/Toast'
import {
  createImportFolder,
  fetchImportLibrary,
  getImportFileLink,
  removeImportFile,
  removeImportFolder,
  uploadImportFile,
  type ImportLibraryCheck,
  type ImportLibraryFile,
  type ImportLibraryFolder,
} from '../../lib/importLibrary'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function ImportLibrary({
  importType,
  onUseFile,
  onTargetChange,
  refreshKey = 0,
}: {
  importType: string
  onUseFile?: (file: ImportLibraryFile) => void | Promise<void>
  onTargetChange?: (folderId: string) => void
  refreshKey?: number
}) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [folders, setFolders] = useState<ImportLibraryFolder[]>([])
  const [files, setFiles] = useState<ImportLibraryFile[]>([])
  const [folderId, setFolderId] = useState('')
  const [parentId, setParentId] = useState('')
  const [newFolder, setNewFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [checks, setChecks] = useState<ImportLibraryCheck[] | null>(null)

  const selectFolder = (id: string) => {
    setFolderId(id)
    onTargetChange?.(id)
  }

  const reload = async () => {
    try {
      const data = await fetchImportLibrary()
      setFolders(data.folders)
      setFiles(data.files)
    } catch (e) {
      toast.error('Could not load import library', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    fetchImportLibrary()
      .then((data) => {
        if (!active) return
        setFolders(data.folders)
        setFiles(data.files)
      })
      .catch((e: Error) => {
        if (active) toast.error('Could not load import library', e.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  const createFolder = async () => {
    if (!newFolder.trim()) return
    setBusy(true)
    try {
      const folder = await createImportFolder(newFolder, parentId || null)
      setNewFolder('')
      selectFolder(folder.id)
      toast.success('Folder created', folder.path)
      await reload()
    } catch (e) {
      toast.error('Could not create folder', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const upload = async (selected: FileList | null) => {
    const file = selected?.[0]
    if (!file) return
    setBusy(true)
    setChecks(null)
    try {
      const result = await uploadImportFile(file, folderId || null, importType)
      setChecks(result.validation.checks)
      toast.success('File validated and saved', `${result.validation.rowCount.toLocaleString()} rows · ${result.file.name}`)
      await reload()
    } catch (e) {
      toast.error('File blocked or could not be saved', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const download = async (file: ImportLibraryFile) => {
    try {
      const url = await getImportFileLink(file.id)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (e) {
      toast.error('Download failed', (e as Error).message)
    }
  }

  const deleteFile = async (file: ImportLibraryFile) => {
    if (!window.confirm(`Delete ${file.name} from the database?`)) return
    try {
      await removeImportFile(file.id)
      toast.success('File deleted')
      await reload()
    } catch (e) {
      toast.error('Delete failed', (e as Error).message)
    }
  }

  const deleteFolder = async (folder: ImportLibraryFolder) => {
    if (!window.confirm(`Delete folder ${folder.path}?`)) return
    try {
      await removeImportFolder(folder.id)
      toast.success('Folder deleted')
      if (folderId === folder.id) selectFolder('')
      await reload()
    } catch (e) {
      toast.error('Delete failed', (e as Error).message)
    }
  }

  const fileCount = (id: string) => files.filter((file) => file.folder_id === id).length
  const folderPath = (id: string | null) => folders.find((folder) => folder.id === id)?.path ?? 'Root'
  const selectedFolder = folders.find((folder) => folder.id === folderId) ?? null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="section-title">
            <ShieldCheck size={15} className="mr-1.5 inline text-[var(--ok)]" />
            Secure import library
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Files are checked for corruption, macros, active content, formula injection and unsafe archives before a database record is created.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xlsx,.pdf"
            className="hidden"
            onChange={(event) => {
              upload(event.target.files)
              event.target.value = ''
            }}
          />
          <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {busy ? 'Checking…' : 'Upload validated file'}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Save uploads in">
          <Select className="input" value={folderId} onChange={(event) => selectFolder(event.target.value)}>
            <option value="">Root (no folder)</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>{folder.path}</option>
            ))}
          </Select>
        </Field>
        <Field label="New folder inside">
          <Select className="input" value={parentId} onChange={(event) => setParentId(event.target.value)}>
            <option value="">Root</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>{folder.path}</option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          className="input min-w-0 flex-1"
          value={newFolder}
          onChange={(event) => setNewFolder(event.target.value)}
          placeholder="Custom folder name"
          maxLength={80}
          onKeyDown={(event) => {
            if (event.key === 'Enter') createFolder()
          }}
        />
        <Button variant="ghost" size="sm" onClick={createFolder} disabled={busy || !newFolder.trim()}>
          <FolderPlus size={14} /> Create folder
        </Button>
      </div>

      {selectedFolder && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
          Upload target: <b>{selectedFolder.path}</b> · {fileCount(selectedFolder.id)} file(s)
        </div>
      )}

      {checks && (
        <div className="rounded-xl border border-[rgba(16,185,129,0.35)] bg-[rgba(16,185,129,0.06)] p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-bold text-[var(--ok)]">
            <CheckCircle2 size={14} /> Security checks passed
          </div>
          <ul className="grid grid-cols-1 gap-1 text-[11px] text-[var(--text-muted)] sm:grid-cols-2">
            {checks.map((check) => (
              <li key={check.id} className="flex items-start gap-1.5">
                {check.status === 'pass' ? <CheckCircle2 size={11} className="mt-0.5 shrink-0 text-[var(--ok)]" /> : <AlertTriangle size={11} className="mt-0.5 shrink-0 text-[var(--warn)]" />}
                <span><b className="text-[var(--text)]">{check.label}:</b> {check.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]"><Loader2 size={14} className="animate-spin" /> Loading library…</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Folders</div>
            <div className="space-y-1.5">
              {folders.length === 0 && <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-4 text-xs text-[var(--text-muted)]">No folders yet. Create one above.</div>}
              {folders.map((folder) => (
                <div key={folder.id} className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                  <Folder size={14} className="shrink-0 text-[var(--accent)]" />
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-xs font-semibold" onClick={() => selectFolder(folder.id)}>
                    {folder.path}
                  </button>
                  <span className="text-[10px] text-[var(--text-muted)]">{fileCount(folder.id)}</span>
                  <button type="button" className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--err)]" onClick={() => deleteFolder(folder)} aria-label={`Delete folder ${folder.path}`}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Validated files</div>
            <div className="space-y-1.5">
              {files.length === 0 && <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-4 text-xs text-[var(--text-muted)]">No files saved yet.</div>}
              {files.map((file) => (
                <div key={file.id} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                  <div className="flex items-center gap-2">
                    {file.format === 'pdf' ? <FileText size={14} className="shrink-0 text-[var(--accent)]" /> : <FileSpreadsheet size={14} className="shrink-0 text-[var(--accent)]" />}
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold">{file.name}</span>
                    <span className="badge badge-ok"><ShieldCheck size={10} /> validated</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[var(--text-muted)]">
                    <span>{formatBytes(file.size_bytes)}</span>
                    <span>· {file.row_count.toLocaleString()} rows</span>
                    <span>· {file.format.toUpperCase()}</span>
                    <span>· {folderPath(file.folder_id)}</span>
                    <span title={file.checksum_sha256}>· sha256 {file.checksum_sha256.slice(0, 10)}…</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {onUseFile && (
                      <Button variant="ghost" size="sm" onClick={() => onUseFile(file)}>
                        <ChevronRight size={12} /> Use in import
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => download(file)}>
                      <Download size={12} /> Download
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => deleteFile(file)}>
                      <XCircle size={12} /> Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
