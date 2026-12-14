import cors from 'cors'
import express from 'express'
import { env } from './config/env.js'
import { getSupabase } from './config/supabase.js'
import { errorHandler } from './middleware/error.js'
import { rateLimit } from './middleware/rateLimit.js'
import { importRouter } from './routes/import.js'
import { archiveRouter } from './routes/archive.js'
import { compareRouter } from './routes/compare.js'
import { followupsRouter } from './routes/followups.js'
import { emailTemplatesRouter } from './routes/emailTemplates.js'
import { settingsRouter } from './routes/settings.js'
import { masterRouter } from './routes/master.js'
import { invoicesRouter } from './routes/invoices.js'
import { reportsRouter } from './routes/reports.js'
import { paymentOrdersRouter } from './routes/paymentOrders.js'
import { fyLockRouter } from './routes/fyLock.js'
import { authRouter } from './routes/auth.js'
import { masterAccessRouter } from './routes/masterAccess.js'
import { checkSchema } from './services/schemaHealth.js'
import { withRequestContext } from './services/requestContext.js'

export const app = express()
app.disable('x-powered-by')
// Render/Netlify terminate TLS in front of the app; one proxy hop makes req.ip the client.
app.set('trust proxy', 1)

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none')
  res.setHeader('X-DNS-Prefetch-Control', 'off')
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'")
  next()
})

app.use(
  cors({
    origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Master-Access'],
    maxAge: 600,
  })
)
app.use(express.json({ limit: '5mb' }))
app.use(withRequestContext())
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})
app.use('/api', rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'api' }))

app.get('/api/health', async (_req, res) => {
  try {
    const { error } = await getSupabase().from('app_settings').select('key').limit(1)
    if (error) throw error
    res.json({ ok: true, service: 'prl-eoms-backend', db: 'ok' })
  } catch (err) {
    console.error('[health] database check failed')
    res.status(503).json({ ok: false, service: 'prl-eoms-backend', db: 'unavailable' })
  }
})

app.get('/api/health/schema', async (_req, res) => {
  try {
    const schema = await checkSchema()
    res.status(schema.ok ? 200 : 503).json({ service: 'prl-eoms-backend', ...schema })
  } catch (err) {
    console.error('[health:schema] check failed', err)
    res.status(503).json({
      ok: false,
      service: 'prl-eoms-backend',
      error: 'Schema check failed',
      missing: [],
      unknown: [],
    })
  }
})

app.use('/api/auth', authRouter)
app.use('/api', masterAccessRouter)
app.use('/api/import', rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'import' }), importRouter)
app.use('/api/archive', rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'archive' }), archiveRouter)
app.use('/api/compare', rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'compare' }), compareRouter)
app.use('/api/followups', followupsRouter)
app.use('/api/email-templates', emailTemplatesRouter)
app.use('/api/settings', settingsRouter)
app.use('/api/fy-lock', fyLockRouter)
app.use('/api', masterRouter)
app.use('/api', invoicesRouter)
app.use('/api', reportsRouter)
app.use('/api', paymentOrdersRouter)

app.use(errorHandler)
