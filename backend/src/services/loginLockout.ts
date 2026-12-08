import { sharedCommand, sharedPipeline, sharedStoreEnabled } from './sharedStore.js'

export const LOCKOUT_LIMIT = 5
export const LOCKOUT_MS = 15 * 60 * 1000

export type LockoutState = {
  failures: number
  locked: boolean
  remainingMs: number
  remainingAttempts: number
}

type Entry = {
  failures: number
  lockedUntil: number | null
}

const store = new Map<string, Entry>()
const MAX_ENTRIES = 10_000

function prune(now: number): void {
  if (store.size <= MAX_ENTRIES) return
  for (const [key, entry] of store) {
    if (entry.lockedUntil && entry.lockedUntil <= now) store.delete(key)
  }
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value
    if (oldest === undefined) break
    store.delete(oldest)
  }
}

export function normalizeLoginEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase()
}

export function lockoutMessage(remainingMs: number): string {
  const mins = Math.max(1, Math.ceil(remainingMs / 60_000))
  return `Too many failed sign-in attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`
}

function read(email: string, now: number): Entry {
  const current = store.get(email)
  if (!current) return { failures: 0, lockedUntil: null }
  if (current.lockedUntil && current.lockedUntil <= now) {
    const reset = { failures: 0, lockedUntil: null }
    store.set(email, reset)
    return reset
  }
  return current
}

function toState(entry: Entry, now: number): LockoutState {
  const remainingMs = entry.lockedUntil ? Math.max(0, entry.lockedUntil - now) : 0
  const locked = remainingMs > 0
  return {
    failures: entry.failures,
    locked,
    remainingMs,
    remainingAttempts: locked ? 0 : Math.max(0, LOCKOUT_LIMIT - entry.failures),
  }
}

export function lockoutStatus(email: string, now = Date.now()): LockoutState {
  const key = normalizeLoginEmail(email)
  if (!key) return { failures: 0, locked: false, remainingMs: 0, remainingAttempts: LOCKOUT_LIMIT }
  return toState(read(key, now), now)
}

export function recordLoginFailure(email: string, now = Date.now()): LockoutState {
  const key = normalizeLoginEmail(email)
  if (!key) return { failures: 0, locked: false, remainingMs: 0, remainingAttempts: LOCKOUT_LIMIT }
  const current = read(key, now)
  if (current.lockedUntil && current.lockedUntil > now) return toState(current, now)
  const failures = current.failures + 1
  const next: Entry = {
    failures,
    lockedUntil: failures >= LOCKOUT_LIMIT ? now + LOCKOUT_MS : null,
  }
  store.set(key, next)
  prune(now)
  return toState(next, now)
}

export function recordLoginSuccess(email: string): void {
  const key = normalizeLoginEmail(email)
  if (!key) return
  store.delete(key)
}

export function resetLockoutStore(): void {
  store.clear()
}

function failureKey(email: string): string {
  return `login-fail:${email}`
}

function lockKey(email: string): string {
  return `login-lock:${email}`
}

/** Shared-store variants. They fall back to the in-process store when Redis is unavailable. */
export async function lockoutStatusShared(email: string, now = Date.now()): Promise<LockoutState> {
  const key = normalizeLoginEmail(email)
  if (!key || !sharedStoreEnabled()) return lockoutStatus(key, now)
  try {
    const [ttlRaw, failuresRaw] = await sharedPipeline<number | string>([
      ['PTTL', lockKey(key)],
      ['GET', failureKey(key)],
    ])
    const ttl = Number(ttlRaw)
    if (ttl > 0) {
      return { failures: LOCKOUT_LIMIT, locked: true, remainingMs: ttl, remainingAttempts: 0 }
    }
    const failures = Number(failuresRaw) || 0
    return {
      failures,
      locked: false,
      remainingMs: 0,
      remainingAttempts: Math.max(0, LOCKOUT_LIMIT - failures),
    }
  } catch {
    return lockoutStatus(key, now)
  }
}

export async function recordLoginFailureShared(email: string, now = Date.now()): Promise<LockoutState> {
  const key = normalizeLoginEmail(email)
  if (!key || !sharedStoreEnabled()) return recordLoginFailure(key, now)
  try {
    const [countRaw] = await sharedPipeline<number | string>([
      ['INCR', failureKey(key)],
      ['PEXPIRE', failureKey(key), LOCKOUT_MS, 'NX'],
    ])
    const failures = Number(countRaw) || 1
    if (failures >= LOCKOUT_LIMIT) {
      await sharedCommand(['SET', lockKey(key), '1', 'PX', LOCKOUT_MS])
      return { failures, locked: true, remainingMs: LOCKOUT_MS, remainingAttempts: 0 }
    }
    return {
      failures,
      locked: false,
      remainingMs: 0,
      remainingAttempts: Math.max(0, LOCKOUT_LIMIT - failures),
    }
  } catch {
    return recordLoginFailure(key, now)
  }
}

export async function recordLoginSuccessShared(email: string): Promise<void> {
  const key = normalizeLoginEmail(email)
  if (!key) return
  if (!sharedStoreEnabled()) {
    recordLoginSuccess(key)
    return
  }
  try {
    await sharedPipeline([['DEL', failureKey(key)], ['DEL', lockKey(key)]])
  } catch {
    recordLoginSuccess(key)
  }
}
