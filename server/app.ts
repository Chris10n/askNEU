import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { adminFaqsRoutes } from './routes/admin/faqs.js'
import { adminOfficeRoutes } from './routes/admin/offices.js'
import { askRoutes } from './routes/ask.js'
import { authRoutes } from './routes/auth.js'
import { healthRoutes } from './routes/health.js'
import { mockAudioRoutes } from './routes/mockAudio.js'
import { staffAccountsRoutes } from './routes/staffAccounts.js'
import { tvRoutes } from './routes/tv.js'

const app = new Hono()
const configuredOrigin = process.env.BETTER_AUTH_URL
  ? new URL(process.env.BETTER_AUTH_URL).origin
  : undefined

app.use('/api/*', cors({
  origin: [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...(configuredOrigin ? [configuredOrigin] : []),
  ],
  credentials: true,
}))

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status)
  }

  console.error(`${c.req.method} ${c.req.path} failed:`, err)
  return c.json({ error: 'Internal server error' }, 500)
})

app.route('/api', healthRoutes)
app.route('/api', askRoutes)
app.route('/api', tvRoutes)
app.route('/api', mockAudioRoutes)
app.route('/api/auth', authRoutes)
app.route('/api', staffAccountsRoutes)
app.route('/api/admin', adminOfficeRoutes)
app.route('/api/admin', adminFaqsRoutes)

export default app
