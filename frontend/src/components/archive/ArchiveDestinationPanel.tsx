import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ChevronLeft,
  Download,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Server,
  X,
} from 'lucide-react'
import Button from '../ui/Button'
import { Field, Select } from '../ui/Field'
import { useToast } from '../ui/Toast'
import {
  browseArchive,
  createArchiveFolder,
  fetchArchiveConfig,
  fetchArchiveFile,
  type ArchiveBrowseResult,
  type ArchiveConfig,
  type ArchiveSelection,
} from '../../lib/archive'
import { buildArchiveFileName } from '../../lib/archiveNaming'

interface Props {
  value: ArchiveSelection
  onChange: (next: ArchiveSelection) => void
  files?: File[]
  fileNameHint?: string
  compact?: boolean
  localOnly?: boolean
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function pathSegments(path: string): Array<{ label: string; path: string }> {
  const parts = path.split('/').filter(Boolean)
  return parts.map((label, index) => ({ label, path: parts.slice(0, index + 1).join('/') }))
}

export default function ArchiveDestinationPanel({ value, onChange, files = [], fileNameHint, compact = false, localOnly = false }: Props) {
  const toast = useToast()
  const [config, setConfig] = useState<ArchiveConfig | null>(null)
  const [browseOpen, setBrowseOpen] = useState(false)
  const [browsePath, setBrowsePath] = useState(value.folderPath)
  const [browse, setBrowse] = useState<ArchiveBrowseResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [newFolder, setNewFolder] = useState('')
  const [error, setError] = useState('')
  const [filePreview, setFilePreview] = useState<{ name: string; url: string; type: string; text?: string } | null>(null)

  const preview = useMemo(
    () => buildArchiveFileName(value.meta, files[0]?.name ?? fileNameHint ?? '.pdf'),
    [value.meta, files, fileNameHint],
  )

  useEffect(() => {
    if (localOnly || !value.enabled) return
    let active = true
    fetchArchiveConfig()
      .then((next) => {
        if (active) setConfig(next)
      })
      .catch((e: Error) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [localOnly, value.enabled])

  const load = async (path: string) => {
    setLoading(true)
    setError('')
    try {
      setBrowse(await browseArchive(path))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const toggleBrowse = () => {
    const next = !browseOpen
    setBrowseOpen(next)
    if (next) {
      setBrowsePath(value.folderPath)
      void load(value.folderPath)
    }
  }

  const openFolder = (path: string) => {
    setBrowsePath(path)
    void load(path)
  }

  const chooseFolder = () => {
    onChange({ ...value, folderPath: browse?.path ?? browsePath })
    setBrowseOpen(false)
    toast.success('Archive folder selected', browse?.path || 'Root')
  }

  const addFolder = async () => {
    if (!newFolder.trim() || config?.canSave === false) return
    setBusy(true)
    try {
      const folder = await createArchiveFolder(browsePath, newFolder.trim())
      setNewFolder('')
      toast.success('Archive folder created', folder.path)
      await load(browsePath)
    } catch (e) {
      toast.error('Could not create archive folder', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const previewFile = async (path: string, name: string) => {
    try {
      const blob = await fetchArchiveFile(path)
      const safeBlob = blob.type.startsWith('text/html') ? new Blob([await blob.text()], { type: 'text/plain; charset=utf-8' }) : blob
      const text = safeBlob.type.startsWith('text/') || safeBlob.type === 'application/json' ? await safeBlob.text() : undefined
      setFilePreview({ name, url: URL.createObjectURL(safeBlob), type: safeBlob.type, text })
    } catch (e) {
      toast.error('Could not preview archive file', (e as Error).message)
    }
  }

  useEffect(() => () => {
    if (filePreview) URL.revokeObjectURL(filePreview.url)
  }, [filePreview])

  const updateMeta = (patch: Partial<ArchiveSelection['meta']>) => {
    onChange({ ...value, meta: { ...value.meta, ...patch } })
  }

  return (
    <div className={`rounded-2xl border border-[var(--border)] bg-[var(--surface)]/45 ${compact ? 'p-3' : 'p-4'}`}>
      {localOnly ? (
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
            <HardDrive size={14} />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-bold">Name for the local copy</span>
            <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
              The original file is downloaded to this device. Nothing is uploaded to the server.
            </span>
          </span>
        </div>
      ) : (
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            className="mt-0.5 accent-[var(--accent)]"
            checked={value.enabled}
            onChange={(event) => onChange({ ...value, enabled: event.target.checked })}
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-bold">
              <Server size={14} className="text-[var(--accent)]" />
              Save source files to the record-keeping archive
            </span>
            <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
              {config ? `${config.rootLabel} · server folder` : 'Remote server folder configured by the administrator.'}
            </span>
          </span>
        </label>
      )}

      {(localOnly || value.enabled) && (
        <div className="mt-3 space-y-3">
          {!localOnly && (
          <>
          <div className="flex flex-wrap items-end justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[0.62rem] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <HardDrive size={11} /> Selected folder
              </div>
              <div className="mt-0.5 truncate text-sm font-bold" title={value.folderPath || 'Root'}>
                {value.folderPath || 'Root'}
              </div>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={toggleBrowse}>
              <Folder size={13} /> {browseOpen ? 'Close browser' : 'Browse folders'}
            </Button>
          </div>

          {browseOpen && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
                  <button type="button" className="font-semibold text-[var(--accent)]" onClick={() => openFolder('')}>
                    {browse?.rootLabel ?? config?.rootLabel ?? 'Archive root'}
                  </button>
                  {pathSegments(browsePath).map((segment) => (
                    <span key={segment.path} className="flex items-center gap-1">
                      <span className="text-[var(--text-muted)]">/</span>
                      <button type="button" className="font-semibold" onClick={() => openFolder(segment.path)}>
                        {segment.label}
                      </button>
                    </span>
                  ))}
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => load(browsePath)} disabled={loading}>
                  {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Refresh
                </Button>
              </div>

              {browse?.parentPath !== null && browse?.parentPath !== undefined && (
                <button
                  type="button"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)]"
                  onClick={() => openFolder(browse.parentPath ?? '')}
                >
                  <ChevronLeft size={12} /> Up one level
                </button>
              )}

              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  {browse?.folders.length ? (
                    browse.folders.map((folder) => (
                      <button
                        key={folder.path}
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-left text-xs hover:border-[var(--accent)]"
                        onClick={() => openFolder(folder.path)}
                      >
                        <Folder size={13} className="shrink-0 text-[var(--accent)]" />
                        <span className="truncate font-semibold">{folder.name}</span>
                      </button>
                    ))
                  ) : (
                    <div className="rounded-lg border border-dashed border-[var(--border)] px-2.5 py-2 text-[0.68rem] text-[var(--text-muted)]">
                      No subfolders here.
                    </div>
                  )}
                </div>
                <div className="space-y-1">
                  {browse?.files.length ? (
                    browse.files.map((file) => (
                      <button
                        key={file.path}
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-left text-xs hover:border-[var(--accent)]"
                        onClick={() => previewFile(file.path, file.name)}
                        title="Preview file"
                      >
                        <FileText size={13} className="shrink-0 text-[var(--accent)]" />
                        <span className="min-w-0 flex-1 truncate">{file.name}</span>
                        <span className="shrink-0 text-[0.62rem] text-[var(--text-muted)]">{formatBytes(file.sizeBytes)}</span>
                      </button>
                    ))
                  ) : (
                    <div className="rounded-lg border border-dashed border-[var(--border)] px-2.5 py-2 text-[0.68rem] text-[var(--text-muted)]">
                      No files in this folder yet.
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  className="input min-w-0 flex-1 text-xs"
                  value={newFolder}
                  onChange={(event) => setNewFolder(event.target.value)}
                  placeholder="New folder inside this folder"
                  maxLength={80}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') addFolder()
                  }}
                />
                <Button type="button" variant="ghost" size="sm" onClick={addFolder} disabled={busy || !newFolder.trim() || config?.canSave === false}>
                  <FolderPlus size={13} /> Create
                </Button>
                <Button type="button" variant="primary" size="sm" onClick={chooseFolder}>
                  Use this folder
                </Button>
              </div>
            </div>
          )}
          </>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Field label="Record type">
              <Select
                className="input"
                value={value.meta.recordType}
                onChange={(event) => updateMeta({ recordType: event.target.value as ArchiveSelection['meta']['recordType'] })}
              >
                <option value="invoice">Invoice</option>
                <option value="report">Report</option>
                <option value="summary">Summary</option>
                <option value="contract">Contract</option>
                <option value="vendor">Vendor</option>
                <option value="other">Other</option>
              </Select>
            </Field>
            <Field label="Entry date">
              <input
                className="input"
                type="date"
                value={value.meta.entryDate ?? ''}
                onChange={(event) => updateMeta({ entryDate: event.target.value })}
              />
            </Field>
            <Field label="Serial number">
              <input
                className="input"
                value={value.meta.serialNo ?? ''}
                onChange={(event) => updateMeta({ serialNo: event.target.value })}
                placeholder="e.g. 010-26"
              />
            </Field>
            <Field label="Invoice number">
              <input
                className="input"
                value={value.meta.invoiceNo ?? ''}
                onChange={(event) => updateMeta({ invoiceNo: event.target.value })}
                placeholder="e.g. AM-2026-6001"
              />
            </Field>
            <Field label="Report number">
              <input
                className="input"
                value={value.meta.reportNo ?? ''}
                onChange={(event) => updateMeta({ reportNo: event.target.value })}
                placeholder="e.g. RPT-001"
              />
            </Field>
            <div className="flex flex-col justify-end rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
              <span className="flex items-center gap-1 text-[0.62rem] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <Archive size={11} /> Auto file name
              </span>
              <span className="mt-1 break-all text-xs font-semibold" title={preview}>{preview}</span>
            </div>
          </div>

          {error && <div className="rounded-lg bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] px-3 py-2 text-xs text-[var(--danger)]">{error}</div>}
        </div>
      )}

      {filePreview && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 p-4" onClick={() => setFilePreview(null)}>
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2.5">
              <div className="min-w-0 truncate text-sm font-bold">{filePreview.name}</div>
              <div className="flex shrink-0 items-center gap-1">
                <a className="btn btn-ghost btn-sm" href={filePreview.url} download={filePreview.name}>
                  <Download size={13} /> Download
                </a>
                <Button type="button" variant="ghost" size="sm" onClick={() => setFilePreview(null)} aria-label="Close preview">
                  <X size={14} />
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-[var(--bg)] p-3">
              {filePreview.type.startsWith('image/') ? (
                <img src={filePreview.url} alt={filePreview.name} className="mx-auto max-h-[75vh] object-contain" />
              ) : filePreview.type === 'application/pdf' ? (
                <iframe title={filePreview.name} src={filePreview.url} className="h-[75vh] w-full rounded-lg border border-[var(--border)]" />
              ) : filePreview.text !== undefined ? (
                <pre className="whitespace-pre-wrap break-words text-xs text-[var(--text-dim)]">{filePreview.text}</pre>
              ) : (
                <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                  This file type cannot be previewed in the browser. Use Download to open it.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
