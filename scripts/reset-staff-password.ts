import { config } from 'dotenv'
import { z } from 'zod'

config({ path: '.env' })
config({ path: '.env.local', override: true })

// One-off recovery path for a locked-out staff account. Staff normally change
// their password from Account settings, and "Forgot password?" sends an email;
// this script is only for the case where neither is possible (no mail provider,
// forgotten password, no active session). It hashes with the same algorithm
// Better Auth uses, so the normal sign-in flow accepts the new password.

const email = z.email().safeParse((process.argv[2] ?? process.env.STAFF_EMAIL ?? '').trim().toLowerCase())

if (!email.success) {
  throw new Error(
    'Usage: npm run staff:reset-password -- staff@example.edu   (set STAFF_PASSWORD in the environment)',
  )
}

const password = process.env.STAFF_PASSWORD

if (!password) {
  throw new Error('STAFF_PASSWORD is missing from the environment')
}

if (password.length < 8 || password.length > 128) {
  throw new Error('STAFF_PASSWORD must be 8 to 128 characters')
}

const { sql } = await import('../server/db/index.js')
const { hashPassword } = await import('better-auth/crypto')

const rows = await sql`SELECT id FROM "user" WHERE email = ${email.data}`
const user = rows[0] as { id: string } | undefined

if (!user) {
  throw new Error('No staff account with that email. Create it first with npm run seed:staff.')
}

const passwordHash = await hashPassword(password)

// Reuse the same advisory lock as grant-school-admin so a password reset cannot
// race another account-management action.
const [, updated, sessions] = await sql.transaction([
  sql`SELECT pg_advisory_xact_lock(462614202)`,
  sql`UPDATE account SET password = ${passwordHash}, updated_at = now()
      WHERE user_id = ${user.id} AND provider_id = 'credential'
      RETURNING id`,
  sql`DELETE FROM session WHERE user_id = ${user.id} RETURNING id`,
])

if (!updated.length) {
  throw new Error(
    'That account has no email/password credential. Create it with npm run seed:staff, then run this again.',
  )
}

console.log(
  `Reset the password for ${email.data} and signed out ${sessions.length} existing session(s).`,
)
