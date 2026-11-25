import cors from 'cors'
import express from 'express'
import { env } from './config/env.js'
import { getSupabase } from './config/supabase.js'
import { errorHandler } from './middleware/error.js'
import { importRouter } from './routes/import.js'
import { compareRouter } from './routes/compare.js'
import { uploadsRouter } from './routes/uploads.js'
import { followupsRouter } from './routes/followups.js'
import { settingsRouter } from './routes/settings.js'
import { masterRouter } from './routes/master.js'
import { invoicesRouter } from './routes/invoices.js'
import { reportsRouter } from './routes/reports.js'
import { paymentOrdersRouter } from './routes/paymentOrders.js'
import { fyLockRouter } from './routes/fyLock.js'
import { authRouter } from './routes/auth.js'
import { masterAccessRouter } from './routes/masterAccess.js'
import { withRequestContext } from './services/requestContext.js'

export const app = express()
app.disable('x-powered-by')

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  next()
})

app.use(
  cors({
    origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
  })
)
app.use(express.json({ limit: '5mb' }))
app.use(withRequestContext())

app.get('/api/health', async (_req, res) => {
  try {
    const { error } = await getSupabase().from('app_settings').select('key').limit(1)
    if (error) throw error
    res.json({ ok: true, service: 'prl-eoms-backend', db: 'ok' })
  } catch (err) {
    console.error('[health]', (err as Error).message)
    res.status(503).json({ ok: false, service: 'prl-eoms-backend', db: 'unavailable' })
  }
})

app.use('/api/auth', authRouter)
app.use('/api', masterAccessRouter)
app.use('/api/import', importRouter)
app.use('/api/compare', compareRouter)
app.use('/api/uploads', uploadsRouter)
app.use('/api/followups', followupsRouter)
app.use('/api/settings', settingsRouter)
app.use('/api/fy-lock', fyLockRouter)
app.use('/api', masterRouter)
app.use('/api', invoicesRouter)
app.use('/api', reportsRouter)
app.use('/api', paymentOrdersRouter)

app.use(errorHandler)
