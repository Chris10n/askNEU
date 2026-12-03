import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { db } from './db/index.js'
import * as authSchema from './db/tables/auth.js'

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: authSchema,
    transaction: false,
  }),
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  emailAndPassword: {
    enabled: true,
    // Closed by default: staff accounts are created by scripts/seed-staff.ts,
    // which is the only place that sets DISABLE_SIGNUP=false.
    disableSignUp: process.env.DISABLE_SIGNUP !== 'false',
  },
})

if (process.env.DISABLE_SIGNUP === 'false') {
  console.warn('Public sign-up is ENABLED (DISABLE_SIGNUP=false)')
}