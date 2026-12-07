import { useEffect, useMemo, useState } from 'react'
import { ScrollText, Clock, Users } from 'lucide-react'
import { apiGet } from '../lib/api'
import { todayCalendarYmd } from '../lib/calendarDate'
import { formatDateTime, timeAgo } from '../lib/format'
import { useToast } from '../components/ui/Toast'
import PageHeader from '../components/PageHeader'
import GlassCard from '../components/ui/GlassCard'
import EmptyState from '../components/ui/EmptyState'
import Button from '../components/ui/Button'
import DataToolbar from '../components/ui/DataToolbar'
import ColumnsButton from '../components/ui/ColumnsButton'
import AdvancedFilter from '../components/ui/AdvancedFilter'
import SummaryCards from '../components/ui/SummaryCards'
import { useColumnVisibility, prioritiesFrom, type ColumnPriority } from '../lib/columns'
import { applyFilters, type FilterColumnDef, type FilterLogic, type FilterState } from '../lib/filters'
import { sortRows, dateSortValue, type SortDirection } from '../lib/export'
import SortableTh from '../components/ui/SortableTh'

interface AuditEntry {
  id: string
  timestamp: string
  user_email: string | null
  action: string
  entity_type: string | null
  entity_id: string | null
  summary: string | null
}

const AUDIT_COLUMN_DEFS: Array<{ key: string; label: string; priority: ColumnPriority }> = [
  { key: 'action', label: 'Action', priority: 1 },
  { key: 'entity', label: 'Entity', priority: 1 },
  { key: 'entity_id', label: 'Entity ID', priority: 4 },
  { key: 'summary', label: 'Summary', priority: 1 },
  { key: 'user', label: 'User', priority: 2 },
  { key: 'when', label: 'When', priority: 2 },
  { key: 'exact_time', label: 'Exact Time', priority: 5 },
]

const AUDIT_DEFAULT_COLUMNS = ['action', 'entity', 'summary', 'user', 'when']

const AUDIT_FILTER_COLUMNS: FilterColumnDef[] = [
  { key: 'action', label: 'Action', type: 'select' },
  { key: 'entity_type', label: 'Entity', type: 'select' },
  { key: 'entity_id', label: 'Entity ID', type: 'text' },
  { key: 'summary', label: 'Summary', type: 'text' },
  { key: 'user', label: 'User', type: 'text' },
  { key: 'timestamp', label: 'When', type: 'date' },
]

const ACTION_TONES: Record<string, string> = {
  create: 'badge-ok',
  approve: 'badge-ok',
  login: 'badge-info',
  update: 'badge-warn',
  generatepo: 'badge-purple',
  import: 'badge-purple',
  sendfollowups: 'badge-purple',
  senddiscrepancy: 'badge-purple',
  reject: 'badge-err',
  delete: 'badge-err',
}

function actionBadge(action: string): string {
  return ACTION_TONES[action.toLowerCase()] ?? 'badge-neutral'
}

