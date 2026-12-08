import type { KeyMode, MatchStrategy } from './deltaEngine'


export interface SavedPair {
  baseCol: string
  compareCol: string
  targetUnit: string
}

export interface SavedDeltaMethod {
  id: string
  name: string
  strategy: MatchStrategy
  baseCols: string[]
  compareCols: string[]
  pairs: SavedPair[]
  numericTolerance: string
  dateToleranceDays: string
  keyMode?: KeyMode
  cadence?: 'one-off' | 'daily' | 'weekly' | 'monthly' | 'quarterly'
  createdAt: string
}

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `method-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

let methods: SavedDeltaMethod[] = []

try {
  localStorage.removeItem('prl-eoms-delta-methods')
} catch {
  // storage unavailable — nothing to purge
}

export function loadDeltaMethods(): SavedDeltaMethod[] {
  return [...methods]
}

export function saveDeltaMethod(input: Omit<SavedDeltaMethod, 'id' | 'createdAt'> & { id?: string }): SavedDeltaMethod[] {
  const next: SavedDeltaMethod = {
    id: input.id ?? uid(),
    name: input.name.trim() || 'Untitled method',
    strategy: input.strategy,
    baseCols: input.baseCols,
    compareCols: input.compareCols,
    pairs: input.pairs,
    numericTolerance: input.numericTolerance,
    dateToleranceDays: input.dateToleranceDays,
    keyMode: input.keyMode ?? 'smart',
    cadence: input.cadence ?? 'one-off',
    createdAt: new Date().toISOString(),
  }
  const without = methods.filter((m) => m.id !== next.id && m.name.toLowerCase() !== next.name.toLowerCase())
  methods = [next, ...without].slice(0, 40)
  return [...methods]
}

export function deleteDeltaMethod(id: string): SavedDeltaMethod[] {
  methods = methods.filter((m) => m.id !== id)
  return [...methods]
}

export function clearDeltaMethods(): void {
  methods = []
}

export function methodGaps(m: SavedDeltaMethod, colsA: string[], colsB: string[]): string[] {
  const missing: string[] = []
  for (const c of m.baseCols) {
    if (!colsA.includes(c)) missing.push(`A: ${c}`)
  }
  for (const c of m.compareCols) {
    if (!colsB.includes(c)) missing.push(`B: ${c}`)
  }
  return missing
}
