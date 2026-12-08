import { getSupabase } from '../config/supabase.js'

const CACHE_MS = 10_000
const cache = new Map<string, { value: string | null; at: number }>()

export async function getSetting(key: string): Promise<string | null> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const supabase = getSupabase()
  const { data } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle()
  const value = (data as { value?: string } | null)?.value ?? null
  cache.set(key, { value, at: Date.now() })
  return value
}

export async function getBooleanSetting(key: string, fallback = false): Promise<boolean> {
  const raw = await getSetting(key)
  if (raw == null || raw === '') return fallback
  const value = raw.trim().toLowerCase()
  return value === 'true' || value === '1' || value === 'yes' || value === 'on'
}

export async function getNumberSetting(key: string, fallback = 0): Promise<number> {
  const raw = await getSetting(key)
  if (raw == null || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

export async function getSettingsMap(): Promise<Record<string, string>> {
  const supabase = getSupabase()
  const { data } = await supabase.from('app_settings').select('key, value')
  const map: Record<string, string> = {}
  for (const row of data ?? []) {
    map[(row as { key: string }).key] = (row as { value: string }).value
  }
  return map
}

export async function upsertSetting(key: string, value: string): Promise<void> {
  const supabase = getSupabase()
  const { error } = await supabase.from('app_settings').upsert({ key, value }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  cache.delete(key)
}
