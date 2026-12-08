import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Upload, Send, CheckCircle2, ArrowLeftRight, ArrowRight,
  Hash, Calendar, Type as TypeIcon, Equal, SlidersHorizontal, ListOrdered,
  RotateCcw, X, ChevronDown, Info, Layers, FileSpreadsheet, Plus, Wand2,
  Search, Bookmark, BookmarkPlus, Trash2, Columns3, FileText, Link2,
  ShieldCheck, Download, Eye, Clock3,
} from 'lucide-react'
import { apiUpload, apiGet } from '../lib/api'
import { templatesFor } from '../lib/emailTemplates'
import { dispatchDrafts, draftFits } from '../lib/mailer'
import { buildDiscrepancyDraft } from '../lib/mailCompose'
import {
  profileFile, keyCandidates, suggestPairs, verify, narrate, customCandidate,
  type FileProfile, type MatchStrategy, type ValueKind, type KeyCandidate,
  type ColumnPair, type VerifyOutcome, type PairConfig, type KeyMode,
} from '../lib/deltaEngine'
import { detectUnit, UNITS, type UnitDef } from '../lib/units'
import { isDemoMode } from '../lib/supabase'
import { parseLocalGroups, type LocalPdfDocument } from '../lib/importParser'
import {
  loadDeltaMethods, saveDeltaMethod, deleteDeltaMethod, methodGaps,
  type SavedDeltaMethod,
} from '../lib/deltaMethods'
import { applyLinks, buildLink, type LinkSource } from '../lib/deltaLinks'
import { auditComparison, type QualityReport } from '../lib/deltaQuality'
import {
  exportDelta, type DeltaExportOptions, type DeltaExportSource,
} from '../lib/deltaExport'
import { InspectPanel, LinkPanel, ExportPanel } from '../components/delta/DeltaPanels'
import { useToast } from '../components/ui/Toast'
import PageHeader from '../components/PageHeader'
import GlassCard from '../components/ui/GlassCard'
import Button from '../components/ui/Button'
import { Field, Select } from '../components/ui/Field'
import Modal from '../components/ui/Modal'
import StatusBadge from '../components/ui/StatusBadge'
import EmptyState from '../components/ui/EmptyState'

type ViewFilter = 'all' | 'deltas' | 'onlyA' | 'onlyB' | 'clean'

interface ParsedGroup {
  name: string
  rowCount: number
  rows: Record<string, unknown>[]
  columns: string[]
  warnings?: string[]
  source?: 'table' | 'text' | 'ocr' | 'lines' | 'empty' | 'sheet' | 'csv'
  confidence?: number
  pageNumber?: number
  tableNumber?: number
  textPreview?: string
  truncated?: boolean
}

interface Slot {
  fileName: string
  format: string
  groups: ParsedGroup[]
  selectedGroup: string
  selectedGroups: string[]
  rows: Record<string, unknown>[]
  columns: string[]
  document?: LocalPdfDocument
  links: LinkSource[]
}

type ParsedFilePayload = {
  fileName: string
  format: string
  groups: ParsedGroup[]
  document?: LocalPdfDocument
}

type Cadence = 'one-off' | 'daily' | 'weekly' | 'monthly' | 'quarterly'

const CADENCES: Array<{ id: Cadence; label: string }> = [
  { id: 'one-off', label: 'One-off review' },
  { id: 'daily', label: 'Daily check' },
  { id: 'weekly', label: 'Weekly review' },
  { id: 'monthly', label: 'Monthly review' },
  { id: 'quarterly', label: 'Quarterly review' },
]

const SOURCE_LABEL: Record<string, string> = {
  table: 'Vector table',
  text: 'Text table',
  ocr: 'OCR scan',
  lines: 'Line fallback',
  empty: 'No table',
  sheet: 'Worksheet',
  csv: 'CSV file',
}

const TYPE_ICON: Record<ValueKind, React.ReactNode> = {
  number: <Hash size={11} />,
  date: <Calendar size={11} />,
  text: <TypeIcon size={11} />,
}

const STRATEGY_ICON: Record<MatchStrategy, React.ReactNode> = {
  exact: <Equal size={13} />,
  composite: <Layers size={13} />,
  fuzzy: <Wand2 size={13} />,
  numeric: <SlidersHorizontal size={13} />,
  position: <ListOrdered size={13} />,
}

const STRATEGY_LABEL: Record<MatchStrategy, string> = {
  exact: 'Identical key',
  composite: 'Combined columns',
  fuzzy: 'Similar text',
  numeric: 'Close numbers',
  position: 'Same row order',
}

const STRATEGY_HELP: Record<MatchStrategy, string> = {
  exact: 'A row matches when the selected columns are the same on both files.',
  composite: 'A row matches when every selected column pair is the same.',
  fuzzy: 'A row matches when the text is close (typos and extra spaces allowed).',
  numeric: 'A row matches when the numbers are within 1%.',
  position: 'Rows are paired by order: row 1 with row 1, and so on.',
}

const TEMPERATURE_TARGETS = UNITS.filter((u) => u.kind === 'temperature')
const ROW_CAP = 250

function acceptList(): string {
  return '.csv,.xlsx,.pdf'
}

function formatHint(): string {
  return 'CSV, XLSX or PDF'
}

function kindOf(profile: FileProfile | null, col: string): ValueKind {
  return profile?.columns.find((c) => c.name === col)?.kind ?? 'text'
}

function statusLabel(status: VerifyOutcome['rows'][number]['status']): string {
  if (status === 'mismatch') return 'Different'
  if (status === 'missing_in_compare') return 'Only in A'
  if (status === 'missing_in_base') return 'Only in B'
  return 'Match'
}

function statusTone(status: VerifyOutcome['rows'][number]['status']): 'err' | 'warn' | 'info' | 'ok' {
  if (status === 'mismatch') return 'err'
  if (status === 'missing_in_compare') return 'warn'
  if (status === 'missing_in_base') return 'info'
  return 'ok'
}

function inferSlotColumns(rows: Record<string, unknown>[]): string[] {
  const keys = new Set<string>()
  for (const row of rows.slice(0, 40)) {
    for (const k of Object.keys(row)) keys.add(k)
  }
  return [...keys]
}

function scoreSlotGroup(g: ParsedGroup): number {
  const cols = g.columns.length ? g.columns : inferSlotColumns(g.rows)
  if (g.rows.length === 0) return -1
  const lineOnly = cols.length === 1 && cols[0] === 'line'
  const hits = cols.filter((c) => /invoice|amount|date|qty|quantity|vendor|contract|rate|total|price|desc/i.test(c)).length
  return cols.length * 8 + Math.min(g.rowCount || g.rows.length, 200) + hits * 12 - (lineOnly ? 80 : 0)
}

function pickBestSlotGroup(groups: ParsedGroup[]): ParsedGroup | null {
  const usable = groups.filter((g) => g.rows.length > 0)
  if (usable.length === 0) return null
  return usable.reduce((a, b) => (scoreSlotGroup(b) > scoreSlotGroup(a) ? b : a))
}

function mergeSlotGroups(groups: ParsedGroup[]): { rows: Record<string, unknown>[]; columns: string[] } {
  const columns: string[] = []
  const seen = new Set<string>()
  for (const g of groups) {
    const cols = g.columns.length ? g.columns : inferSlotColumns(g.rows)
    for (const c of cols) {
      if (!seen.has(c)) {
        seen.add(c)
        columns.push(c)
      }
    }
  }
  const rows = groups.flatMap((g) => g.rows)
  return { rows, columns: columns.length ? columns : inferSlotColumns(rows) }
}

function unitNoun(format: string, n: number): string {
  if (format === 'pdf') return n === 1 ? 'page' : 'pages'
  if (format === 'xlsx' || format === 'xls') return n === 1 ? 'sheet' : 'sheets'
  return n === 1 ? 'table' : 'tables'
}

async function parseFilePayload(file: File, which: 'a' | 'b' | 'link'): Promise<ParsedFilePayload> {
  if (isDemoMode()) return parseLocalGroups(file) as Promise<ParsedFilePayload>
  const form = new FormData()
  form.append('file', file)
  form.append('which', which)
  return apiUpload<ParsedFilePayload>('/api/compare/parse', form)
}

