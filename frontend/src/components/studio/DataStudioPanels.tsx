import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  Calculator, Check, GitCompareArrows, Lightbulb, Play, Plus, Save, Sigma, Sparkle, TableProperties,
} from 'lucide-react'
import GlassCard from '../ui/GlassCard'
import Button from '../ui/Button'
import EmptyState from '../ui/EmptyState'
import { Field, Select } from '../ui/Field'
import { displayCell } from '../../lib/powerGraphEngine'
import { FORMULA_FUNCTIONS, validateFormula, type FormulaColumnDef } from '../../lib/formulaEngine'
import type { FileProfile } from '../../lib/deltaEngine'
import type { ComparePair, JoinMatchMode, JoinParent, JoinResult, JoinType, PivotAgg, PivotResult, StudioIntelligence } from '../../lib/dataStudioEngine'
import type { PowerGroup } from '../../lib/powerGraphEngine'
import { matrixForGroup, reshapeMatrix, type TableShape } from '../../lib/tableShape'
import DataGrid from './DataGrid'

export interface StudioTableOption {
  id: string
  label: string
  rows: Array<Record<string, unknown>>
  columns: string[]
}

interface FormulaFieldProps {
  value: string
  onChange: (value: string) => void
  columns: string[]
  placeholder?: string
  multiline?: boolean
  className?: string
}

