import { config } from 'dotenv'
import { z } from 'zod'

config({ path: '.env' })
config({ path: '.env.local', override: true })

const email = z.email().safeParse(process.argv[2]?.trim().toLowerCase())
if (!email.success) throw new Error('Usage: npm run staff:grant-admin -- school-admin@example.edu')

const { sql } = await import('../server/db/index.js')
const [, updated] = await sql.transaction([
  sql`SELECT pg_advisory_xact_lock(462614202)`,
  sql`UPDATE "user" SET role = 'admin', updated_at = now() WHERE email = ${email.data} AND active RETURNING email`,
])
if (!updated.length) throw new Error('No active account with that email. Create the account first.')
console.log(`Granted school admin access to ${email.data}.`)
