import { desc } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { db } from '../db/index.js'
import { tvMessages } from '../db/tables/app.js'
import { requireDeviceToken, type DeviceEnv } from '../middleware/device.js'

// The kiosk speaks, the TV shows. The device announces only the states it owns
// (recording has stopped, the turn failed); the answer itself is published by
// the ask route once the backend has picked it, so the TV can never show text
// the student did not actually receive.

export type TvState = 'idle' | 'thinking' | 'answer' | 'referral'

export type TvMessage = {
  state: TvState
  question?: string | null
  answer?: string | null
  office?: { name: string; room: string; hours: string } | null
  audioUrl?: string | null
}

// A broken TV write must never cost the student their answer.
export async function publishTv(message: TvMessage) {
  try {
    await db.insert(tvMessages).values({
      state: message.state,
      question: message.question ?? null,
      answer: message.answer ?? null,
      officeName: message.office?.name ?? null,
      officeRoom: message.office?.room ?? null,
      officeHours: message.office?.hours ?? null,
      audioUrl: message.audioUrl ?? null,
    })
  } catch (error) {
    console.error('TV publish failed:', error instanceof Error ? error.message : error)
  }
}

const deviceStateInput = z.object({
  state: z.enum(['thinking', 'idle']),
})

export const tvRoutes = new Hono<DeviceEnv>()

tvRoutes.use('/tv/state', requireDeviceToken)

// Called by the firmware, on the audio worker task, after capture has finished
// and before the question is sent.
tvRoutes.post('/tv/state', async (c) => {
  const parsed = deviceStateInput.safeParse(await c.req.json().catch(() => null))

  if (!parsed.success) {
    return c.json({ error: 'Expected state "thinking" or "idle"' }, 400)
  }

  await publishTv({ state: parsed.data.state })

  return c.json({ ok: true })
})

// Polled by the TV page. Public on purpose: the display is a thin screen with no
// login, and every value here is already shown to students on the kiosk.
tvRoutes.get('/tv/latest', async (c) => {
  c.header('Cache-Control', 'no-store')

  try {
    const [row] = await db
      .select()
      .from(tvMessages)
      .orderBy(desc(tvMessages.id))
      .limit(1)

    if (!row) {
      return c.json({ message: null })
    }

    return c.json({
      message: {
        id: row.id,
        state: row.state,
        question: row.question,
        answer: row.answer,
        office: row.officeName
          ? {
              name: row.officeName,
              room: row.officeRoom ?? '',
              hours: row.officeHours ?? '',
            }
          : null,
        audioUrl: row.audioUrl,
        createdAt: row.createdAt.toISOString(),
      },
    })
  } catch (error) {
    console.error('TV feed read failed:', error instanceof Error ? error.message : error)

    return c.json({ error: 'TV feed unavailable' }, 503)
  }
})
