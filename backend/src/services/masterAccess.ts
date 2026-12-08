import type { Request } from 'express'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'
import { isAdminRole } from '../middleware/auth.js'
import type { AuthUser } from '../types/index.js'

const PURPOSE = 'master-access'
const TTL_SECONDS = 15 * 60

type MasterPayload = {
  sub?: string
  purpose?: string
}

export function issueMasterAccess(userId: string): { token: string; expiresIn: number } {
  const token = jwt.sign({ purpose: PURPOSE }, env.SUPABASE_JWT_SECRET, {
    subject: userId,
    audience: PURPOSE,
    expiresIn: TTL_SECONDS,
  })
  return { token, expiresIn: TTL_SECONDS }
}

/** Master access is a short-lived server grant, never a boolean supplied by the client. */
export function hasMasterAccess(req: Request): boolean {
  const user = (req as Request & { user?: AuthUser }).user
  if (!user || !isAdminRole(user.role)) return false
  const header = req.headers['x-master-access']
  const token = Array.isArray(header) ? header[0] : header
  if (!token) return false
  try {
    const payload = jwt.verify(token, env.SUPABASE_JWT_SECRET, { algorithms: ['HS256'], audience: PURPOSE }) as MasterPayload
    return payload.purpose === PURPOSE && payload.sub === user.id
  } catch {
    return false
  }
}
