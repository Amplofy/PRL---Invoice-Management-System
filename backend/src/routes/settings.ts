import { Router } from 'express'
import { getSupabase } from '../config/supabase.js'
import { authRequired, requireRole } from '../middleware/auth.js'
import { upsertSetting } from '../services/settingsService.js'
import { audit } from '../services/auditService.js'

export const settingsRouter = Router()

settingsRouter.get('/', authRequired, async (_req, res, next) => {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase.from('app_settings').select('key, value').order('key')
    if (error) {
      throw new Error(`Failed to load settings: ${error?.message}`)
    }
    const settings = (data ?? []).filter((row) => !['fy_lock_password', 'archive_settings'].includes((row as { key?: string }).key ?? ''))
    res.json({ settings })
  } catch (err) {
    next(err)
  }
})

settingsRouter.put('/', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const entries = (req.body?.settings ?? []) as { key: string; value: string }[]
    if (!Array.isArray(entries) || !entries.length) {
      res.status(400).json({ error: 'settings array is required' })
      return
    }
    let updated = 0
    for (const entry of entries) {
      if (!entry?.key || entry.key === 'fy_lock_password' || entry.key === 'archive_settings') continue
      await upsertSetting(entry.key, String(entry.value ?? '').slice(0, 200_000))
      updated++
    }
    await audit('Update', 'Settings', 'app_settings', `Updated ${updated} application settings`)
    res.json({ ok: true, updated })
  } catch (err) {
    next(err)
  }
})
