import { getSessionToken, isDemoMode } from './supabase'
import { mockRequest } from './mockApi'

export class ApiError extends Error {
  status: number
  detail?: unknown

  constructor(message: string, status: number, detail?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? ''
export const MASTER_TOKEN_KEY = 'prl-eoms-master-token'

function masterToken(): string | null {
  try {
    return sessionStorage.getItem(MASTER_TOKEN_KEY)
  } catch {
    return null
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  if (isDemoMode()) {
    return mockRequest<T>(options.method ?? 'GET', path, options.body)
  }
  const token = await getSessionToken()
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const master = masterToken()
  if (master) headers['X-Master-Access'] = master
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })

  let data: unknown = null
  const text = await res.text()
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }

  if (!res.ok) {
    const message =
      (data as { error?: string })?.error ??
      (data as { message?: string })?.message ??
      `Request failed (${res.status})`
    throw new ApiError(message, res.status, data)
  }
  return data as T
}

export const apiGet = <T>(path: string) => request<T>(path, { method: 'GET' })
export const apiPost = <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body })
export const apiPut = <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body })
export const apiPatch = <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body })
export const apiDelete = <T>(path: string) => request<T>(path, { method: 'DELETE' })

export async function apiBlob(path: string): Promise<Blob> {
  if (isDemoMode()) {
    return mockRequest<Blob>('GET', path)
  }
  const token = await getSessionToken()
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  const master = masterToken()
  if (master) headers['X-Master-Access'] = master
  const res = await fetch(`${API_BASE}${path}`, { headers })
  if (!res.ok) {
    const text = await res.text()
    let data: unknown = text
    try { data = text ? JSON.parse(text) : null } catch { /* text response */ }
    const message = (data as { error?: string })?.error ?? `Request failed (${res.status})`
    throw new ApiError(message, res.status, data)
  }
  return res.blob()
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  if (isDemoMode()) {
    return mockRequest<T>('POST', path, formData)
  }
  const token = await getSessionToken()
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  const master = masterToken()
  if (master) headers['X-Master-Access'] = master

  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers,
    body: formData,
  })

  let data: unknown = null
  const text = await res.text()
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }

  if (!res.ok) {
    const message =
      (data as { error?: string })?.error ??
      (data as { message?: string })?.message ??
      `Request failed (${res.status})`
    throw new ApiError(message, res.status, data)
  }
  return data as T
}
