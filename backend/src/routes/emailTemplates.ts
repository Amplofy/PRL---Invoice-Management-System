import { Router } from 'express'
import { authRequired, requirePermission } from '../middleware/auth.js'
import { getSetting, upsertSetting } from '../services/settingsService.js'
import { audit } from '../services/auditService.js'

export const emailTemplatesRouter = Router()

const SETTING_KEY = 'email_templates'
const KINDS = new Set(['followup', 'discrepancy', 'general'])
const MAX_TEMPLATES = 60

export interface EmailTemplateRecord {
  id: string
  kind: 'followup' | 'discrepancy' | 'general'
  label: string
  subject: string
  body: string
  updatedAt?: string
}

export function parseEmailTemplates(raw: string | null): EmailTemplateRecord[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        id: String(item.id ?? '').trim(),
        kind: (KINDS.has(String(item.kind)) ? String(item.kind) : 'general') as EmailTemplateRecord['kind'],
        label: String(item.label ?? '').trim(),
        subject: String(item.subject ?? ''),
        body: String(item.body ?? ''),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
      }))
      .filter((item) => {
        if (!item.id || !item.label || seen.has(item.id)) return false
        seen.add(item.id)
        return true
      })
      .slice(0, MAX_TEMPLATES)
  } catch {
    return []
  }
}

emailTemplatesRouter.get('/', authRequired, requirePermission('followup.send', 'compare.data'), async (_req, res, next) => {
  try {
    res.json({ templates: parseEmailTemplates(await getSetting(SETTING_KEY)) })
  } catch (err) {
    next(err)
  }
})

emailTemplatesRouter.put('/', authRequired, requirePermission('followup.send', 'compare.data'), async (req, res, next) => {
  try {
    const incoming = req.body?.templates as unknown
    if (!Array.isArray(incoming)) {
      res.status(400).json({ error: 'templates array is required' })
      return
    }
    const seen = new Set<string>()
    const templates: EmailTemplateRecord[] = []
    for (const raw of incoming.slice(0, MAX_TEMPLATES)) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const id = String(item.id ?? '').trim().slice(0, 80)
      const label = String(item.label ?? '').trim().slice(0, 120)
      if (!id || !label || seen.has(id)) continue
      seen.add(id)
      templates.push({
        id,
        kind: (KINDS.has(String(item.kind)) ? String(item.kind) : 'general') as EmailTemplateRecord['kind'],
        label,
        subject: String(item.subject ?? '').slice(0, 500),
        body: String(item.body ?? '').slice(0, 20_000),
        updatedAt: new Date().toISOString(),
      })
    }
    await upsertSetting(SETTING_KEY, JSON.stringify(templates))
    await audit('Update', 'EmailTemplates', null, `Saved ${templates.length} custom email template(s)`)
    res.json({ templates })
  } catch (err) {
    next(err)
  }
})
