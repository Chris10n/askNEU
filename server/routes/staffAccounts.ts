import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, eq, gt, lt } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { auth } from '../authConfig.js'
import { db, sql } from '../db/index.js'
import { staffInvitation, user } from '../db/tables/auth.js'
import { sendStaffMail, staffLink, staffMailReady } from '../mail.js'
import { requireSession, type AuthEnv } from '../middleware/session.js'

const email = z.email().max(254).transform(value => value.toLowerCase())
const credentials = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(128),
})
const roleChange = z.strictObject({ role: z.enum(['staff', 'admin']) })
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

export const staffAccountsRoutes = new Hono<AuthEnv>()

// A cross-site form cannot submit these JSON-only mutations with a session cookie.
staffAccountsRoutes.use('/staff/*', async (c, next) => {
  if (c.req.method !== 'GET' && !/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) {
    return c.json({ error: 'Send an application/json request.' }, 415)
  }
  await next()
})

staffAccountsRoutes.post('/staff/accept-invitation', async c => {
  const input = credentials.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ error: 'Enter your name and a password with 8 to 128 characters.' }, 400)
  const tokenHash = digest(input.data.token)
  const [pending] = await db.select({ email: staffInvitation.email }).from(staffInvitation)
    .where(and(eq(staffInvitation.tokenHash, tokenHash), gt(staffInvitation.expiresAt, new Date())))
  if (!pending) return c.json({ error: 'This invitation has expired or was already used. Ask your school admin for a new one.' }, 410)

  const id = randomUUID()
  const password = await (await auth.$context).password.hash(input.data.password)
  // Claim the link and create both credential records in one transaction.
  const created = await sql`
    WITH claimed AS (
      DELETE FROM staff_invitation WHERE token_hash = ${tokenHash} AND expires_at > now()
      RETURNING email
    ), created AS (
      INSERT INTO "user" (id, name, email)
      SELECT ${id}, ${input.data.name}, email FROM claimed
      ON CONFLICT (email) DO NOTHING
      RETURNING id
    )
    INSERT INTO account (id, account_id, provider_id, user_id, password)
    SELECT ${randomUUID()}, id, 'credential', id, ${password} FROM created
    RETURNING id
  `
  if (!created.length) return c.json({ error: 'This invitation is no longer valid. If you have an account, sign in or reset your password.' }, 410)
  return c.json({ ok: true }, 201)
})

staffAccountsRoutes.use('/staff/accounts', requireSession)
staffAccountsRoutes.use('/staff/accounts/*', requireSession)
staffAccountsRoutes.use('/staff/accounts', async (c, next) => {
  if (c.get('session')?.user.role !== 'admin') return c.json({ error: 'Only school admins can manage staff accounts.' }, 403)
  await next()
})
staffAccountsRoutes.use('/staff/accounts/*', async (c, next) => {
  if (c.get('session')?.user.role !== 'admin') return c.json({ error: 'Only school admins can manage staff accounts.' }, 403)
  await next()
})

staffAccountsRoutes.get('/staff/accounts', async c => {
  const [accounts, invitations] = await Promise.all([
    db.select({ id: user.id, name: user.name, email: user.email, role: user.role, active: user.active }).from(user).orderBy(asc(user.email)),
    db.select({ email: staffInvitation.email, expiresAt: staffInvitation.expiresAt }).from(staffInvitation)
      .where(gt(staffInvitation.expiresAt, new Date())).orderBy(asc(staffInvitation.email)),
  ])
  return c.json({ accounts, invitations, emailReady: staffMailReady })
})