function FormulaField({ value, onChange, columns, placeholder, multiline = false, className = '' }: FormulaFieldProps) {
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const options = useMemo(() => {
    const needle = query.toLowerCase()
    return columns.filter((column) => column.toLowerCase().includes(needle)).slice(0, 10)
  }, [columns, query])

  const sync = (element: HTMLInputElement | HTMLTextAreaElement) => {
    const cursor = element.selectionStart ?? element.value.length
    const before = element.value.slice(0, cursor)
    const match = before.match(/\[([^[\]]*)$/)
    if (match) {
      setQuery(match[1] ?? '')
      setActive(0)
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  const insert = (column: string) => {
    const element = ref.current
    const cursor = element?.selectionStart ?? value.length
    const before = value.slice(0, cursor)
    const after = value.slice(cursor)
    const start = before.lastIndexOf('[')
    const next = start >= 0 ? `${before.slice(0, start)}[${column}]${after}` : `${value}[${column}]`
    onChange(next)
    setOpen(false)
    requestAnimationFrame(() => {
      const position = (start >= 0 ? start : value.length) + column.length + 2
      element?.focus()
      element?.setSelectionRange(position, position)
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!open || options.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((current) => (current + 1) % options.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((current) => (current - 1 + options.length) % options.length)
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      insert(options[active] ?? options[0]!)
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  const setElement = (element: HTMLInputElement | HTMLTextAreaElement | null) => { ref.current = element }

  const shared = {
    ref: setElement,
    value,
    placeholder,
    className: `input font-mono text-xs ${className}`,
    onKeyDown,
    onBlur: () => window.setTimeout(() => setOpen(false), 120),
    onKeyUp: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => sync(event.currentTarget),
    onClick: (event: React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>) => sync(event.currentTarget),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(event.target.value)
      sync(event.target)
    },
  }

  return (
    <div className="formula-field">
      {multiline ? <textarea {...shared} className={`${shared.className} min-h-20`} /> : <input {...shared} />}
      {open ? (
        <div className="formula-suggest" role="listbox" aria-label="Column suggestions">
          <div className="formula-suggest-head">Insert column <kbd>[</kbd></div>
          {options.length === 0 ? <div className="formula-suggest-empty">No matching column</div> : options.map((column, index) => (
            <button
              key={column}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`formula-suggest-item ${index === active ? 'active' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(column)}
            >
              <span className="truncate">{column}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

interface TableShapeEditorProps {
  group: PowerGroup
  onApply: (shape: TableShape) => void
}

export function TableShapeEditor({ group, onApply }: TableShapeEditorProps) {
  const raw = useMemo(
    () => group.rawRows?.length ? group.rawRows : matrixForGroup(group.rows, group.columns, group.shape ?? group.defaultShape),
    [group],
  )
  const initial = group.shape ?? group.defaultShape ?? { headerRow: 0, dataStart: 1, startColumn: 0 }
  const [headerRow, setHeaderRow] = useState(initial.headerRow === null ? 0 : initial.headerRow + 1)
  const [dataStart, setDataStart] = useState(initial.dataStart + 1)
  const [startColumn, setStartColumn] = useState(initial.startColumn + 1)
  const [transpose, setTranspose] = useState(Boolean(initial.transpose))

  const draft: TableShape = {
    headerRow: headerRow > 0 ? headerRow - 1 : null,
    dataStart: Math.max(0, dataStart - 1),
    startColumn: Math.max(0, startColumn - 1),
    transpose,
  }
  const preview = reshapeMatrix(raw, draft, group.columns)
  const rowOptions = raw.slice(0, 16)

  return (
    <details className="table-shape">
      <summary>
        <span>Table shape</span>
        <span className="table-shape-meta">{group.columns.length} cols · {group.rows.length} rows</span>
      </summary>
      <div className="table-shape-body">
        <p className="text-[11px] text-[var(--text-muted)]">
          Choose the row that holds the headers and where data begins. This works on extracted tables before any join, pivot or chart.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Header row">
            <Select value={headerRow} onChange={(event) => {
              const next = Number(event.target.value)
              setHeaderRow(next)
              if (next > 0 && dataStart <= next) setDataStart(next + 1)
            }}>
              <option value={0}>No header · generic names</option>
              {rowOptions.map((row, index) => (
                <option key={index} value={index + 1}>
                  Row {index + 1}: {row.slice(0, 3).map((cell) => String(cell ?? '').trim() || '·').join(' | ').slice(0, 52)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Data starts at row">
            <input className="input" type="number" min={1} max={Math.max(1, raw.length)} value={dataStart} onChange={(event) => setDataStart(Math.max(1, Number(event.target.value) || 1))} />
          </Field>
          <Field label="First column">
            <input className="input" type="number" min={1} max={Math.max(1, raw[0]?.length ?? 1)} value={startColumn} onChange={(event) => setStartColumn(Math.max(1, Number(event.target.value) || 1))} />
          </Field>
          <label className="flex items-end gap-2 pb-1 text-xs">
            <input type="checkbox" checked={transpose} onChange={(event) => setTranspose(event.target.checked)} />
            Transpose rows and columns
          </label>
        </div>
        <div className="shape-preview">
          <div className="shape-preview-head">Preview · {preview.rows.length.toLocaleString()} data rows</div>
          <div className="table-scroll">
            <table className="data-table text-[11px]">
              <thead><tr>{preview.columns.slice(0, 8).map((column) => <th key={column}>{column}</th>)}</tr></thead>
              <tbody>{preview.rows.slice(0, 3).map((row, index) => <tr key={index}>{preview.columns.slice(0, 8).map((column) => <td key={column}>{displayCell(row[column], 'text', column)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onApply(draft)}>Apply shape</Button>
          <Button variant="ghost" size="sm" onClick={() => {
            const reset = group.defaultShape ?? { headerRow: 0, dataStart: 1, startColumn: 0 }
            setHeaderRow(reset.headerRow === null ? 0 : reset.headerRow + 1)
            setDataStart(reset.dataStart + 1)
            setStartColumn(reset.startColumn + 1)
            setTranspose(Boolean(reset.transpose))
            onApply(reset)
          }}>Reset</Button>
        </div>
      </div>
    </details>
  )
}

interface OverviewProps {
  sourceCount: number
  rowCount: number
  columnCount: number
  formulaCount: number
  intelligence: StudioIntelligence
  sources: Array<{ id: string; fileName: string; format: string; groups: Array<{ name: string; rowCount: number }> }>
  onSuggestion: (suggestion: string) => void
  onFormula: () => void
}

export function StudioOverview({ sourceCount, rowCount, columnCount, formulaCount, intelligence, sources, onSuggestion, onFormula }: OverviewProps) {
  return (
    <div className="space-y-4">
      <GlassCard className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold">What is in this workspace</div>
            <div className="text-[11px] text-[var(--text-muted)]">{sourceCount} source(s) · {rowCount.toLocaleString()} rows · {columnCount} columns · {formulaCount} calculated column(s)</div>
          </div>
          <Button variant="ghost" size="sm" onClick={onFormula}><Calculator size={14} /> Add formula</Button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {intelligence.insights.map((insight) => (
            <div key={insight.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">{insight.label}</div>
              <div className="mt-1 truncate text-lg font-black tabular-nums">{insight.value}</div>
              {insight.detail ? <div className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">{insight.detail}</div> : null}
            </div>
          ))}
        </div>
      </GlassCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard className="p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold"><Lightbulb size={15} className="text-[var(--accent)]" /> Smart next steps</div>
          <div className="flex flex-wrap gap-2">
            {intelligence.suggestions.map((suggestion) => (
              <button key={suggestion} type="button" className="chip" onClick={() => onSuggestion(suggestion)}>{suggestion}</button>
            ))}
          </div>
        </GlassCard>
        <GlassCard className="p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold"><Sparkle size={15} className="text-[var(--accent)]" /> Extracted artifacts</div>
          <div className="max-h-64 space-y-1.5 overflow-auto">
            {sources.map((source) => (
              <div key={source.id} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{source.fileName}</span>
                  <span className="shrink-0 text-[var(--text-muted)]">{source.format.toUpperCase()}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {source.groups.map((group) => <span key={group.name} className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">{group.name} · {group.rowCount}</span>)}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  )
}

interface FormulaProps {
  columns: string[]
  formulas: FormulaColumnDef[]
  errors: Array<{ column: string; row: number; message: string }>
  name: string
  setName: (value: string) => void
  text: string
  setText: (value: string) => void
  format: FormulaColumnDef['format']
  setFormat: (value: FormulaColumnDef['format']) => void
  onAdd: () => void
  onRemove: (id: string) => void
  filter: string
  setFilter: (value: string) => void
  filterActive: boolean
  setFilterActive: (value: boolean) => void
  filterError: string
  visibleRows: number
}

export function StudioFormulas(props: FormulaProps) {
  const validation = props.text.trim() ? validateFormula(props.text, props.columns) : null
  return (
    <div className="space-y-4">
      <GlassCard className="p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold"><Calculator size={15} className="text-[var(--accent)]" /> Calculated columns</div>
        <div className="grid gap-3 md:grid-cols-[1fr_160px]">
          <Field label="Column name"><input className="input" value={props.name} onChange={(e) => props.setName(e.target.value)} placeholder="e.g. Gross amount" /></Field>
          <Field label="Format">
            <Select value={props.format} onChange={(e) => props.setFormat(e.target.value as FormulaColumnDef['format'])}>
              <option value="auto">Auto</option><option value="number">Number</option><option value="percent">Percent</option><option value="text">Text</option><option value="date">Date</option>
            </Select>
          </Field>
        </div>
        <Field label="Excel-style formula">
          <FormulaField value={props.text} onChange={props.setText} columns={props.columns} placeholder="=ROUND([Amount] * 1.1, 2)" multiline />
          <div className="mt-1 text-[10px] text-[var(--text-muted)]">Type <kbd>[</kbd> to pick a column. Arrow keys and Enter insert the highlighted name.</div>
        </Field>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button onClick={props.onAdd}><Save size={14} /> Add calculated column</Button>
          <Button variant="ghost" onClick={() => { props.setFilter(props.text); props.setFilterActive(Boolean(props.text.trim())) }}><Play size={14} /> Use as row filter</Button>
          {validation?.ok ? <span className="text-[11px] font-semibold text-[var(--ok)]"><Check size={12} /> Valid formula</span> : null}
          {validation && !validation.ok ? <span className="text-[11px] font-semibold text-[var(--danger)]">{validation.error}</span> : null}
        </div>
        {validation?.unknown.length ? <div className="mt-2 text-[11px] text-[var(--warn)]">Unknown column(s): {validation.unknown.join(', ')}</div> : null}
        <div className="mt-4">
          <div className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Function palette · click to insert</div>
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-auto">
            {FORMULA_FUNCTIONS.map((fn) => (
              <button key={fn.name} type="button" className="chip" title={`${fn.signature} — ${fn.description}`} onClick={() => props.setText(props.text ? `${props.text} ${fn.signature}` : `=${fn.signature}`)}>{fn.name}</button>
            ))}
          </div>
        </div>
      </GlassCard>

      <GlassCard className="p-4">
        <div className="mb-2 text-sm font-bold">Saved calculated columns</div>
        {props.formulas.length === 0 ? <p className="text-xs text-[var(--text-muted)]">No calculated columns yet. Add one above, then it appears in the table, charts, pivots and exports.</p> : (
          <div className="space-y-2">
            {props.formulas.map((formula) => (
              <div key={formula.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                <span className="font-semibold">{formula.name}</span>
                <code className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">{formula.formula}</code>
                <button type="button" className="chip" onClick={() => { props.setName(formula.name); props.setText(formula.formula); props.setFormat(formula.format ?? 'auto') }}>Edit</button>
                <button type="button" className="chip text-[var(--danger)]" onClick={() => props.onRemove(formula.id)}>Remove</button>
              </div>
            ))}
          </div>
        )}
        {props.errors.length > 0 ? <div className="mt-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/5 p-2 text-[11px] text-[var(--danger)]">{props.errors.slice(0, 6).map((error) => `${error.column} row ${error.row}: ${error.message}`).join(' · ')}</div> : null}
      </GlassCard>

      <GlassCard className="p-4">
        <div className="mb-2 text-sm font-bold">Formula row filter</div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[240px] flex-1">
            <FormulaField value={props.filter} onChange={props.setFilter} columns={props.columns} placeholder='e.g. AND([Amount] > 100000, [Status] = "Paid")' />
          </div>
          <Button variant={props.filterActive ? 'primary' : 'ghost'} onClick={() => props.setFilterActive(!props.filterActive)}><span className="text-[10px] font-black">fx</span> {props.filterActive ? 'Filter active' : 'Apply filter'}</Button>
          <span className="text-[11px] text-[var(--text-muted)]">{props.visibleRows.toLocaleString()} row(s) visible</span>
        </div>
        {props.filterError ? <div className="mt-2 text-[11px] text-[var(--danger)]">{props.filterError}</div> : null}
      </GlassCard>
    </div>
  )
}

interface CompareProps {
  tables: StudioTableOption[]
  leftId: string
  setLeftId: (value: string) => void
  rightId: string
  setRightId: (value: string) => void
  leftKey: string
  setLeftKey: (value: string) => void
  rightKey: string
  setRightKey: (value: string) => void
  joinType: JoinType
  setJoinType: (value: JoinType) => void
  parentSide: JoinParent
  setParentSide: (value: JoinParent) => void
  matchMode: JoinMatchMode
  setMatchMode: (value: JoinMatchMode) => void
  tolerance: string
  setTolerance: (value: string) => void
  pairs: ComparePair[]
  setPairs: (value: ComparePair[]) => void
  onAutoMap: () => void
  result: JoinResult | null
  onBuild: () => void
  onCommit: () => void
}

export function StudioCompare(props: CompareProps) {
  const left = props.tables.find((table) => table.id === props.leftId)
  const right = props.tables.find((table) => table.id === props.rightId)
  const leftColumns = (left?.columns ?? []).filter((column) => column !== props.leftKey)
  const rightColumns = (right?.columns ?? []).filter((column) => column !== props.rightKey)
  const parentLabel = props.parentSide === 'left' ? 'Left table' : 'Right table'
  const matchLabel = props.parentSide === 'left' ? 'Right table' : 'Left table'

  const updatePair = (index: number, next: ComparePair) => {
    props.setPairs(props.pairs.map((pair, position) => position === index ? next : pair))
  }
  const addPair = () => {
    const usedLeft = new Set(props.pairs.map((pair) => pair.left))
    const usedRight = new Set(props.pairs.map((pair) => pair.right))
    const nextLeft = leftColumns.find((column) => !usedLeft.has(column)) ?? leftColumns[0] ?? ''
    const nextRight = rightColumns.find((column) => !usedRight.has(column)) ?? rightColumns[0] ?? ''
    props.setPairs([...props.pairs, { left: nextLeft, right: nextRight }])
  }

  return (
    <div className="space-y-4">
      <GlassCard className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold"><GitCompareArrows size={15} className="text-[var(--accent)]" /> Compare any two tables</div>
          <span className="text-[11px] text-[var(--text-muted)]">Different headers, order and row counts are fine</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Field label="Left table"><Select value={props.leftId} onChange={(e) => props.setLeftId(e.target.value)}>{props.tables.map((table) => <option key={table.id} value={table.id}>{table.label}</option>)}</Select></Field>
          <Field label="Right table"><Select value={props.rightId} onChange={(e) => props.setRightId(e.target.value)}>{props.tables.map((table) => <option key={table.id} value={table.id}>{table.label}</option>)}</Select></Field>
          <Field label="Parent / main table">
            <Select value={props.parentSide} onChange={(e) => props.setParentSide(e.target.value as JoinParent)}>
              <option value="left">Left · {left?.label ?? '—'}</option>
              <option value="right">Right · {right?.label ?? '—'}</option>
            </Select>
          </Field>
          <Field label="Parent key"><Select value={props.leftKey} onChange={(e) => props.setLeftKey(e.target.value)}>{(left?.columns ?? []).map((column) => <option key={column} value={column}>{column}</option>)}</Select></Field>
          <Field label="Match key"><Select value={props.rightKey} onChange={(e) => props.setRightKey(e.target.value)}>{(right?.columns ?? []).map((column) => <option key={column} value={column}>{column}</option>)}</Select></Field>
          <Field label="Keep rows">
            <Select value={props.joinType} onChange={(e) => props.setJoinType(e.target.value as JoinType)}>
              <option value="full">Both sides · full outer</option>
              <option value="left">Parent + matches</option>
              <option value="inner">Only matched rows</option>
            </Select>
          </Field>
          <Field label="Key matching">
            <Select value={props.matchMode} onChange={(e) => props.setMatchMode(e.target.value as JoinMatchMode)}>
              <option value="smart">Smart · ignore case, spaces and punctuation</option>
              <option value="exact">Exact text · trim and case-fold only</option>
            </Select>
          </Field>
          <Field label="Numeric tolerance">
            <input className="input" inputMode="decimal" value={props.tolerance} onChange={(e) => props.setTolerance(e.target.value)} placeholder="0" />
          </Field>
          <div className="flex items-end pb-1 text-[11px] text-[var(--text-muted)]">
            Parent rows are kept in their original order. Column names and order do not need to match.
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Column mapping</div>
              <div className="text-[11px] text-[var(--text-muted)]">Map differently named columns. {parentLabel} is the parent; {matchLabel} supplies the match.</div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="ghost" size="sm" onClick={props.onAutoMap}>Auto-map by name</Button>
              <Button variant="ghost" size="sm" onClick={addPair} disabled={leftColumns.length === 0 || rightColumns.length === 0}><Plus size={13} /> Add mapping</Button>
            </div>
          </div>
          {props.pairs.length === 0 ? (
            <p className="text-[11px] text-[var(--text-muted)]">No value columns mapped yet. The comparison will match keys only. Add a mapping to compare values and produce deltas.</p>
          ) : (
            <div className="space-y-2">
              {props.pairs.map((pair, index) => (
                <div key={`${index}-${pair.left}-${pair.right}`} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-center">
                  <Select value={pair.left} onChange={(e) => updatePair(index, { ...pair, left: e.target.value })}>
                    {leftColumns.map((column) => <option key={column} value={column}>{column}</option>)}
                  </Select>
                  <span className="text-center text-xs font-bold text-[var(--text-muted)]">↔</span>
                  <Select value={pair.right} onChange={(e) => updatePair(index, { ...pair, right: e.target.value })}>
                    {rightColumns.map((column) => <option key={column} value={column}>{column}</option>)}
                  </Select>
                  <button type="button" className="chip text-[var(--danger)]" onClick={() => props.setPairs(props.pairs.filter((_, position) => position !== index))} aria-label="Remove mapping">Remove</button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={props.onBuild}><GitCompareArrows size={14} /> Build comparison</Button>
          <Button variant="ghost" onClick={props.onCommit} disabled={!props.result}><Plus size={14} /> Add result as table</Button>
        </div>
      </GlassCard>
      {props.result ? (
        <GlassCard className="overflow-hidden p-4">
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full border border-[var(--border)] px-2 py-1">Matched <b>{props.result.summary.matched}</b></span>
            <span className="rounded-full border border-[var(--border)] px-2 py-1">Parent only <b>{props.result.summary.parentOnly}</b></span>
            <span className="rounded-full border border-[var(--border)] px-2 py-1">Match only <b>{props.result.summary.matchOnly}</b></span>
            <span className="rounded-full border border-[var(--border)] px-2 py-1">Output <b>{props.result.summary.outputRows}</b></span>
            <span className="rounded-full border border-[var(--border)] px-2 py-1">Key <b>{props.result.summary.key}</b></span>
          </div>
          <DataGrid
            title="Comparison result"
            columns={props.result.columns}
            rows={props.result.rows.slice(0, 500)}
            maxHeight="24rem"
            kindOf={(column) => column.startsWith('Δ ') ? 'number' : 'text'}
            formatCell={(value, kind, column) => displayCell(value, kind === 'number' ? 'number' : 'text', column)}
          />
        </GlassCard>
      ) : <GlassCard className="p-6"><EmptyState title="Build a comparison" description="Pick two tables, choose the parent, map columns by hand or automatically, then compare values on your own basis." /></GlassCard>}
    </div>
  )
}

interface PivotProps {
  columns: string[]
  numericColumns: string[]
  rowField: string
  setRowField: (value: string) => void
  columnField: string
  setColumnField: (value: string) => void
  valueField: string
  setValueField: (value: string) => void
  agg: PivotAgg
  setAgg: (value: PivotAgg) => void
  result: PivotResult | null
  onBuild: () => void
  onCommit: () => void
  filteredRows: number
}

export function StudioPivot(props: PivotProps) {
  return (
    <div className="space-y-4">
      <GlassCard className="p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold"><TableProperties size={15} className="text-[var(--accent)]" /> Pivot table</div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Rows"><Select value={props.rowField} onChange={(e) => props.setRowField(e.target.value)}>{props.columns.map((column) => <option key={column} value={column}>{column}</option>)}</Select></Field>
          <Field label="Columns (optional)"><Select value={props.columnField} onChange={(e) => props.setColumnField(e.target.value)}><option value="">None</option>{props.columns.filter((column) => column !== props.rowField).map((column) => <option key={column} value={column}>{column}</option>)}</Select></Field>
          <Field label="Value"><Select value={props.valueField} onChange={(e) => props.setValueField(e.target.value)}><option value="">Row count</option>{props.numericColumns.map((column) => <option key={column} value={column}>{column}</option>)}</Select></Field>
          <Field label="Aggregation"><Select value={props.agg} onChange={(e) => props.setAgg(e.target.value as PivotAgg)}><option value="sum">Sum</option><option value="avg">Average</option><option value="count">Count</option><option value="min">Min</option><option value="max">Max</option></Select></Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={props.onBuild}><Sigma size={14} /> Build pivot</Button>
          <Button variant="ghost" onClick={props.onCommit} disabled={!props.result}><Plus size={14} /> Add pivot table</Button>
          <span className="text-[11px] text-[var(--text-muted)]">Uses the current filters · {props.filteredRows.toLocaleString()} rows</span>
        </div>
      </GlassCard>
      {props.result ? (
        <GlassCard className="overflow-hidden p-4">
          <DataGrid
            title="Pivot result"
            columns={props.result.columns}
            rows={props.result.rows.slice(0, 500)}
            maxHeight="26rem"
            kindOf={(column) => typeof props.result?.rows[0]?.[column] === 'number' ? 'number' : 'text'}
            formatCell={(value, kind, column) => displayCell(value, kind === 'number' ? 'number' : 'text', column)}
          />
        </GlassCard>
      ) : <GlassCard className="p-6"><EmptyState title="Build a pivot" description="Group rows, split by a second field and aggregate a numeric column." /></GlassCard>}
    </div>
  )
}

interface ProfileProps {
  profile: FileProfile
  intelligence: StudioIntelligence
}

export function StudioProfile({ profile, intelligence }: ProfileProps) {
  return (
    <div className="space-y-4">
      <GlassCard className="overflow-hidden p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold"><Lightbulb size={15} className="text-[var(--accent)]" /> Column profile</div>
        <DataGrid
          title="Column profile"
          columns={['Column', 'Type', 'Fill', 'Unique', 'Unit', 'Notes']}
          rows={profile.columns.map((column) => ({
            Column: column.name,
            Type: column.kind,
            Fill: `${Math.round(column.fillRate * 100)}%`,
            Unique: `${Math.round(column.uniqueRatio * 100)}%`,
            Unit: column.unit?.label ?? '—',
            Notes: column.idLike ? 'ID-like' : column.fillRate < 0.8 ? 'Mostly empty' : 'OK',
          }))}
          maxHeight="24rem"
          rowNumbers={false}
        />
      </GlassCard>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {intelligence.numericTotals.map((item) => <GlassCard key={item.column} className="p-3"><div className="text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Σ {item.column}</div><div className="mt-1 text-xl font-black tabular-nums">{item.total.toLocaleString(undefined, { maximumFractionDigits: 2 })}</div></GlassCard>)}
      </div>
    </div>
  )
}
