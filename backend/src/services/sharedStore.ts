import { env } from '../config/env.js'

const baseUrl = env.UPSTASH_REDIS_REST_URL.replace(/\/+$/, '')
const token = env.UPSTASH_REDIS_REST_TOKEN

export function sharedStoreEnabled(): boolean {
  return Boolean(baseUrl && token)
}

async function request<T>(path: string, body: unknown): Promise<T> {
  if (!baseUrl || !token) throw new Error('Shared store is not configured')
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(2_000),
  })
  if (!res.ok) throw new Error(`Shared store request failed with HTTP ${res.status}`)
  const payload = (await res.json()) as { result?: T; error?: string }
  if (payload.error) throw new Error('Shared store command failed')
  return payload.result as T
}

export function sharedCommand<T = unknown>(command: Array<string | number>): Promise<T> {
  return request<T>('', command)
}

export function parsePipelineResults<T = unknown>(payload: unknown): T[] {
  if (!Array.isArray(payload)) throw new Error('Shared store returned an invalid pipeline response')
  return payload.map((item) => {
    const row = item as { result?: T; error?: string } | null
    if (row?.error) throw new Error('Shared store command failed')
    return row?.result as T
  })
}

export async function sharedPipeline<T = unknown>(commands: Array<Array<string | number>>): Promise<T[]> {
  if (!baseUrl || !token) throw new Error('Shared store is not configured')
  const res = await fetch(`${baseUrl}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(2_000),
  })
  if (!res.ok) throw new Error(`Shared store request failed with HTTP ${res.status}`)
  return parsePipelineResults<T>(await res.json())
}
