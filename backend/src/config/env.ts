import 'dotenv/config'
import path from 'node:path'

export type Env = {
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  SUPABASE_JWT_SECRET: string
  SUPABASE_ANON_KEY: string
  RESEND_API_KEY: string
  EMAIL_FROM: string
  CORS_ORIGIN: string
  PORT: number
  ALLOW_AUTH_AUTO_PROVISION: boolean
  UPSTASH_REDIS_REST_URL: string
  UPSTASH_REDIS_REST_TOKEN: string
  ARCHIVE_ROOT: string
  ARCHIVE_LABEL: string
}

function required(name: string): string {
  const v = process.env[name]
  if (process.env.NODE_ENV === 'test') return ''
  if (!v) throw new Error(`Missing required environment variable: ${name}`)
  return v
}

const port = Number(process.env.PORT || 3001)
const autoProvision = String(process.env.ALLOW_AUTH_AUTO_PROVISION ?? '').toLowerCase()

export const env: Env = {
  SUPABASE_URL: required('SUPABASE_URL'),
  SUPABASE_SERVICE_ROLE_KEY: required('SUPABASE_SERVICE_ROLE_KEY'),
  SUPABASE_JWT_SECRET: required('SUPABASE_JWT_SECRET'),
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'PRL Finance <noreply@prl-eoms.com>',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5173',
  PORT: Number.isFinite(port) && port > 0 && port < 65536 ? port : 3001,
  ALLOW_AUTH_AUTO_PROVISION: ['1', 'true', 'yes', 'on'].includes(autoProvision),
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL || '',
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN || '',
  ARCHIVE_ROOT: process.env.ARCHIVE_ROOT || path.resolve(process.cwd(), 'archive'),
  ARCHIVE_LABEL: process.env.ARCHIVE_LABEL || 'PRL Records Server',
}