function sourceConfidenceFor(...slots: Array<Slot | null>): number {
  const scores: number[] = []
  for (const slot of slots) {
    if (!slot || slot.format !== 'pdf') continue
    const selected = slot.groups.filter((group) => (slot.selectedGroups ?? []).includes(group.name))
    for (const group of selected) {
      if (typeof group.confidence === 'number') scores.push(group.confidence)
    }
  }
  if (scores.length === 0) return 1
  return scores.reduce((sum, score) => sum + score, 0) / scores.length
}

export default function DeltaAnalystPage() {
  const [fileA, setFileA] = useState<Slot | null>(null)
  const [fileB, setFileB] = useState<Slot | null>(null)
  const [busy, setBusy] = useState<'A' | 'B' | null>(null)
  const [keyMode, setKeyMode] = useState<KeyMode>('smart')
  const [cadence, setCadence] = useState<Cadence>('one-off')

  const [inspectSide, setInspectSide] = useState<'A' | 'B' | null>(null)
  const [inspectGroup, setInspectGroup] = useState('')

  const [linkSide, setLinkSide] = useState<'A' | 'B' | null>(null)
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkParsed, setLinkParsed] = useState<ParsedFilePayload | null>(null)
  const [linkGroup, setLinkGroup] = useState('')
  const [linkBaseKey, setLinkBaseKey] = useState('')
  const [linkKey, setLinkKey] = useState('')
  const [linkColumns, setLinkColumns] = useState<string[]>([])
  const [linkLabel, setLinkLabel] = useState('')

  const [exportOpen, setExportOpen] = useState(false)
  const [exportOptions, setExportOptions] = useState<DeltaExportOptions>({
    format: 'xlsx',
    filename: 'delta-comparison-report',
    includeAllRows: true,
    includeSummary: true,
    includeMapping: true,
    includeSources: true,
    includeQuality: true,
    includePdfPreview: true,
  })
  const [exporting, setExporting] = useState(false)

  const [chosenId, setChosenId] = useState<string | null>(null)
  const [customCand, setCustomCand] = useState<KeyCandidate | null>(null)
  const [pairs, setPairs] = useState<ColumnPair[]>([])
  const [unitCfg, setUnitCfg] = useState<Record<string, string>>({})
  const [numTol, setNumTol] = useState('0')
  const [dateTol, setDateTol] = useState('0')
  const [addA, setAddA] = useState('')
  const [addB, setAddB] = useState('')
  const [showMethods, setShowMethods] = useState(false)
  const [showColumns, setShowColumns] = useState(false)

  const [view, setView] = useState<ViewFilter>('deltas')
  const [query, setQuery] = useState('')
  const [reviewed, setReviewed] = useState<Set<string>>(new Set())
  const [sendOpen, setSendOpen] = useState(false)
  const [vendors, setVendors] = useState<Array<{ id: string; name: string; email?: string | null }>>([])
  const [vendorId, setVendorId] = useState('')
  const [notes, setNotes] = useState('')
  const [sending, setSending] = useState(false)
  const [templateId, setTemplateId] = useState('discrepancy-standard')
  const [department, setDepartment] = useState('Finance')

  const [saved, setSaved] = useState<SavedDeltaMethod[]>(() => loadDeltaMethods())

  useEffect(() => {
    const clear = () => {
      setSaved([])
      setFileA(null)
      setFileB(null)
    }
    window.addEventListener('prl:session-ended', clear)
    return () => window.removeEventListener('prl:session-ended', clear)
  }, [])
  const [customOpen, setCustomOpen] = useState(false)
  const [methodName, setMethodName] = useState('')
  const [customStrategy, setCustomStrategy] = useState<MatchStrategy>('exact')
  const [customBase, setCustomBase] = useState<string[]>([''])
  const [customCompare, setCustomCompare] = useState<string[]>([''])

  const skipSuggest = useRef(false)
  const toast = useToast()

  const ingest = useCallback(
    async (file: File, target: 'A' | 'B') => {
      setBusy(target)
      try {
        const parsed = await parseFilePayload(file, target.toLowerCase() as 'a' | 'b')
        const groups = (parsed.groups ?? []).map((g) => ({
          ...g,
          rows: g.rows ?? [],
          columns: g.columns?.length ? g.columns : inferSlotColumns(g.rows ?? []),
          rowCount: g.rowCount ?? (g.rows ?? []).length,
        }))
        const best = pickBestSlotGroup(groups)
        if (!best) throw new Error('No readable rows found in the file')
        const usable = groups.filter((group) => group.rows.length > 0)
        // PDFs usually carry one table per page; open every readable page so a
        // multi-page statement is compared in full. Spreadsheets keep the best
        // sheet to avoid mixing unrelated tabs.
        const initial = parsed.format === 'pdf' && usable.length > 1 ? usable : [best]
        const merged = mergeSlotGroups(initial)
        const slot: Slot = {
          fileName: parsed.fileName,
          format: parsed.format,
          groups,
          selectedGroup: initial.map((group) => group.name).join(', '),
          selectedGroups: initial.map((group) => group.name),
          rows: merged.rows,
          columns: merged.columns,
          document: parsed.document,
          links: [],
        }
        if (target === 'A') setFileA(slot)
        else setFileB(slot)
        const extra = groups.length > 1 ? ` · ${groups.length} ${unitNoun(parsed.format, groups.length)} detected` : ''
        const combined = initial.length > 1 ? ` · ${initial.length} combined` : ''
        toast.success(`File ${target} loaded`, `${merged.rows.length} rows · ${merged.columns.length} columns${extra}${combined}`)
      } catch (e) {
        toast.error(`Could not read file ${target}`, (e as Error).message)
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  const activeA = useMemo(
    () => (fileA ? applyLinks(fileA.rows, fileA.columns, fileA.links ?? []) : null),
    [fileA],
  )
  const activeB = useMemo(
    () => (fileB ? applyLinks(fileB.rows, fileB.columns, fileB.links ?? []) : null),
    [fileB],
  )
  const colsA = useMemo(() => activeA?.columns ?? [], [activeA])
  const colsB = useMemo(() => activeB?.columns ?? [], [activeB])
  const inspectFile = useMemo(() => {
    if (!inspectSide) return null
    const base = inspectSide === 'A' ? fileA : fileB
    if (!base) return null
    const active = inspectSide === 'A' ? activeA : activeB
    return {
      ...base,
      rows: active?.rows ?? base.rows,
      columns: active?.columns ?? base.columns,
      links: active?.links ?? base.links ?? [],
    }
  }, [inspectSide, fileA, fileB, activeA, activeB])


  const takeFiles = (side: 'A' | 'B', files: FileList | File[]) => {
    const list = Array.from(files).filter(Boolean)
    if (list.length === 0) return
    if (list.length >= 2) {
      void ingest(list[0]!, 'A')
      void ingest(list[1]!, 'B')
      return
    }
    void ingest(list[0]!, side)
  }

  const clearBench = () => {
    setFileA(null)
    setFileB(null)
    setPairs([])
    setReviewed(new Set())
    setChosenId(null)
    setCustomCand(null)
    setAddA('')
    setAddB('')
    setShowMethods(false)
    setQuery('')
    setKeyMode('smart')
    setCadence('one-off')
    setInspectSide(null)
    setLinkSide(null)
    setExportOpen(false)
  }

  const selectGroup = (which: 'A' | 'B', name: string) => {
    const file = which === 'A' ? fileA : fileB
    if (!file) return
    const g = file.groups.find((x) => x.name === name)
    if (!g || g.rows.length === 0) return
    const current = file.selectedGroups ?? [file.selectedGroup]
    const selected = current.includes(name)
      ? current.filter((n) => n !== name)
      : [...current, name]
    if (selected.length === 0) return
    const picked = file.groups.filter((x) => selected.includes(x.name))
    const merged = mergeSlotGroups(picked)
    const updated: Slot = {
      ...file,
      selectedGroup: selected.join(', '),
      selectedGroups: selected,
      rows: merged.rows,
      columns: merged.columns,
    }
    if (which === 'A') setFileA(updated)
    else setFileB(updated)
  }

  const analysis = useMemo(() => {
    if (!fileA || !fileB) return null
    const rowsA = activeA?.rows ?? []
    const rowsB = activeB?.rows ?? []
    const bp = profileFile(rowsA, colsA)
    const cp = profileFile(rowsB, colsB)
    const cands = keyCandidates(rowsA, rowsB, bp, cp, keyMode)
    if (customCand) {
      const live = customCandidate(rowsA, rowsB, customCand.strategy, customCand.baseCols, customCand.compareCols, keyMode)
      return { bp, cp, cands: [live, ...cands.filter((c) => c.id !== live.id)] }
    }
    return { bp, cp, cands }
  }, [fileA, fileB, activeA, activeB, colsA, colsB, customCand, keyMode])

  const candidate = useMemo(
    () => analysis?.cands.find((c) => c.id === chosenId) ?? analysis?.cands[0] ?? null,
    [analysis, chosenId],
  )

  useEffect(() => {
    if (!fileA || !fileB || !candidate) return
    if (skipSuggest.current) {
      skipSuggest.current = false
      return
    }
    setPairs(suggestPairs(colsA, colsB, candidate.baseCols, candidate.compareCols))
    setAddA('')
    setAddB('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidate?.id, fileA?.fileName, fileB?.fileName, fileA?.selectedGroup, fileB?.selectedGroup])

  const cfgFor = useCallback(
    (p: ColumnPair): PairConfig => ({
      baseCol: p.baseCol,
      compareCol: p.compareCol,
      targetUnit: unitCfg[`${p.baseCol}→${p.compareCol}`] ?? 'auto',
    }),
    [unitCfg],
  )

  const outcome = useMemo(() => {
    if (!fileA || !fileB || !analysis || !candidate || pairs.length === 0) return null
    return verify(
      activeA?.rows ?? [],
      activeB?.rows ?? [],
      analysis.bp,
      analysis.cp,
      candidate,
      pairs.map(cfgFor),
      { numericTolerance: Number(numTol) || 0, dateToleranceDays: Number(dateTol) || 0, keyMode },
      analysis.cands,
    )
  }, [activeA, activeB, fileA, fileB, analysis, candidate, pairs, cfgFor, numTol, dateTol, keyMode])

  const narration = useMemo(
    () => (outcome && candidate ? narrate(outcome, candidate, pairs) : []),
    [outcome, candidate, pairs],
  )

  const quality = useMemo<QualityReport | null>(() => {
    if (!outcome || !analysis || !candidate) return null
    const linkCoverage = [...(activeA?.links ?? []), ...(activeB?.links ?? [])].reduce(
      (acc, link) => ({ matched: acc.matched + link.matched, total: acc.total + link.matched + link.unmatched }),
      { matched: 0, total: 0 },
    )
    return auditComparison({
      baseRows: activeA?.rows ?? [],
      compareRows: activeB?.rows ?? [],
      baseProfile: analysis.bp,
      compareProfile: analysis.cp,
      candidate,
      outcome,
      pairs,
      sourceConfidence: sourceConfidenceFor(fileA, fileB),
      linkCoverage,
    })
  }, [outcome, analysis, candidate, pairs, activeA, activeB, fileA, fileB])

  const exportSources = useMemo<DeltaExportSource[]>(() => {
    const build = (side: 'A' | 'B', slot: Slot | null, active: typeof activeA): DeltaExportSource | null => {
      if (!slot) return null
      return {
        side,
        fileName: slot.fileName,
        format: slot.format,
        rowCount: active?.rows.length ?? slot.rows.length,
        columnCount: active?.columns.length ?? slot.columns.length,
        groups: slot.groups.map((group) => ({
          name: group.name,
          rowCount: group.rowCount,
          columns: group.columns,
          source: group.source,
          confidence: group.confidence,
          pageNumber: group.pageNumber,
          tableNumber: group.tableNumber,
          textPreview: group.textPreview,
          warnings: group.warnings,
        })),
        document: slot.document,
        links: active?.links ?? slot.links ?? [],
        linkedRows: (active?.links?.length ?? 0) > 0 ? active?.rows : undefined,
      }
    }
    return [build('A', fileA, activeA), build('B', fileB, activeB)].filter(
      (source): source is DeltaExportSource => source !== null,
    )
  }, [fileA, fileB, activeA, activeB])

  const runExport = async () => {
    if (!outcome || !quality || !candidate || !fileA || !fileB) return
    setExporting(true)
    try {
      const ok = await exportDelta(
        {
          baseName: fileA.fileName,
          compareName: fileB.fileName,
          generatedAt: new Date().toLocaleString(),
          cadence: CADENCES.find((item) => item.id === cadence)?.label ?? cadence,
          candidate,
          pairs,
          outcome,
          quality,
          sources: exportSources,
          visibleRows,
          notes,
        },
        exportOptions,
      )
      if (!ok) {
        toast.error('Export window was blocked', 'Allow pop-ups to print or save the PDF report.')
      } else {
        toast.success(
          exportOptions.format === 'pdf' ? 'Print report opened' : 'Report exported',
          exportOptions.format === 'pdf' ? 'Choose “Save as PDF” in the print dialog.' : exportOptions.filename,
        )
        setExportOpen(false)
      }
    } catch (error) {
      toast.error('Export failed', (error as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const openInspect = (side: 'A' | 'B') => {
    const slot = side === 'A' ? fileA : fileB
    setInspectSide(side)
    setInspectGroup((slot?.selectedGroups ?? [])[0] ?? slot?.groups[0]?.name ?? '')
  }

  const startLink = (side: 'A' | 'B') => {
    setLinkSide(side)
    setLinkParsed(null)
    setLinkGroup('')
    setLinkKey('')
    setLinkColumns([])
    setLinkLabel('')
    setLinkBaseKey((side === 'A' ? colsA : colsB)[0] ?? '')
  }

  const linkGroupData = useMemo(() => {
    if (!linkParsed) return null
    return linkParsed.groups.find((group) => group.name === linkGroup) ?? linkParsed.groups[0] ?? null
  }, [linkParsed, linkGroup])

  const linkPreview = useMemo(() => {
    if (!linkSide || !linkGroupData || !linkBaseKey || !linkKey || linkColumns.length === 0) return null
    const active = linkSide === 'A' ? activeA : activeB
    if (!active) return null
    const link = buildLink(linkSide, {
      label: linkLabel || linkParsed?.fileName || 'Linked data',
      fileName: linkParsed?.fileName ?? '',
      format: linkParsed?.format ?? '',
      groupName: linkGroupData.name,
      baseKey: linkBaseKey,
      linkKey,
      columns: linkColumns,
      rows: linkGroupData.rows,
    })
    return applyLinks(active.rows, active.columns, [link])
  }, [linkSide, linkGroupData, linkBaseKey, linkKey, linkColumns, linkLabel, linkParsed, activeA, activeB])

  const chooseLinkFile = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    setLinkBusy(true)
    try {
      const parsed = await parseFilePayload(file, 'link')
      const groups = (parsed.groups ?? []).map((group) => ({
        ...group,
        rows: group.rows ?? [],
        columns: group.columns?.length ? group.columns : inferSlotColumns(group.rows ?? []),
        rowCount: group.rowCount ?? (group.rows ?? []).length,
      }))
      const best = pickBestSlotGroup(groups)
      if (!best) throw new Error('No readable rows found in the link file')
      setLinkParsed({ ...parsed, groups })
      setLinkGroup(best.name)
      setLinkLabel(parsed.fileName.replace(/\.[^.]+$/, ''))
      setLinkKey(best.columns[0] ?? '')
      setLinkColumns(best.columns.slice(1, 7))
    } catch (error) {
      toast.error('Could not read link file', (error as Error).message)
    } finally {
      setLinkBusy(false)
    }
  }

  const addLink = () => {
    if (!linkSide || !linkGroupData || !linkBaseKey || !linkKey || linkColumns.length === 0) {
      toast.error('Choose the key and at least one column to link')
      return
    }
    const target = linkSide === 'A' ? fileA : fileB
    if (!target) return
    const link = buildLink(linkSide, {
      label: linkLabel || linkParsed?.fileName || 'Linked data',
      fileName: linkParsed?.fileName ?? '',
      format: linkParsed?.format ?? '',
      groupName: linkGroupData.name,
      baseKey: linkBaseKey,
      linkKey,
      columns: linkColumns,
      rows: linkGroupData.rows,
    })
    const current = applyLinks(target.rows, target.columns, target.links ?? [])
    const joined = applyLinks(current.rows, current.columns, [...(target.links ?? []), link])
    const linkedLink = joined.links[joined.links.length - 1] ?? link
    const updated: Slot = { ...target, links: [...(target.links ?? []), linkedLink] }
    if (linkSide === 'A') setFileA(updated)
    else setFileB(updated)
    setLinkSide(null)
    toast.success('Linked data added', `${linkColumns.length} column(s) joined to file ${linkSide}`)
  }

  const removeLink = (side: 'A' | 'B', id: string) => {
    const target = side === 'A' ? fileA : fileB
    if (!target) return
    const updated: Slot = { ...target, links: (target.links ?? []).filter((link) => link.id !== id) }
    if (side === 'A') setFileA(updated)
    else setFileB(updated)
  }

  const unitOf = (side: 'A' | 'B', col: string): UnitDef | null => {
    const active = side === 'A' ? activeA : activeB
    if (!active) return null
    const samples = active.rows.slice(0, 30).map((r) => r[col])
    return detectUnit(col, samples)?.unit ?? null
  }

  const setCfg = (p: ColumnPair, targetUnit: string) => {
    setUnitCfg((prev) => ({ ...prev, [`${p.baseCol}→${p.compareCol}`]: targetUnit }))
  }

  const pickMethod = (c: KeyCandidate, fromCustom = false) => {
    if (!fromCustom) setCustomCand(null)
    setChosenId(c.id)
    setShowMethods(false)
  }

  const openCustom = (seed?: KeyCandidate) => {
    const src = seed ?? candidate
    setMethodName('')
    setCustomStrategy(src?.strategy ?? 'exact')
    setCustomBase(src?.baseCols.length ? [...src.baseCols] : [''])
    setCustomCompare(src?.compareCols.length ? [...src.compareCols] : [''])
    setMethodName('')
    setCustomOpen(true)
  }

  const liveCustom = useMemo(() => {
    if (!fileA || !fileB || !customOpen) return null
    const b = customBase.map((s) => s.trim()).filter(Boolean)
    const c = customCompare.map((s) => s.trim()).filter(Boolean)
    if (customStrategy !== 'position' && (b.length === 0 || c.length === 0)) return null
    if ((customStrategy === 'fuzzy' || customStrategy === 'numeric' || customStrategy === 'exact') && (b.length !== 1 || c.length !== 1)) {
      if (b.length === 0 || c.length === 0) return null
    }
    return customCandidate(activeA?.rows ?? [], activeB?.rows ?? [], customStrategy, b, c, keyMode)
  }, [activeA, activeB, fileA, fileB, customOpen, customStrategy, customBase, customCompare, keyMode])

  const applyCustom = (persist: boolean) => {
    if (!fileA || !fileB) return
    const b = customBase.map((s) => s.trim()).filter(Boolean)
    const c = customCompare.map((s) => s.trim()).filter(Boolean)
    if (customStrategy !== 'position' && (b.length === 0 || c.length === 0)) {
      toast.error('Pick a key column on both files')
      return
    }
    if (persist && !methodName.trim()) {
      toast.error('Name this method to save it')
      return
    }
    const live = customCandidate(activeA?.rows ?? [], activeB?.rows ?? [], customStrategy, b, c, keyMode)
    skipSuggest.current = persist && pairs.length > 0
    setCustomCand(live)
    setChosenId(live.id)
    setCustomOpen(false)
    setShowMethods(false)
    if (persist) {
      setSaved(saveDeltaMethod({
        name: methodName.trim(),
        strategy: customStrategy,
        baseCols: b,
        compareCols: c,
        pairs: pairs.map((p) => ({
          baseCol: p.baseCol,
          compareCol: p.compareCol,
          targetUnit: unitCfg[`${p.baseCol}→${p.compareCol}`] ?? 'auto',
        })),
        numericTolerance: numTol,
        dateToleranceDays: dateTol,
        keyMode,
        cadence,
      }))
      toast.success('Method saved', 'It will be available the next time you open Delta Analyst')
    } else {
      toast.success('Custom method applied')
    }
  }

  const applySaved = (m: SavedDeltaMethod) => {
    if (!fileA || !fileB) return
    const gaps = methodGaps(m, colsA, colsB)
    if (gaps.length > 0) {
      toast.error('This method does not fit these files', `Missing ${gaps.join(', ')}`)
      return
    }
    const live = customCandidate(activeA?.rows ?? [], activeB?.rows ?? [], m.strategy, m.baseCols, m.compareCols, m.keyMode ?? 'smart')
    skipSuggest.current = true
    setCustomCand(live)
    setChosenId(live.id)
    const restored = m.pairs
      .filter((p) => colsA.includes(p.baseCol) && colsB.includes(p.compareCol))
      .map((p) => ({ baseCol: p.baseCol, compareCol: p.compareCol, confidence: 'manual' as const }))
    if (restored.length > 0) setPairs(restored)
    const units: Record<string, string> = {}
    for (const p of m.pairs) units[`${p.baseCol}→${p.compareCol}`] = p.targetUnit
    setUnitCfg(units)
    setNumTol(m.numericTolerance)
    setDateTol(m.dateToleranceDays)
    setKeyMode(m.keyMode ?? 'smart')
    setCadence(m.cadence ?? 'one-off')
    setShowMethods(false)
    toast.success(`Using “${m.name}”`)
  }

  const saveCurrent = () => {
    if (!candidate) return
    const name = window.prompt('Name this matching method')
    if (!name?.trim()) return
    setSaved(saveDeltaMethod({
      name: name.trim(),
      strategy: candidate.strategy,
      baseCols: candidate.baseCols,
      compareCols: candidate.compareCols,
      pairs: pairs.map((p) => ({
        baseCol: p.baseCol,
        compareCol: p.compareCol,
        targetUnit: unitCfg[`${p.baseCol}→${p.compareCol}`] ?? 'auto',
      })),
      numericTolerance: numTol,
      dateToleranceDays: dateTol,
      keyMode,
      cadence,
    }))
    toast.success('Method saved')
  }

  const addPair = () => {
    if (!addA || !addB) return
    setPairs((prev) => {
      if (prev.some((p) => p.baseCol === addA && p.compareCol === addB)) return prev
      return [...prev, { baseCol: addA, compareCol: addB, confidence: 'manual' }]
    })
    setAddA('')
    setAddB('')
  }

  const openSend = async () => {
    setSendOpen(true)
    setNotes('')
    try {
      const v = await apiGet<{ vendors: Array<{ id: string; name: string; email?: string | null }> }>('/api/vendors')
      setVendors(v.vendors.filter((row) => row.email))
    } catch {
      setVendors([])
    }
  }

  const discrepancyList = useMemo(() => {
    if (!outcome) return ''
    const lines: string[] = []
    const mismatches = outcome.rows.filter((r) => r.status === 'mismatch')
    const missingB = outcome.rows.filter((r) => r.status === 'missing_in_compare')
    const missingA = outcome.rows.filter((r) => r.status === 'missing_in_base')
    for (const r of mismatches.slice(0, 20)) {
      const cell = r.cells.find((c) => c.status === 'mismatch')
      if (cell) lines.push(`- ${r.key}: ${cell.column} changed from ${cell.baseValue} to ${cell.compareValue}`)
      else lines.push(`- ${r.key}: values differ`)
    }
    if (missingB.length) {
      lines.push(`Rows in A missing from B (${missingB.length}):`)
      for (const r of missingB.slice(0, 20)) lines.push(`- ${r.key}`)
    }
    if (missingA.length) {
      lines.push(`Rows in B missing from A (${missingA.length}):`)
      for (const r of missingA.slice(0, 20)) lines.push(`- ${r.key}`)
    }
    return lines.join('\n')
  }, [outcome])

  const selectedVendor = vendors.find((v) => v.id === vendorId)
  const discrepancyDraft = selectedVendor?.email
    ? buildDiscrepancyDraft({
        templateId,
        vendorEmail: selectedVendor.email,
        vendorName: selectedVendor.name,
        department,
        baseFileName: fileA?.fileName ?? 'File A',
        compareFileName: fileB?.fileName ?? 'File B',
        keyValue: candidate?.baseCols.join('+') || 'row key',
        discrepancyList,
        notes,
      })
    : null
  const oversizedDraft = Boolean(discrepancyDraft && !draftFits(discrepancyDraft))

  const sendDiscrepancy = async () => {
    if (!vendorId || !selectedVendor?.email || !discrepancyDraft) {
      toast.error('Select a vendor with an email')
      return
    }
    setSending(true)
    try {
      await dispatchDrafts([discrepancyDraft])
      toast.success('Outlook opened', 'Draft ready to send')
      setSendOpen(false)
    } catch (e) {
      toast.error('Email failed', (e as Error).message)
    } finally {
      setSending(false)
    }
  }

  const visibleRows = (() => {
    if (!outcome) return []
    let rows = outcome.rows
    if (view === 'deltas') rows = rows.filter((r) => r.status === 'mismatch')
    else if (view === 'onlyA') rows = rows.filter((r) => r.status === 'missing_in_compare')
    else if (view === 'onlyB') rows = rows.filter((r) => r.status === 'missing_in_base')
    else if (view === 'clean') rows = rows.filter((r) => r.status === 'match')
    const q = query.trim().toLowerCase()
    if (q) {
      rows = rows.filter((r) => {
        if (r.key.toLowerCase().includes(q)) return true
        return r.cells.some((c) =>
          `${c.baseValue} ${c.compareValue} ${c.column}`.toLowerCase().includes(q),
        )
      })
    }
    return rows
  })()

  const bothLoaded = fileA !== null && fileB !== null
  const needsCols = customStrategy === 'composite' || customStrategy === 'exact' || customStrategy === 'fuzzy' || customStrategy === 'numeric'
  const multiKey = customStrategy === 'composite'

  return (
    <div className="space-y-4">
      <PageHeader
        title="Delta Analyst"
        description="Compare CSV, XLSX or PDF tables with smart mapping, PDF previews, linked data, quality checks and a full audit export."
        actions={
          <>
            {bothLoaded && (
              <Button variant="ghost" size="sm" onClick={() => { setFileA(fileB); setFileB(fileA) }}>
                <ArrowLeftRight size={14} /> Swap A/B
              </Button>
            )}
            {(fileA || fileB) && (
              <Button variant="ghost" size="sm" onClick={clearBench}>
                <RotateCcw size={14} /> Start over
              </Button>
            )}
            {outcome && (
              <Button variant="ghost" size="sm" onClick={() => setExportOpen(true)}>
                <Download size={15} /> Export
              </Button>
            )}
            {outcome && (
              <Button variant="primary" size="sm" onClick={openSend}>
                <Send size={15} /> Email report
              </Button>
            )}
          </>
        }
      />

      {isDemoMode() && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-[rgba(245,158,11,0.4)] bg-[rgba(245,158,11,0.08)] px-4 py-2.5 text-xs font-semibold text-[var(--warn)]">
          <Info size={14} aria-hidden /> Session memory only: files and saved methods are cleared on sign-out and are never written to the database.
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <FileSlot
          side="A"
          file={fileA}
          busy={busy === 'A'}
          onFiles={(f) => takeFiles('A', f)}
          onEject={() => setFileA(null)}
          onSelectGroup={(n) => selectGroup('A', n)}
          onInspect={() => openInspect('A')}
          onLink={() => startLink('A')}
          onRemoveLink={(id) => removeLink('A', id)}
        />
        <FileSlot
          side="B"
          file={fileB}
          busy={busy === 'B'}
          onFiles={(f) => takeFiles('B', f)}
          onEject={() => setFileB(null)}
          onSelectGroup={(n) => selectGroup('B', n)}
          onInspect={() => openInspect('B')}
          onLink={() => startLink('B')}
          onRemoveLink={(id) => removeLink('B', id)}
        />
      </div>

      {bothLoaded && analysis && candidate && (
        <>
          {outcome && (
            <GlassCard className="overflow-hidden">
              <div role="group" aria-label="Filter results by status" className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4">
                <StatFilter label="Differences" value={outcome.summary.mismatchRows} tone="err" active={view === 'deltas'} onClick={() => setView('deltas')} />
                <StatFilter label="Only in A" value={outcome.summary.missingInCompare} tone="warn" active={view === 'onlyA'} onClick={() => setView('onlyA')} />
                <StatFilter label="Only in B" value={outcome.summary.missingInBase} tone="info" active={view === 'onlyB'} onClick={() => setView('onlyB')} />
                <StatFilter label="Matching" value={outcome.summary.matchedRows} tone="ok" active={view === 'clean'} onClick={() => setView('clean')} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3">
                <p className="text-sm text-[var(--text-dim)]" role="status">{narration[0]}</p>
                <button type="button" className="text-xs font-semibold text-[var(--accent)] hover:underline" onClick={() => setView('all')} aria-pressed={view === 'all'}>
                  Show all {outcome.summary.totalRows} rows
                </button>
              </div>
            </GlassCard>
          )}

          {quality && (
            <GlassCard className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="grid h-9 w-9 place-items-center rounded-lg bg-[rgba(14,116,144,0.12)] text-[var(--accent)]"><ShieldCheck size={18} /></span>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Data quality</div>
                    <div className="text-sm font-bold">{quality.score}/100 · grade {quality.grade}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 py-1">{quality.stats.baseRows} A rows</span>
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 py-1">{quality.stats.compareRows} B rows</span>
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 py-1">{quality.checks.filter((check) => check.status === 'pass').length}/{quality.checks.length} checks pass</span>
                </div>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--border)]" role="img" aria-label={`Quality score ${quality.score} out of 100`}>
                <div className="h-full rounded-full transition-all" style={{ width: `${quality.score}%`, background: quality.score >= 85 ? 'var(--accent-3)' : quality.score >= 65 ? 'var(--warn)' : 'var(--danger)' }} />
              </div>
              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-semibold text-[var(--accent)]">Show {quality.checks.length} accuracy checks</summary>
                <ul className="mt-2 grid grid-cols-1 gap-1.5 md:grid-cols-2">
                  {quality.checks.map((check) => (
                    <li key={check.id} className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                      <span className={`mt-0.5 inline-block h-2 w-2 shrink-0 rounded-full ${check.status === 'pass' ? 'bg-[var(--accent-3)]' : check.status === 'warn' ? 'bg-[var(--warn)]' : 'bg-[var(--danger)]'}`} aria-hidden />
                      <span className="min-w-0 text-xs">
                        <span className="font-bold">{check.label}</span>
                        <span className="ml-1 text-[var(--text-muted)]">{check.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </GlassCard>
          )}

          <GlassCard className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Matching method</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {STRATEGY_ICON[candidate.strategy]}
                  <span>
                    {STRATEGY_LABEL[candidate.strategy]}
                    {candidate.baseCols.length > 0 ? ` · ${candidate.baseCols.join(' + ')}` : ''}
                  </span>
                  <span className="text-xs font-bold tabular-nums text-[var(--accent-3)]">{Math.round(candidate.matchRate * 100)}% aligned</span>
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setShowMethods((v) => !v)} aria-expanded={showMethods}>
                <ChevronDown size={14} className={showMethods ? '' : '-rotate-90'} /> Change
              </Button>
              <Button variant="ghost" size="sm" onClick={() => openCustom(candidate)}>
                <Plus size={14} /> Custom
              </Button>
              <Button variant="ghost" size="sm" onClick={saveCurrent}>
                <BookmarkPlus size={14} /> Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowColumns((v) => !v)} aria-expanded={showColumns}>
                <Columns3 size={14} /> Columns ({pairs.length})
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-[var(--border)] pt-3">
              <Field label="Key normalisation" hint="Smart ignores case, spaces and punctuation">
                <Select className="input" value={keyMode} onChange={(e) => setKeyMode(e.target.value as KeyMode)}>
                  <option value="smart">Smart (INV-001 = INV 001)</option>
                  <option value="strict">Strict text</option>
                </Select>
              </Field>
              <Field label="Review cadence">
                <Select className="input" value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
                  {CADENCES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </Select>
              </Field>
              <p className="mb-2 max-w-md text-[11px] text-[var(--text-muted)]"><Clock3 size={11} className="mr-1 inline" /> Cadence is recorded in saved methods and the export pack so recurring reviews stay systematic.</p>
            </div>

            {showMethods && (
              <div className="mt-4 space-y-4">
                {saved.length > 0 && (
                  <div>
                    <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Saved methods</div>
                    <ul className="space-y-1.5">
                      {saved.map((m) => (
                        <li key={m.id} className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                          <Bookmark size={13} className="text-[var(--accent)]" aria-hidden />
                          <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-semibold hover:underline" onClick={() => applySaved(m)}>
                            {m.name}
                            <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">{STRATEGY_LABEL[m.strategy]} · {m.baseCols.join(' + ') || 'row order'}</span>
                          </button>
                          <button type="button" className="rounded-md p-1 text-[var(--danger)] hover:bg-[var(--surface-hover)]" aria-label={`Delete ${m.name}`} onClick={() => setSaved(deleteDeltaMethod(m.id))}>
                            <Trash2 size={13} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">Suggested for these files</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {analysis.cands.filter((c) => !c.id.startsWith('custom:')).map((c) => (
                      <MethodCard key={c.id} cand={c} active={candidate.id === c.id} onPick={() => pickMethod(c)} />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {showColumns && fileA && fileB && (
              <div className="mt-4 border-t border-[var(--border)] pt-4">
                <div className="mb-3 grid max-w-md grid-cols-2 gap-3">
                  <Field label="Numeric ±">
                    <input type="number" className="input" value={numTol} onChange={(e) => setNumTol(e.target.value)} />
                  </Field>
                  <Field label="Date ± days">
                    <input type="number" className="input" value={dateTol} onChange={(e) => setDateTol(e.target.value)} />
                  </Field>
                </div>
                <div className="table-scroll">
                  <table className="w-full min-w-[480px] text-left text-sm">
                    <thead>
                      <tr className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                        <th scope="col" className="pb-2 pr-3">File A</th>
                        <th scope="col" className="w-8 pb-2" />
                        <th scope="col" className="pb-2 pr-3">File B</th>
                        <th scope="col" className="pb-2 pr-3">Type</th>
                        <th scope="col" className="pb-2 pr-3">Unit</th>
                        <th scope="col" className="pb-2"><span className="sr-only">Remove</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {pairs.map((p) => (
                        <PairRow
                          key={`${p.baseCol}→${p.compareCol}`}
                          pair={p}
                          kind={kindOf(analysis.bp, p.baseCol)}
                          unitA={unitOf('A', p.baseCol)}
                          unitB={unitOf('B', p.compareCol)}
                          unitValue={unitCfg[`${p.baseCol}→${p.compareCol}`] ?? 'auto'}
                          onUnit={(v) => setCfg(p, v)}
                          onRemove={() => setPairs((prev) => prev.filter((x) => x !== p))}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="min-w-36 flex-1 text-xs font-semibold text-[var(--text-muted)]">
                    Column in A
                    <Select className="input mt-1" value={addA} onChange={(e) => setAddA(e.target.value)}>
                      <option value="">Select…</option>
                      {colsA.map((c) => <option key={c} value={c}>{c}</option>)}
                    </Select>
                  </label>
                  <ArrowRight size={14} className="mb-3 text-[var(--text-muted)]" aria-hidden />
                  <label className="min-w-36 flex-1 text-xs font-semibold text-[var(--text-muted)]">
                    Column in B
                    <Select className="input mt-1" value={addB} onChange={(e) => setAddB(e.target.value)}>
                      <option value="">Select…</option>
                      {colsB.map((c) => <option key={c} value={c}>{c}</option>)}
                    </Select>
                  </label>
                  <Button variant="ghost" size="sm" onClick={addPair} disabled={!addA || !addB}>
                    <Plus size={14} /> Add
                  </Button>
                </div>
              </div>
            )}
          </GlassCard>

          {outcome && (
            <GlassCard className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-4 py-3">
                <label className="relative min-w-48 flex-1">
                  <span className="sr-only">Search compared rows</span>
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
                  <input
                    className="input pl-9"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search key or value…"
                  />
                </label>
                <div className="text-xs text-[var(--text-muted)] tabular-nums">
                  {visibleRows.length} row{visibleRows.length === 1 ? '' : 's'}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setExportOpen(true)}><Download size={13} /> Export pack</Button>
              </div>
              <ResultTable
                rows={visibleRows}
                pairs={pairs}
                reviewed={reviewed}
                onToggleReview={(k) => {
                  setReviewed((prev) => {
                    const next = new Set(prev)
                    if (next.has(k)) next.delete(k)
                    else next.add(k)
                    return next
                  })
                }}
              />
            </GlassCard>
          )}

          {bothLoaded && !outcome && (
            <GlassCard className="p-6">
              <EmptyState
                title="Add columns to compare"
                description="Open Columns and add at least one pair, then the table will fill in."
                icon={<Columns3 size={28} />}
                action={<Button size="sm" onClick={() => setShowColumns(true)}>Open columns</Button>}
              />
            </GlassCard>
          )}
        </>
      )}

      <Modal
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        title="Custom matching method"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCustomOpen(false)}>Cancel</Button>
            <Button variant="ghost" onClick={() => applyCustom(false)}>Use once</Button>
            <Button variant="primary" onClick={() => applyCustom(true)}>
              <BookmarkPlus size={14} /> Save and use
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Name" required hint="Used when you save this method for later">
            <input className="input" value={methodName} onChange={(e) => setMethodName(e.target.value)} placeholder="e.g. Dip vs lab ticket" />
          </Field>
          <fieldset>
            <legend className="mb-1.5 block text-xs font-semibold text-[var(--text-dim)]">How rows should match</legend>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {(Object.keys(STRATEGY_LABEL) as MatchStrategy[]).map((s) => (
                <label key={s} className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm" style={{ borderColor: customStrategy === s ? 'var(--accent)' : 'var(--border)', background: customStrategy === s ? 'rgba(124,58,237,0.06)' : 'var(--bg)' }}>
                  <input type="radio" className="mt-1" name="delta-strategy" checked={customStrategy === s} onChange={() => setCustomStrategy(s)} />
                  <span>
                    <span className="font-semibold">{STRATEGY_LABEL[s]}</span>
                    <span className="mt-0.5 block text-xs text-[var(--text-muted)]">{STRATEGY_HELP[s]}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {needsCols && fileA && fileB && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <KeyPicker label="Key on file A" columns={colsA} values={customBase} multi={multiKey} onChange={setCustomBase} />
              <KeyPicker label="Key on file B" columns={colsB} values={customCompare} multi={multiKey} onChange={setCustomCompare} />
            </div>
          )}
          {liveCustom && (
            <p className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm" role="status">
              {Math.round(liveCustom.matchRate * 100)}% of rows in A find a pair with this method.
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        title="Email difference report"
        maxWidth="40rem"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSendOpen(false)} disabled={sending}>Cancel</Button>
            <Button variant="success" onClick={sendDiscrepancy} disabled={sending || !discrepancyDraft}>
              <Send size={15} />
              {sending ? 'Opening…' : 'Open Outlook'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Template">
              <Select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templatesFor('discrepancy').map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Department">
              <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </Field>
          </div>
          <Field label="Surveyor / vendor" required hint="Vendors without an email are excluded">
            <Select className="input" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">Select vendor…</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
          </Field>
          <Field label="Additional notes">
            <textarea className="input min-h-24" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional context for the recipient…" />
          </Field>
          {oversizedDraft && (
            <p className="rounded-lg border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.08)] px-3 py-2 text-xs text-[var(--warn)]">
              This mailto link is long. Trim notes if Outlook does not open.
            </p>
          )}
          {discrepancyDraft && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs">
              <div className="font-semibold text-[var(--text)]">{discrepancyDraft.subject}</div>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-sans text-[var(--text-dim)]">{discrepancyDraft.body}</pre>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={inspectSide !== null}
        onClose={() => setInspectSide(null)}
        title={`Inspect ${inspectSide === 'A' ? fileA?.fileName ?? 'file A' : fileB?.fileName ?? 'file B'}`}
        maxWidth="64rem"
        footer={<Button variant="ghost" onClick={() => setInspectSide(null)}>Close</Button>}
      >
        {inspectFile ? (
          <InspectPanel
            file={inspectFile}
            groupName={inspectGroup}
            onGroup={setInspectGroup}
            onUse={(name) => {
              selectGroup(inspectSide!, name)
              setInspectSide(null)
            }}
          />
        ) : null}
      </Modal>

      <Modal
        open={linkSide !== null}
        onClose={() => setLinkSide(null)}
        title={`Link data into file ${linkSide ?? ''}`}
        maxWidth="56rem"
        footer={
          <>
            <Button variant="ghost" onClick={() => setLinkSide(null)}>Cancel</Button>
            <Button variant="primary" onClick={addLink} disabled={!linkParsed || !linkBaseKey || !linkKey || linkColumns.length === 0}>
              <Link2 size={14} /> Add linked data
            </Button>
          </>
        }
      >
        <LinkPanel
          side={linkSide ?? 'A'}
          baseColumns={(linkSide === 'A' ? colsA : colsB)}
          parsed={linkParsed}
          groupName={linkGroup}
          onGroup={(name) => {
            setLinkGroup(name)
            const group = linkParsed?.groups.find((item) => item.name === name)
            setLinkKey(group?.columns[0] ?? '')
            setLinkColumns((group?.columns ?? []).slice(1, 7))
          }}
          baseKey={linkBaseKey}
          onBaseKey={setLinkBaseKey}
          linkKey={linkKey}
          onLinkKey={setLinkKey}
          columns={linkColumns}
          onColumns={setLinkColumns}
          label={linkLabel}
          onLabel={setLinkLabel}
          busy={linkBusy}
          onFile={(files) => { void chooseLinkFile(files) }}
          preview={linkPreview}
        />
      </Modal>

      <Modal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="Export comparison pack"
        maxWidth="46rem"
        footer={
          <>
            <Button variant="ghost" onClick={() => setExportOpen(false)} disabled={exporting}>Cancel</Button>
            <Button variant="primary" onClick={() => { void runExport() }} disabled={exporting || !outcome || !quality}>
              <Download size={14} /> {exporting ? 'Preparing…' : `Export ${exportOptions.format.toUpperCase()}`}
            </Button>
          </>
        }
      >
        <ExportPanel
          options={exportOptions}
          onChange={setExportOptions}
          rowCount={outcome?.rows.length ?? 0}
          visibleCount={visibleRows.length}
          quality={quality}
        />
      </Modal>
    </div>
  )
}

function StatFilter({
  label, value, tone, active, onClick,
}: {
  label: string
  value: number
  tone: 'ok' | 'err' | 'warn' | 'info'
  active: boolean
  onClick: () => void
}) {
  const color = tone === 'ok' ? 'var(--accent-3)' : tone === 'err' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)' : 'var(--accent)'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="bg-[var(--surface)] px-4 py-3.5 text-left transition hover:bg-[var(--surface-hover)]"
      style={{ boxShadow: active ? `inset 0 -3px 0 ${color}` : undefined }}
    >
      <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">{label}</div>
      <div className="mt-1 text-2xl font-extrabold tabular-nums" style={{ color }}>{value}</div>
    </button>
  )
}

function MethodCard({ cand, active, onPick }: { cand: KeyCandidate; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={active}
      className="rounded-xl border p-3 text-left transition"
      style={{
        borderColor: active ? 'var(--accent)' : 'var(--border)',
        background: active ? 'rgba(124,58,237,0.06)' : 'var(--bg)',
      }}
    >
      <div className="flex items-center gap-1.5 text-xs font-bold">
        {STRATEGY_ICON[cand.strategy]}
        <span className="truncate">{STRATEGY_LABEL[cand.strategy]}</span>
      </div>
      {cand.baseCols.length > 0 && (
        <div className="mt-1 truncate text-[11px] text-[var(--text-muted)]">{cand.baseCols.join(' + ')} → {cand.compareCols.join(' + ')}</div>
      )}
      <div className="mt-2 text-[11px] font-bold tabular-nums">{Math.round(cand.matchRate * 100)}% aligned</div>
    </button>
  )
}

function FileSlot({
  side, file, busy, onFiles, onEject, onSelectGroup, onInspect, onLink, onRemoveLink,
}: {
  side: 'A' | 'B'
  file: Slot | null
  busy: boolean
  onFiles: (files: FileList) => void
  onEject: () => void
  onSelectGroup: (name: string) => void
  onInspect: () => void
  onLink: () => void
  onRemoveLink: (id: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const accent = side === 'A' ? 'var(--accent)' : 'var(--accent-2)'
  const inputId = `delta-file-${side}`

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files)
      }}
    >
      <GlassCard className={`overflow-hidden transition ${over ? 'ring-2 ring-[var(--accent)]' : ''}`}>
        <input
          id={inputId}
          ref={inputRef}
          type="file"
          accept={acceptList()}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-2">
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-xs font-extrabold text-white" style={{ background: accent }}>{side}</span>
          <span className="truncate text-sm font-bold">{file?.fileName ?? `File ${side}`}</span>
          {file && (
            <button type="button" className="ml-auto rounded-md p-1 text-[var(--danger)] hover:bg-[var(--surface-hover)]" onClick={onEject} aria-label={`Remove file ${side}`}>
              <X size={14} />
            </button>
          )}
        </div>
        {file ? (
          <div className="space-y-2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <FileSpreadsheet size={13} aria-hidden />
              <span>{file.rows.length} rows · {file.columns.length} columns</span>
              <span className="rounded-md bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--text-dim)]">{file.format}</span>
              {file.document && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-semibold">
                  <FileText size={10} /> {file.document.pageCount} pages · {file.document.tableCount} tables
                </span>
              )}
              <div className="ml-auto flex flex-wrap gap-1">
                <Button variant="ghost" size="sm" onClick={onInspect}><Eye size={13} /> Inspect</Button>
                <Button variant="ghost" size="sm" onClick={onLink}><Link2 size={13} /> Link</Button>
                <Button variant="ghost" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
                  {busy ? 'Reading…' : 'Replace'}
                </Button>
              </div>
            </div>
            {file.document?.fields.length ? (
              <div className="flex flex-wrap gap-1.5">
                {file.document.fields.slice(0, 4).map((field) => (
                  <span key={`${field.label}:${field.value}`} className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-[10px]">
                    <b className="text-[var(--text-dim)]">{field.label}</b> {field.value}
                  </span>
                ))}
              </div>
            ) : null}
            {(file.links ?? []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(file.links ?? []).map((link) => (
                  <span key={link.id} className="inline-flex items-center gap-1 rounded-md border border-[rgba(14,116,144,0.35)] bg-[rgba(14,116,144,0.08)] px-2 py-1 text-[10px] font-semibold text-[var(--accent)]">
                    <Link2 size={10} /> {link.label} · {link.columns.length} cols · {link.matched} matched
                    <button type="button" className="rounded p-0.5 hover:bg-[var(--surface-hover)]" onClick={() => onRemoveLink(link.id)} aria-label={`Remove linked data ${link.label}`}>
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="flex w-full flex-col items-center gap-1.5 px-4 py-7 text-center"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            aria-label={`Upload file ${side}, ${formatHint()}`}
          >
            <Upload size={18} className="text-[var(--accent)]" aria-hidden />
            <span className="text-sm font-bold">{busy ? 'Reading…' : `Drop file ${side}`}</span>
            <span className="text-xs text-[var(--text-muted)]">{formatHint()}</span>
          </button>
        )}
        {file && file.groups.length > 0 && (
          <div className="border-t border-[var(--border)] px-4 py-3">
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
              {file.groups.length} {unitNoun(file.format, file.groups.length)} detected
              {(file.selectedGroups ?? []).length > 1 ? ` · ${file.selectedGroups.length} combined` : ''}
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Choose ${unitNoun(file.format, 2)} to compare`}>
              {file.groups.map((g) => {
                const on = (file.selectedGroups ?? [file.selectedGroup]).includes(g.name)
                const empty = g.rows.length === 0
                return (
                  <button
                    key={g.name}
                    type="button"
                    disabled={empty}
                    aria-pressed={on}
                    title={[g.source ? SOURCE_LABEL[g.source] ?? g.source : '', typeof g.confidence === 'number' ? `${Math.round(g.confidence * 100)}% confidence` : '', ...(g.warnings ?? []), `${g.rowCount} rows`].filter(Boolean).join(' · ')}
                    onClick={() => onSelectGroup(g.name)}
                    className={`rounded-lg border px-2.5 py-1 text-left text-[11px] font-semibold transition ${
                      empty
                        ? 'cursor-not-allowed border-[var(--border)] text-[var(--text-muted)] opacity-50'
                        : on
                          ? 'border-[var(--accent)] bg-[rgba(14,116,144,0.12)] text-[var(--text)]'
                          : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-dim)] hover:border-[var(--accent)]'
                    }`}
                  >
                    {g.name}
                    <span className="ml-1 font-normal text-[var(--text-muted)]">{empty ? 'empty' : `${g.rowCount}`}</span>
                    {typeof g.confidence === 'number' && !empty && (
                      <span className={`ml-1 text-[9px] ${g.confidence < 0.6 ? 'text-[var(--warn)]' : 'text-[var(--accent-3)]'}`}>{Math.round(g.confidence * 100)}%</span>
                    )}
                  </button>
                )
              })}
            </div>
            {file.groups.some((g) => g.warnings?.length) && (
              <p className="mt-2 text-[11px] text-[var(--warn)]">
                {file.groups.filter((g) => g.warnings?.length).map((g) => `${g.name}: ${g.warnings!.join(' ')}`).join(' · ')}
              </p>
            )}
          </div>
        )}
      </GlassCard>
    </div>
  )
}

function KeyPicker({
  label, columns, values, multi, onChange,
}: {
  label: string
  columns: string[]
  values: string[]
  multi: boolean
  onChange: (next: string[]) => void
}) {
  const setAt = (i: number, v: string) => {
    const next = [...values]
    next[i] = v
    onChange(next)
  }
  return (
    <div>
      <div className="mb-1.5 text-xs font-semibold text-[var(--text-dim)]">{label}</div>
      <div className="space-y-1.5">
        {(multi ? values : values.slice(0, 1)).map((v, i) => (
          <Select key={i} className="input" value={v} onChange={(e) => setAt(i, e.target.value)}>
            <option value="">Select…</option>
            {columns.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        ))}
      </div>
      {multi && (
        <button type="button" className="mt-1.5 text-xs font-semibold text-[var(--accent)] hover:underline" onClick={() => onChange([...values, ''])}>
          Add another column
        </button>
      )}
    </div>
  )
}

function PairRow({
  pair, kind, unitA, unitB, unitValue, onUnit, onRemove,
}: {
  pair: ColumnPair
  kind: ValueKind
  unitA: UnitDef | null
  unitB: UnitDef | null
  unitValue: string
  onUnit: (v: string) => void
  onRemove: () => void
}) {
  const targetOptions =
    unitA?.kind === 'temperature' || unitB?.kind === 'temperature'
      ? TEMPERATURE_TARGETS
      : UNITS.filter((u) => u.kind === (unitA?.kind ?? unitB?.kind))
  return (
    <tr className="border-t border-[var(--border)]">
      <td className="py-2 pr-3 font-semibold">{pair.baseCol}</td>
      <td className="py-2 text-[var(--text-muted)]"><ArrowRight size={12} aria-hidden /></td>
      <td className="py-2 pr-3 font-semibold">{pair.compareCol}</td>
      <td className="py-2 pr-3 text-xs text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1">{TYPE_ICON[kind]} {kind}</span>
      </td>
      <td className="py-2 pr-3">
        {(unitA || unitB) ? (
          <Select className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs" value={unitValue} onChange={(e) => onUnit(e.target.value)}>
            <option value="auto">Auto ({(unitA ?? unitB)?.label ?? 'none'})</option>
            {targetOptions.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
          </Select>
        ) : (
          <span className="text-xs text-[var(--text-muted)]">—</span>
        )}
      </td>
      <td className="py-2 text-right">
        <button type="button" className="rounded-md p-1 text-[var(--danger)] hover:bg-[var(--surface-hover)]" onClick={onRemove} aria-label={`Remove ${pair.baseCol}`}>
          <X size={14} />
        </button>
      </td>
    </tr>
  )
}

function ResultTable({
  rows, pairs, reviewed, onToggleReview,
}: {
  rows: VerifyOutcome['rows']
  pairs: ColumnPair[]
  reviewed: Set<string>
  onToggleReview: (key: string) => void
}) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="Nothing in this view"
        description="Try another count at the top, or clear the search."
        icon={<CheckCircle2 size={28} className="text-[var(--accent-3)]" />}
      />
    )
  }
  const shown = rows.slice(0, ROW_CAP)
  return (
    <div className="table-container" tabIndex={0} aria-label="Comparison results">
      <table className="data-table">
        <caption className="sr-only">
          {shown.length} compared rows. Different values are marked in the Result column and in each pair of A/B cells.
        </caption>
        <thead>
          <tr>
            <th scope="col">Key</th>
            <th scope="col">Result</th>
            {pairs.map((p) => (
              <th key={`${p.baseCol}:${p.compareCol}`} scope="col">{p.baseCol === p.compareCol ? p.baseCol : `${p.baseCol} / ${p.compareCol}`}</th>
            ))}
            <th scope="col">Reviewed</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const rk = `${r.key}|${r.cells[0]?.column ?? ''}`
            return (
              <tr key={`${r.baseIdx}:${r.compareIdx}:${r.key}`}>
                <td className="font-semibold">{r.key}</td>
                <td>
                  <StatusBadge tone={statusTone(r.status)}>{statusLabel(r.status)}</StatusBadge>
                </td>
                {pairs.map((p) => {
                  const cell = r.cells.find((c) => c.column === p.baseCol || c.column === `${p.baseCol} ↔ ${p.compareCol}` || c.column === p.compareCol)
                  const a = cell?.baseValue || (r.status === 'missing_in_base' ? '' : '—')
                  const b = cell?.compareValue || (r.status === 'missing_in_compare' ? '' : '—')
                  const diff = cell?.status === 'mismatch'
                  return (
                    <td key={`${p.baseCol}:${p.compareCol}`} className="cell-wrap">
                      <div className="flex flex-col gap-0.5 text-xs">
                        <span>
                          <span className="mr-1 text-[10px] font-bold text-[var(--accent)]">A</span>
                          <span className={diff ? 'font-semibold text-[var(--danger)]' : ''}>{a || '—'}</span>
                          {diff && <span className="sr-only"> differs</span>}
                        </span>
                        <span>
                          <span className="mr-1 text-[10px] font-bold text-[var(--accent-2)]">B</span>
                          <span className={diff ? 'font-semibold text-[var(--danger)]' : ''}>{b || '—'}</span>
                        </span>
                        {diff && cell?.type === 'number' && cell.delta !== null && cell.delta !== undefined && (
                          <span className="text-[10px] font-bold tabular-nums text-[var(--danger)]">
                            Δ {cell.delta > 0 ? '+' : ''}{Math.round(cell.delta * 100) / 100}
                            {cell.deltaPct !== null && cell.deltaPct !== undefined ? ` (${cell.deltaPct > 0 ? '+' : ''}${Math.round(cell.deltaPct * 100) / 100}%)` : ''}
                          </span>
                        )}
                        {diff && cell?.type === 'date' && cell.deltaDays !== null && cell.deltaDays !== undefined && (
                          <span className="text-[10px] font-bold tabular-nums text-[var(--danger)]">
                            Δ {cell.deltaDays > 0 ? '+' : ''}{Math.round(cell.deltaDays * 10) / 10} days
                          </span>
                        )}
                        {cell?.unitNote && <span className="text-[9px] text-[var(--text-muted)]">{cell.unitNote}</span>}
                      </div>
                    </td>
                  )
                })}
                <td>
                  {r.status === 'mismatch' ? (
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={reviewed.has(rk)} onChange={() => onToggleReview(rk)} />
                      <span className="sr-only">Mark {r.key} reviewed</span>
                      {reviewed.has(rk) ? 'Yes' : ''}
                    </label>
                  ) : (
                    <span className="text-[var(--text-muted)]">—</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {rows.length > ROW_CAP && (
        <div className="px-4 py-2 text-xs text-[var(--text-muted)]">Showing first {ROW_CAP} of {rows.length}. Search or export to see the rest.</div>
      )}
    </div>
  )
}
