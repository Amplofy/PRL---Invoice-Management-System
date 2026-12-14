import { access, mkdir, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { env } from '../config/env.js'
import { HttpError } from '../middleware/error.js'
import type { AuthUser } from '../types/index.js'
import { audit } from './auditService.js'
import { getSetting, upsertSetting } from './settingsService.js'

export const ARCHIVE_SETTINGS_KEY = 'archive_settings'

export type ArchiveAccess = 'none' | 'view' | 'save'

export interface ArchiveSettings {
  rootPath: string
  rootLabel: string
  defaultAccess: ArchiveAccess
  roles: Record<string, ArchiveAccess>
  users: Record<string, ArchiveAccess>
  allowLocalSave: boolean
}

const ACCESS_LEVELS = new Set<ArchiveAccess>(['none', 'view', 'save'])

function envRoot(): string {
  return process.env.ARCHIVE_ROOT || env.ARCHIVE_ROOT
}

function envLabel(): string {
  return process.env.ARCHIVE_LABEL || env.ARCHIVE_LABEL
}

export function defaultArchiveSettings(): ArchiveSettings {
  return {
    rootPath: path.resolve(envRoot()),
    rootLabel: envLabel(),
    defaultAccess: 'save',
    roles: {},
    users: {},
    allowLocalSave: true,
  }
}

function normalizeAccess(value: unknown, fallback: ArchiveAccess): ArchiveAccess {
  const text = String(value ?? '').trim().toLowerCase()
  return ACCESS_LEVELS.has(text as ArchiveAccess) ? (text as ArchiveAccess) : fallback
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value === 'boolean') return value
  return !['false', '0', 'no', 'off', ''].includes(String(value).trim().toLowerCase())
}

function normalizeAccessMap(value: unknown): Record<string, ArchiveAccess> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, ArchiveAccess> = {}
  for (const [key, level] of Object.entries(value as Record<string, unknown>)) {
    const name = key.trim().toLowerCase()
    if (!name || name.length > 120) continue
    out[name] = normalizeAccess(level, 'none')
  }
  return out
}

export function parseArchiveSettings(raw: unknown): ArchiveSettings {
  const fallback = defaultArchiveSettings()
  if (!raw) return fallback
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return fallback
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback
  const record = value as Record<string, unknown>
  const rootPath = String(record.rootPath ?? '').trim()
  const rootLabel = String(record.rootLabel ?? '').trim()
  return {
    rootPath: rootPath ? path.resolve(rootPath) : fallback.rootPath,
    rootLabel: rootLabel ? rootLabel.slice(0, 80) : fallback.rootLabel,
    defaultAccess: normalizeAccess(record.defaultAccess, fallback.defaultAccess),
    roles: normalizeAccessMap(record.roles),
    users: normalizeAccessMap(record.users),
    allowLocalSave: normalizeBoolean(record.allowLocalSave, fallback.allowLocalSave),
  }
}

export async function loadArchiveSettings(): Promise<ArchiveSettings> {
  if (!env.SUPABASE_URL) return defaultArchiveSettings()
  try {
    return parseArchiveSettings(await getSetting(ARCHIVE_SETTINGS_KEY))
  } catch {
    return defaultArchiveSettings()
  }
}

export function resolveArchiveAccess(settings: ArchiveSettings, user: AuthUser | undefined): ArchiveAccess {
  if (!user) return 'none'
  if (user.role === 'admin') return 'save'
  const keys = [user.id, user.email?.trim().toLowerCase()].filter((key): key is string => Boolean(key))
  for (const key of keys) {
    const level = settings.users[key] ?? settings.users[key.toLowerCase()]
    if (level) return level
  }
  const roleLevel = settings.roles[user.role]
  if (roleLevel) return roleLevel
  return settings.defaultAccess
}

export function canViewArchive(access: ArchiveAccess): boolean {
  return access === 'view' || access === 'save'
}

export function canSaveArchive(access: ArchiveAccess): boolean {
  return access === 'save'
}

export async function saveArchiveSettings(input: unknown, actor: AuthUser): Promise<ArchiveSettings> {
  const settings = parseArchiveSettings(input)
  const root = settings.rootPath.trim()
  if (!root || root.length > 1000 || root.includes('\u0000')) {
    throw new HttpError(400, 'Enter a valid archive root path.')
  }
  if (!env.SUPABASE_URL) throw new HttpError(501, 'Archive settings need the database connection.')

  try {
    await mkdir(root, { recursive: true })
    const info = await stat(root)
    if (!info.isDirectory()) throw new Error('not a directory')
    await access(root, constants.W_OK)
  } catch {
    throw new HttpError(400, `The archive root is not writable: ${root}`)
  }

  await upsertSetting(ARCHIVE_SETTINGS_KEY, JSON.stringify(settings))
  await audit(
    'archive.settings_updated',
    'settings',
    null,
    `Archive root: ${settings.rootPath} · default access: ${settings.defaultAccess}`,
    actor.email ?? actor.id,
  )
  return settings
}
