import { apiGet, apiPut } from './api'
import type { EmailKind, EmailTemplate } from './emailTemplates'

const KINDS = new Set<EmailKind>(['followup', 'discrepancy', 'general'])

function sanitize(raw: unknown): EmailTemplate[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: EmailTemplate[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const id = String(row.id ?? '').trim()
    const label = String(row.label ?? '').trim()
    if (!id || !label || seen.has(id)) continue
    seen.add(id)
    const kind = String(row.kind ?? 'general') as EmailKind
    out.push({
      id,
      kind: KINDS.has(kind) ? kind : 'general',
      label,
      subject: String(row.subject ?? '').slice(0, 500),
      body: String(row.body ?? '').slice(0, 20_000),
      custom: true,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
    })
  }
  return out
}

export async function loadEmailTemplates(): Promise<EmailTemplate[]> {
  const data = await apiGet<{ templates?: unknown }>('/api/email-templates')
  return sanitize(data.templates)
}

export async function saveEmailTemplates(templates: EmailTemplate[]): Promise<EmailTemplate[]> {
  const payload = templates.map((template) => ({
    id: template.id,
    kind: template.kind,
    label: template.label,
    subject: template.subject,
    body: template.body,
    updatedAt: template.updatedAt,
  }))
  const data = await apiPut<{ templates?: unknown }>('/api/email-templates', { templates: payload })
  return sanitize(data.templates)
}