staffAccountsRoutes.post('/staff/accounts/invitations', async c => {
  const input = z.object({ email, delivery: z.enum(['email', 'link']).default('email') }).safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ error: 'Enter a valid school email address.' }, 400)
  const { email: address, delivery } = input.data
  if (delivery === 'email' && !staffMailReady) return c.json({ error: 'Email is unavailable. Create an invite link to share directly.' }, 503)
  const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, address))
  if (existing) return c.json({ error: 'An account already exists for this email.' }, 409)

  const token = randomBytes(32).toString('base64url')
  const tokenHash = digest(token)
  const link = staffLink('/accept-invitation', token)
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000)
  const [created] = await db.insert(staffInvitation).values({ email: address, tokenHash, expiresAt })
    .onConflictDoNothing().returning({ email: staffInvitation.email })
  if (!created) {
    const result = await db.update(staffInvitation).set({ tokenHash, expiresAt })
      .where(and(eq(staffInvitation.email, address), lt(staffInvitation.expiresAt, new Date(expiresAt.getTime() - 60_000))))
      .returning({ email: staffInvitation.email })
    if (!result.length) return c.json({ error: 'Please wait a minute before sending another invitation to this address.' }, 429)
  }
  if (delivery === 'link') {
    c.header('Cache-Control', 'no-store')
    return c.json({ email: address, expiresAt, link }, 201)
  }
  try {
    await sendStaffMail(address, 'Your invitation to AskNEU',
      `Your school has invited you to the AskNEU staff console. Set up your account within 48 hours:\n${link}`)
  } catch (error) {
    await db.delete(staffInvitation).where(eq(staffInvitation.tokenHash, tokenHash))
    console.error('AskNEU invitation email failed:', error)
    return c.json({ error: 'The email could not be sent. Try again or contact your AskNEU maintainer.' }, 502)
  }
  return c.json({ email: address, expiresAt }, 201)
})

staffAccountsRoutes.delete('/staff/accounts/invitations', async c => {
  const input = z.object({ email }).safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ error: 'Enter a valid email address.' }, 400)
  await db.delete(staffInvitation).where(eq(staffInvitation.email, input.data.email))
  return c.json({ ok: true })
})

staffAccountsRoutes.patch('/staff/accounts/:id', async c => {
  const input = roleChange.safeParse(await c.req.json().catch(() => null))
  if (!input.success) return c.json({ error: 'Choose a valid account role.' }, 400)
  const id = c.req.param('id')
  const actor = c.get('session')!.user.id
  if (id === actor) return c.json({ error: 'Another school admin must change your access.' }, 409)
  // Serialize access changes and recheck the acting admin after acquiring the lock.
  const [, updated] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(462614202)`,
    sql`
      UPDATE "user" AS target
      SET role = ${input.data.role}, updated_at = now()
      WHERE target.id = ${id} AND target.active
        AND EXISTS (SELECT 1 FROM "user" WHERE id = ${actor} AND role = 'admin' AND active)
      RETURNING id, name, email, role, active
    `,
  ])
  // The active actor cannot target themselves, so one active admin always remains.
  if (!updated.length) return c.json({ error: 'This account could not be updated. Refresh the list and try again.' }, 409)
  return c.json({ account: updated[0] })
})

staffAccountsRoutes.delete('/staff/accounts/:id', async c => {
  const id = c.req.param('id')
  const actor = c.get('session')!.user.id
  if (id === actor) return c.json({ error: 'Another school admin must delete your account.' }, 409)
  // The user foreign keys cascade to sign-in credentials and sessions.
  const [, deleted] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(462614202)`,
    sql`
      WITH removed AS (
        DELETE FROM "user" AS target WHERE target.id = ${id}
          AND EXISTS (SELECT 1 FROM "user" WHERE id = ${actor} AND role = 'admin' AND active)
        RETURNING id, email
      ), reset_tokens AS (
        DELETE FROM verification
        WHERE identifier LIKE 'reset-password:%' AND value IN (SELECT id FROM removed)
      ), pending_invites AS (
        DELETE FROM staff_invitation WHERE email IN (SELECT email FROM removed)
      )
      SELECT id FROM removed
    `,
  ])
  if (!deleted.length) return c.json({ error: 'This account could not be deleted. Refresh the list and try again.' }, 409)
  return c.json({ ok: true })
})
