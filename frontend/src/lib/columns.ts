import { useCallback, useEffect, useState } from 'react'

function persist(storageKey: string, next: Set<string>) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify([...next]))
  } catch {
    // storage unavailable — visibility stays in memory
  }
}

export type ColumnPriority = 1 | 2 | 3 | 4 | 5

/**
 * Minimum viewport width at which a priority tier is shown.
 * Priority 1 is the non-negotiable core; 5 is detail for very wide screens.
 */
export const COLUMN_BREAKPOINTS: Record<ColumnPriority, number> = {
  1: 0,
  2: 1200,
  3: 1600,
  4: 2000,
  5: 2400,
}

export function prioritiesFrom(defs: Array<{ key: string; priority?: ColumnPriority }>): Record<string, ColumnPriority> {
  return Object.fromEntries(defs.map((def) => [def.key, def.priority ?? 1])) as Record<string, ColumnPriority>
}

/**
 * Per-module column visibility, persisted to localStorage.
 * The set of columns rendered today is passed as `defaultVisible`; anything
 * else in `allKeys` is optional and can be revealed by the user.
 *
 * `priorities` adds responsive behaviour: lower-priority columns are hidden
 * automatically when the viewport cannot show them, without losing the user's
 * saved column choice. `show()` is the table-facing result; `selected()` is the
 * user's saved choice for the Columns menu.
 */
export function useColumnVisibility(
  storageKey: string,
  allKeys: string[],
  defaultVisible: string[],
  priorities: Record<string, ColumnPriority> = {},
) {
  const [visible, setVisible] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (raw) {
        const arr = JSON.parse(raw) as string[]
        const clean = arr.filter((k) => allKeys.includes(k))
        if (clean.length > 0) return new Set(clean)
      }
    } catch {
      // fall through to defaults
    }
    return new Set(defaultVisible)
  })
  const [viewport, setViewport] = useState(() => (typeof window === 'undefined' ? 1920 : window.innerWidth))

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const allowed = useCallback(
    (key: string) => {
      const priority = priorities[key] ?? 1
      return viewport >= COLUMN_BREAKPOINTS[priority]
    },
    [priorities, viewport],
  )

  const toggle = useCallback(
    (key: string) => {
      setVisible((prev) => {
        if (prev.has(key) && prev.size <= 1) return prev // keep at least one column visible
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        persist(storageKey, next)
        return next
      })
    },
    [storageKey],
  )

  const reset = useCallback(() => {
    const next = new Set(defaultVisible)
    setVisible(next)
    persist(storageKey, next)
  }, [storageKey, defaultVisible])

  const selected = useCallback((key: string) => visible.has(key), [visible])
  // Manually-added columns are explicit intent; do not auto-hide them.
  const show = useCallback(
    (key: string) => visible.has(key) && (!defaultVisible.includes(key) || allowed(key)),
    [visible, allowed, defaultVisible],
  )
  const autoHiddenCount = [...visible].filter(
    (key) => defaultVisible.includes(key) && !allowed(key),
  ).length

  const hasExtra = [...visible].some((key) => !defaultVisible.includes(key))

  return { show, selected, toggle, reset, hiddenCount: allKeys.length - visible.size, autoHiddenCount, hasExtra }
}
