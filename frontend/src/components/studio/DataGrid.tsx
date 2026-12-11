import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, Minimize2, RotateCcw, TableProperties } from 'lucide-react'

export type GridCellKind = 'text' | 'number' | 'date'

export interface DataGridProps {
  columns: string[]
  rows: Array<Record<string, unknown>>
  title?: string
  kindOf?: (column: string) => GridCellKind
  formatCell?: (value: unknown, kind: GridCellKind, column: string) => ReactNode
  maxHeight?: string
  rowNumbers?: boolean
  className?: string
  sortKey?: string | null
  sortDir?: 'asc' | 'desc'
  onSort?: (column: string) => void
  searchable?: boolean
}

const MIN_WIDTH = 88
const MAX_WIDTH = 440
const ROW_NUMBER_WIDTH = 48

function fallbackFormat(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  return String(value)
}

function clampWidth(value: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(value)))
}

function measureWidth(column: string, rows: Array<Record<string, unknown>>, kind: GridCellKind): number {
  const header = column.length * 8.4 + 34
  const samples = rows.slice(0, 60).map((row) => {
    const value = row[column]
    if (value === null || value === undefined) return 0
    const text = fallbackFormat(value)
    return Math.min(58, text.length) * (kind === 'number' ? 7.6 : 7.1) + 28
  })
  const content = samples.length ? Math.max(...samples) : 0
  const base = kind === 'number' ? 112 : kind === 'date' ? 132 : 148
  return clampWidth(Math.max(base, header, content))
}

function defaultWidths(columns: string[], rows: Array<Record<string, unknown>>, kindOf: (column: string) => GridCellKind): Record<string, number> {
  return Object.fromEntries(columns.map((column) => [column, measureWidth(column, rows, kindOf(column))]))
}

