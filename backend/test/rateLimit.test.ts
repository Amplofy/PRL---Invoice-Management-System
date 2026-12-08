import assert from 'node:assert/strict'
import { describe, it, beforeEach } from 'node:test'
import type { NextFunction, Request, Response } from 'express'
import { rateLimit, resetRateLimits } from '../src/middleware/rateLimit.js'

function mockRes() {
  const headers: Record<string, string> = {}
  let statusCode = 200
  let payload: unknown = null
  const res = {
    setHeader(name: string, value: string) {
      headers[name] = value
      return res
    },
    status(code: number) {
      statusCode = code
      return res
    },
    json(body: unknown) {
      payload = body
      return res
    },
  }
  return {
    res: res as unknown as Response,
    headers,
    get statusCode() {
      return statusCode
    },
    get payload() {
      return payload
    },
  }
}

function mockReq(ip = '203.0.113.9') {
  return { ip, socket: {} } as unknown as Request
}

describe('rateLimit', () => {
  beforeEach(() => resetRateLimits())

  it('allows requests up to the limit and rejects the next one', () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 2, keyPrefix: 'test' })
    let nextCalls = 0
    const next = (() => {
      nextCalls += 1
    }) as NextFunction

    const first = mockRes()
    limiter(mockReq(), first.res, next)
    const second = mockRes()
    limiter(mockReq(), second.res, next)
    const third = mockRes()
    limiter(mockReq(), third.res, next)

    assert.equal(nextCalls, 2)
    assert.equal(third.statusCode, 429)
    assert.equal(third.headers['RateLimit-Remaining'], '0')
    assert.ok(Number(third.headers['Retry-After']) > 0)
  })

  it('keeps separate counters per client IP', () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 1, keyPrefix: 'ip-test' })
    let nextCalls = 0
    const next = (() => {
      nextCalls += 1
    }) as NextFunction

    limiter(mockReq('198.51.100.1'), mockRes().res, next)
    limiter(mockReq('198.51.100.2'), mockRes().res, next)

    assert.equal(nextCalls, 2)
  })
})
