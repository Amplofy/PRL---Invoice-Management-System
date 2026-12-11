import { DEFAULT_PO_CONFIG, parsePoTemplate, type PoTemplateConfig } from './poBlueprint'

export interface PoTemplateProfile {
  id: string
  name: string
  description?: string
  config: PoTemplateConfig
  updatedAt?: string
}

export interface PoTemplateLibrary {
  templates: PoTemplateProfile[]
  defaultId: string
}

export const DEFAULT_PO_TEMPLATE_ID = 'standard'

export function newPoTemplateId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `po-${crypto.randomUUID()}`
  return `po-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeConfig(raw: unknown): PoTemplateConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_PO_CONFIG
  return parsePoTemplate(JSON.stringify(raw))
}

function defaultLibrary(legacy?: string | null): PoTemplateLibrary {
  return {
    templates: [
      {
        id: DEFAULT_PO_TEMPLATE_ID,
        name: 'Standard payment order',
        description: 'Default form used for every payment order.',
        config: parsePoTemplate(legacy),
      },
    ],
    defaultId: DEFAULT_PO_TEMPLATE_ID,
  }
}

export function parsePoTemplateLibrary(raw?: string | null, legacy?: string | null): PoTemplateLibrary {
  if (!raw || !raw.trim()) return defaultLibrary(legacy)
  try {
    const parsed = JSON.parse(raw) as { templates?: unknown; defaultId?: unknown }
    if (!parsed || !Array.isArray(parsed.templates)) return defaultLibrary(legacy)
    const seen = new Set<string>()
    const templates: PoTemplateProfile[] = []
    for (const item of parsed.templates) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const id = String(row.id ?? '').trim().slice(0, 80)
      const name = String(row.name ?? '').trim().slice(0, 120)
      if (!id || !name || seen.has(id)) continue
      seen.add(id)
      templates.push({
        id,
        name,
        description: String(row.description ?? '').slice(0, 300),
        config: normalizeConfig(row.config),
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
      })
    }
    if (!templates.length) return defaultLibrary(legacy)
    const requestedDefault = String(parsed.defaultId ?? '')
    return {
      templates,
      defaultId: templates.some((template) => template.id === requestedDefault) ? requestedDefault : templates[0]!.id,
    }
  } catch {
    return defaultLibrary(legacy)
  }
}

export function poTemplateById(library: PoTemplateLibrary, id?: string | null): PoTemplateProfile {
  return library.templates.find((template) => template.id === id)
    ?? library.templates.find((template) => template.id === library.defaultId)
    ?? library.templates[0]!
}

export function poTemplateConfigById(library: PoTemplateLibrary, id?: string | null): PoTemplateConfig {
  return poTemplateById(library, id).config
}

export function poTemplateSettings(library: PoTemplateLibrary): Array<{ key: string; value: string }> {
  const fallback = poTemplateById(library, library.defaultId)
  return [
    { key: 'po_templates', value: JSON.stringify(library) },
    { key: 'po_template_default', value: library.defaultId },
    { key: 'po_template', value: JSON.stringify(fallback.config) },
  ]
}
