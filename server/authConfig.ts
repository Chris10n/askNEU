import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { eq } from 'drizzle-orm'
import { db } from './db/index.js'
import * as authSchema from './db/tables/auth.js'
import { sendStaffMail, staffLink, staffMailReady } from './mail.js'

const configuredOrigin = process.env.BETTER_AUTH_URL
  ? new URL(process.env.BETTER_AUTH_URL).origin
  : undefined

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: authSchema,
    transaction: false,
  }),
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...(configuredOrigin ? [configuredOrigin] : []),
  ],
  user: {
    additionalFields: {
      role: { type: ['staff', 'admin'], defaultValue: 'staff', required: false, input: false },
      active: { type: 'boolean', defaultValue: true, required: false, input: false },
    },
  },
  databaseHooks: {
    session: {
      create: {
        before: async ({ userId }) => {
          const [user] = await db.select({ active: authSchema.user.active }).from(authSchema.user)
            .where(eq(authSchema.user.id, userId))
          return user?.active === true
        },
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 1800,
    sendResetPassword: staffMailReady ? async ({ user, token }) => {
      const [record] = await db.select({ active: authSchema.user.active }).from(authSchema.user)
        .where(eq(authSchema.user.id, user.id))
      if (!record?.active) return
      try {
        await sendStaffMail(user.email, 'Reset your AskNEU password',
          `Choose a new password within 30 minutes:\n${staffLink('/reset-password', token)}\n\nIf you did not request this, you can ignore this email.`)
      } catch (error) {
        console.error('AskNEU password reset email failed:', error)
      }
    } : undefined,
    // Closed by default: staff accounts are created by scripts/seed-staff.ts,
    // which is the only place that sets DISABLE_SIGNUP=false.
    disableSignUp: process.env.DISABLE_SIGNUP !== 'false',
  },
})

if (process.env.DISABLE_SIGNUP === 'false') {
  console.warn('Public sign-up is ENABLED (DISABLE_SIGNUP=false)')
}
