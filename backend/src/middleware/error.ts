import type { NextFunction, Request, Response } from 'express'

export class UnsupportedFormatError extends Error {
  status = 400
  constructor(message = 'Unsupported file format') {
    super(message)
    this.name = 'UnsupportedFormatError'
  }
}

export class NotFoundError extends Error {
  status = 404
  constructor(message = 'Not found') {
    super(message)
    this.name = 'NotFoundError'
  }
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const e = err as { status?: number; message?: string }
  const status = e.status && e.status >= 400 && e.status <= 599 ? e.status : 500
  if (status >= 500) console.error('[error]', err)
  const message = status >= 500 ? 'Internal server error' : e.message || 'Request failed'
  res.status(status).json({ error: message })
}
