import { Router } from 'express'
import { getAnonSupabase } from '../config/supabase.js'
import { authRequired, isAdminRole } from '../middleware/auth.js'
import { HttpError } from '../middleware/error.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { audit } from '../services/auditService.js'
import { issueMasterAccess } from '../services/masterAccess.js'
import { lockoutMessage, lockoutStatus, recordLoginFailure, recordLoginSuccess } from '../services/loginLockout.js'
import type { AuthUser } from '../types/index.js'

export const masterAccessRouter = Router()

masterAccessRouter.post('/master-access/unlock', authRequired, rateLimit({ windowMs: 15 * 60_000, max: 10, keyPrefix: 'master-unlock' }), async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    const user = (req as { user?: AuthUser }).user
    if (!user || !isAdminRole(user.role)) {
      throw new HttpError(403, 'Master access is restricted to administrators')
    }
    const password = String(req.body?.password ?? '')
    if (!password) throw new HttpError(400, 'Password is required')
    if (password.length > 1024) throw new HttpError(400, 'Password is too long')
    if (!user.email) throw new HttpError(400, 'The signed-in account has no email address')

    const status = lockoutStatus(user.email)
    if (status.locked) {
      res.status(429).json({
        error: lockoutMessage(status.remainingMs),
        remainingMs: status.remainingMs,
        remainingAttempts: 0,
      })
      return
    }

    const anon = getAnonSupabase()
    if (!anon) throw new HttpError(501, 'Password verification is not configured')
    const { error } = await anon.auth.signInWithPassword({ email: user.email, password })
    if (error) {
      const after = recordLoginFailure(user.email)
      if (after.locked) {
        res.status(429).json({
          error: lockoutMessage(after.remainingMs),
          remainingMs: after.remainingMs,
          remainingAttempts: 0,
        })
        return
      }
      throw new HttpError(401, 'Password incorrect')
    }

    recordLoginSuccess(user.email)
    const grant = issueMasterAccess(user.id)
    await audit('MasterAccessGrant', 'User', user.id, 'Master access unlocked for 15 minutes', user.email)
    res.json(grant)
  } catch (err) {
    next(err)
  }
})