export default function DataGrid({
  columns,
  rows,
  title = 'Table',
  kindOf = () => 'text',
  formatCell,
  maxHeight = '30rem',
  rowNumbers = true,
  className = '',
  sortKey = null,
  sortDir = 'asc',
  onSort,
  searchable = true,
}: DataGridProps) {
  const columnsKey = columns.join('\u0000')
  const defaults = useMemo(() => defaultWidths(columns, rows, kindOf), [columns, rows, kindOf])
  const [widths, setWidths] = useState<Record<string, number>>(defaults)
  const [fullscreen, setFullscreen] = useState(false)
  const [localSortKey, setLocalSortKey] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [localSortDir, setLocalSortDir] = useState<'asc' | 'desc'>('asc')
  const resizing = useRef<{ column: string; startX: number; startWidth: number } | null>(null)
  const measuredColumns = useRef(columnsKey)

  useEffect(() => {
    if (measuredColumns.current === columnsKey) return
    measuredColumns.current = columnsKey
    setWidths(defaultWidths(columns, rows, kindOf))
  }, [columnsKey, columns, rows, kindOf])

  useEffect(() => {
    if (!fullscreen) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [fullscreen])

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const current = resizing.current
      if (!current) return
      const next = clampWidth(current.startWidth + event.clientX - current.startX)
      setWidths((previous) => previous[current.column] === next ? previous : { ...previous, [current.column]: next })
    }
    const onUp = () => { resizing.current = null }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const startResize = useCallback((column: string, event: React.PointerEvent<HTMLSpanElement>) => {
    event.preventDefault()
    event.stopPropagation()
    resizing.current = { column, startX: event.clientX, startWidth: widths[column] ?? 160 }
    document.body.classList.add('studio-grid-resizing')
    const clear = () => document.body.classList.remove('studio-grid-resizing')
    window.addEventListener('pointerup', clear, { once: true })
  }, [widths])

  const activeSortKey = onSort ? sortKey : localSortKey
  const activeSortDir = onSort ? sortDir : localSortDir
  const searchedRows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((row) => columns.some((column) => String(row[column] ?? '').toLowerCase().includes(needle)))
  }, [columns, query, rows])

  const visibleRows = useMemo(() => {
    if (onSort || !localSortKey || !columns.includes(localSortKey)) return searchedRows
    const direction = localSortDir === 'asc' ? 1 : -1
    return [...searchedRows].sort((left, right) => {
      const a = left[localSortKey]
      const b = right[localSortKey]
      if (a == null || a === '') return 1
      if (b == null || b === '') return -1
      const an = Number(a)
      const bn = Number(b)
      if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * direction
      return String(a).localeCompare(String(b), undefined, { numeric: true }) * direction
    })
  }, [columns, localSortDir, localSortKey, onSort, searchedRows])

  const toggleLocalSort = (column: string) => {
    if (localSortKey === column) setLocalSortDir((current) => current === 'asc' ? 'desc' : 'asc')
    else {
      setLocalSortKey(column)
      setLocalSortDir('asc')
    }
  }

  const fitColumns = () => setWidths(defaultWidths(columns, rows, kindOf))
  const totalWidth = columns.reduce((sum, column) => sum + (widths[column] ?? 160), 0) + (rowNumbers ? ROW_NUMBER_WIDTH : 0)

  const table = (
    <div className="studio-grid-scroll" style={fullscreen ? undefined : { maxHeight }}>
      <table className="studio-grid-table" style={{ width: totalWidth, minWidth: '100%' }} aria-label={title}>
        <colgroup>
          {rowNumbers ? <col style={{ width: ROW_NUMBER_WIDTH }} /> : null}
          {columns.map((column) => <col key={column} style={{ width: widths[column] ?? 160 }} />)}
        </colgroup>
        <thead>
          <tr>
            {rowNumbers ? <th className="studio-grid-rownum">#</th> : null}
            {columns.map((column) => (
              <th key={column} className={`studio-grid-head studio-grid-${kindOf(column)}`} title={column}>
                <button
                  type="button"
                  className="studio-grid-head-label is-sortable"
                  onClick={() => (onSort ?? toggleLocalSort)(column)}
                >
                  {column}
                  {activeSortKey === column ? <span className="studio-grid-sort">{activeSortDir === 'asc' ? '↑' : '↓'}</span> : null}
                </button>
                <span
                  className="studio-grid-resize"
                  role="separator"
                  aria-label={`Resize ${column}`}
                  onPointerDown={(event) => startResize(column, event)}
                  onDoubleClick={fitColumns}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visibleRows.length === 0 ? (
            <tr>
              <td className="studio-grid-empty" colSpan={columns.length + (rowNumbers ? 1 : 0)}>No rows in view</td>
            </tr>
          ) : visibleRows.map((row, index) => (
            <tr key={index}>
              {rowNumbers ? <td className="studio-grid-rownum">{index + 1}</td> : null}
              {columns.map((column) => {
                const kind = kindOf(column)
                const raw = row[column]
                const content = formatCell ? formatCell(raw, kind, column) : fallbackFormat(raw)
                return (
                  <td key={column} className={`studio-grid-cell studio-grid-${kind}`} title={fallbackFormat(raw)}>
                    {content}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  const toolbar = (fullscreenMode: boolean) => (
    <div className="studio-grid-toolbar">
      <div className="studio-grid-meta">
        <TableProperties size={14} />
        <span className="studio-grid-title">{title}</span>
        <span className="studio-grid-count">{visibleRows.length.toLocaleString()} rows · {columns.length} columns</span>
      </div>
      <div className="studio-grid-actions">
        {searchable ? (
          <input
            className="studio-grid-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter rows…"
            aria-label={`Filter ${title}`}
          />
        ) : null}
        <button type="button" className="btn btn-ghost btn-sm" onClick={fitColumns} title="Fit all columns">
          <RotateCcw size={13} /> Fit
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setFullscreen((value) => !value)}
          title={fullscreenMode ? 'Exit full screen' : 'Full screen'}
          aria-label={fullscreenMode ? 'Exit full screen' : 'Full screen'}
        >
          {fullscreenMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
    </div>
  )

  return (
    <div className={`studio-grid ${className}`}>
      {toolbar(false)}
      {table}
      {fullscreen ? createPortal(
        <div className="studio-grid-overlay" role="dialog" aria-modal="true" aria-label={`${title} full screen`}>
          <div className="studio-grid-modal">
            {toolbar(true)}
            {table}
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