export default function AuditLogPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<FilterState[]>([])
  const [filterLogic, setFilterLogic] = useState<FilterLogic>('and')
  const [sortBy, setSortBy] = useState('timestamp')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')
  const onSort = (key: string, dir: SortDirection) => {
    setSortBy(key)
    setSortDir(dir)
  }
  const col = useColumnVisibility(
    'prl-eoms-cols-audit-log-v2',
    AUDIT_COLUMN_DEFS.map((c) => c.key),
    AUDIT_DEFAULT_COLUMNS,
    prioritiesFrom(AUDIT_COLUMN_DEFS),
  )
  const toast = useToast()

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const d = await apiGet<{ auditLog: AuditEntry[]; total?: number; hasMore?: boolean }>(
          '/api/audit-log?limit=200&offset=0',
        )
        if (cancelled) return
        setEntries(d.auditLog)
        setTotal(d.total ?? d.auditLog.length)
        setHasMore(Boolean(d.hasMore))
      } catch (e) {
        if (!cancelled) toast.error('Failed to load audit log', (e as Error).message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [toast])

  const loadMore = async () => {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const d = await apiGet<{ auditLog: AuditEntry[]; total?: number; hasMore?: boolean }>(
        `/api/audit-log?limit=200&offset=${entries.length}`,
      )
      setEntries((prev) => [...prev, ...d.auditLog])
      setTotal(d.total ?? entries.length + d.auditLog.length)
      setHasMore(Boolean(d.hasMore))
    } catch (e) {
      toast.error('Failed to load older events', (e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  const actions = useMemo(
    () => Array.from(new Set(entries.map((e) => e.action))).sort(),
    [entries],
  )
  const entityTypes = useMemo(
    () => Array.from(new Set(entries.map((e) => e.entity_type ?? '').filter(Boolean))).sort(),
    [entries],
  )

  const filterColumns = useMemo<FilterColumnDef[]>(
    () =>
      AUDIT_FILTER_COLUMNS.map((c) =>
        c.key === 'action'
          ? { ...c, options: actions.map((a) => ({ value: a, label: a })) }
          : c.key === 'entity_type'
            ? { ...c, options: entityTypes.map((t) => ({ value: t, label: t })) }
            : c,
      ),
    [actions, entityTypes],
  )

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    const searched = q
      ? entries.filter((e) =>
          `${e.summary ?? ''} ${e.entity_id ?? ''} ${e.user_email ?? ''}`.toLowerCase().includes(q),
        )
      : entries
    return applyFilters(searched, filters, filterColumns, (e, key) =>
      key === 'user' ? e.user_email : (e as unknown as Record<string, string | null>)[key] ?? null,
    filterLogic)
  }, [entries, search, filters, filterColumns, filterLogic])

  const sorted = useMemo(
    () =>
      sortRows(
        filtered,
        sortBy || null,
        sortDir,
        (row, key) =>
          key === 'timestamp' || key === 'when' || key === 'exact_time'
            ? dateSortValue(row.timestamp)
            : key === 'user'
              ? String(row.user_email ?? '')
              : key === 'entity'
                ? String(row.entity_type ?? '')
                : String((row as unknown as Record<string, string | null>)[key] ?? ''),
      ),
    [filtered, sortBy, sortDir],
  )

  const usersCount = useMemo(() => new Set(filtered.map((e) => e.user_email ?? 'system')).size, [filtered])
  const todayCount = useMemo(() => {
    const today = todayCalendarYmd()
    return filtered.filter((e) => todayCalendarYmd(new Date(e.timestamp)) === today).length
  }, [filtered])

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Log"
        description="Immutable trail of every action across the system."
        actions={<span className="badge badge-info"><ScrollText size={13} /> {total} events</span>}
      />

      <SummaryCards
        items={[
          {
            label: 'Events Shown',
            value: String(filtered.length),
            sub: `of ${total} total`,
            icon: <ScrollText size={16} />,
            tone: 'primary',
          },
          {
            label: 'Today',
            value: String(todayCount),
            sub: 'events logged today',
            icon: <Clock size={16} />,
            tone: 'warn',
          },
          {
            label: 'Distinct Users',
            value: String(usersCount),
            sub: 'in current view',
            icon: <Users size={16} />,
            tone: 'purple',
          },
        ]}
      />

      <DataToolbar
        search={{ value: search, onChange: setSearch, placeholder: 'Search summary, entity id, user…' }}
        filterBar={<AdvancedFilter columns={filterColumns} filters={filters} onChange={setFilters} logic={filterLogic} onLogicChange={setFilterLogic} />}
        sort={{
          columns: [
            { key: 'timestamp', label: 'When' },
            { key: 'action', label: 'Action' },
            { key: 'entity', label: 'Entity' },
            { key: 'user', label: 'User' },
          ],
          value: sortBy,
          direction: sortDir,
          onValueChange: setSortBy,
          onDirectionChange: setSortDir,
        }}
        resultsCount={sorted.length}
      >
        <ColumnsButton
          columns={AUDIT_COLUMN_DEFS}
          isVisible={col.selected}
          onToggle={col.toggle}
          onReset={col.reset}
          hiddenCount={col.hiddenCount}
          autoHiddenCount={col.autoHiddenCount}
        />
      </DataToolbar>

      <GlassCard className="overflow-hidden">
        <div className={`table-scroll${col.hasExtra ? ' has-extra' : ''}`}>
          <table className="data-table">
            <thead>
              <tr>
                {col.show('action') && <SortableTh label="Action" columnKey="action" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('entity') && <SortableTh label="Entity" columnKey="entity" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('entity_id') && <SortableTh label="Entity ID" columnKey="entity_id" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('summary') && <th>Summary</th>}
                {col.show('user') && <SortableTh label="User" columnKey="user" sortKey={sortBy} direction={sortDir} onSort={onSort} />}
                {col.show('when') && <SortableTh label="When" columnKey="timestamp" sortKey={sortBy} direction={sortDir} onSort={onSort} preferDesc align="right" />}
                {col.show('exact_time') && <SortableTh label="Exact Time" columnKey="exact_time" sortKey={sortBy} direction={sortDir} onSort={onSort} preferDesc align="right" />}
              </tr>
            </thead>
            <tbody>
              {sorted.map((e) => (
                <tr key={e.id}>
                  {col.show('action') && (
                    <td>
                      <span className={`badge ${actionBadge(e.action)}`}>{e.action}</span>
                    </td>
                  )}
                  {col.show('entity') && <td className="text-xs">{e.entity_type ?? '—'}</td>}
                  {col.show('entity_id') && (
                    <td className="font-mono text-[0.65rem]">{e.entity_id ? e.entity_id.slice(0, 8) : '—'}</td>
                  )}
                  {col.show('summary') && <td className="cell-wrap max-w-md">{e.summary ?? '—'}</td>}
                  {col.show('user') && <td className="text-xs">{e.user_email ?? 'system'}</td>}
                  {col.show('when') && (
                    <td className="text-right text-xs font-semibold">{timeAgo(e.timestamp)}</td>
                  )}
                  {col.show('exact_time') && (
                    <td className="text-right text-[0.65rem] text-[var(--text-muted)]">
                      {formatDateTime(e.timestamp)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && filtered.length === 0 && (
          <EmptyState
            title="No audit events match"
            description="Adjust the filters or search to see more of the trail."
            icon={<ScrollText size={28} />}
          />
        )}
        {hasMore && (
          <div className="flex items-center justify-center gap-3 border-t border-[var(--border)] p-3">
            <span className="text-xs text-[var(--text-muted)]">
              Showing {entries.length} of {total}
            </span>
            <Button variant="ghost" size="sm" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load older events'}
            </Button>
          </div>
        )}
      </GlassCard>
    </div>
  )
}
