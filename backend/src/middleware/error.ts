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
  const e = err as { status?: number; code?: string; message?: string }
  let status = e.status && e.status >= 400 && e.status <= 599 ? e.status : 500
  let message = status >= 500 ? 'Internal server error' : e.message || 'Request failed'
  if (e.code === 'LIMIT_FILE_SIZE') {
    status = 413
    message = 'File is too large. Maximum upload size is 20 MB.'
  } else if (e.code === 'LIMIT_FILE_COUNT' || e.code === 'LIMIT_UNEXPECTED_FILE') {
    status = 400
    message = 'Upload exactly one file.'
  }
  if (status >= 500) console.error('[error]', err)
  res.status(status).json({ error: message })
}
