import type { NextFunction, Request, Response } from 'express'
import { sharedPipeline, sharedStoreEnabled } from '../services/sharedStore.js'

type Entry = { count: number; resetAt: number }

const buckets = new Map<string, Entry>()
let requestsSincePrune = 0
let warnedSharedFailure = false

function prune(now: number): void {
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key)
  }
  while (buckets.size > 10_000) {
    const oldest = buckets.keys().next().value
    if (oldest === undefined) break
    buckets.delete(oldest)
  }
}

export interface RateLimitOptions {
  windowMs: number
  max: number
  keyPrefix: string
  message?: string
}

function localHit(key: string, windowMs: number, now: number): Entry {
  const current = buckets.get(key)
  const entry = current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs }
  entry.count += 1
  buckets.set(key, entry)
  return entry
}

function send(
  res: Response,
  next: NextFunction,
  entry: { count: number; resetAt: number },
  max: number,
  message?: string,
): void {
  const now = Date.now()
  const remaining = Math.max(0, max - entry.count)
  res.setHeader('RateLimit-Limit', String(max))
  res.setHeader('RateLimit-Remaining', String(remaining))
  res.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)))

  if (entry.count > max) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    res.setHeader('Retry-After', String(retryAfter))
    res.status(429).json({
      error: message ?? `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`,
      remainingMs: Math.max(0, entry.resetAt - now),
    })
    return
  }
  next()
}

/**
 * Fixed-window limiter. Uses Upstash Redis when configured so limits are shared
 * across instances; otherwise it falls back to this process's memory.
 */
export function rateLimit({ windowMs, max, keyPrefix, message }: RateLimitOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now()
    requestsSincePrune += 1
    if (requestsSincePrune >= 500 || buckets.size > 10_000) {
      prune(now)
      requestsSincePrune = 0
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown'
    const key = `${keyPrefix}:${ip}`

    if (!sharedStoreEnabled()) {
      send(res, next, localHit(key, windowMs, now), max, message)
      return
    }

    void (async () => {
      try {
        const results = await sharedPipeline<number>([
          ['SET', key, 0, 'PX', windowMs, 'NX'],
          ['PEXPIRE', key, windowMs, 'NX'],
          ['INCR', key],
          ['PTTL', key],
        ])
        const count = Number(results[2]) || 1
        const ttl = Number(results[3]) > 0 ? Number(results[3]) : windowMs
        send(res, next, { count, resetAt: now + ttl }, max, message)
      } catch {
        if (!warnedSharedFailure) {
          console.error('[rate-limit] shared store unavailable; using process-local buckets')
          warnedSharedFailure = true
        }
        send(res, next, localHit(key, windowMs, now), max, message)
      }
    })()
  }
}

export function resetRateLimits(): void {
  buckets.clear()
  requestsSincePrune = 0
}
