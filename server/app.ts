import { Hono } from 'hono'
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
