import { and, eq, ne } from 'drizzle-orm'
import { Hono } from 'hono'
import { createHash } from 'node:crypto'
import type { AskEvent, AskFaq, AskOffice, AskResult } from '../askService.js'
import { processAsk } from '../askService.js'
import { db } from '../db/index.js'
import {
  askEvents,
  faqAudio,
  faqEntries,
  offices,
} from '../db/tables/app.js'
import { pickFaq, transcribeAudio } from '../ai/cloudflare.js'
import { requireDeviceToken, type DeviceEnv } from '../middleware/device.js'
import { publishTv } from './tv.js'

export const askRoutes = new Hono<DeviceEnv>()

askRoutes.use('/ask', requireDeviceToken)
askRoutes.use('/faq', requireDeviceToken)

async function listFaqs(): Promise<AskFaq[]> {
  const rows = await db
    .select({
      id: faqEntries.id,
      question: faqEntries.question,
      answer: faqEntries.answer,
      updatedAt: faqEntries.updatedAt,
      audioUrl: faqAudio.blobUrl,
      audioHash: faqAudio.textHash,
      officeName: offices.name,
      officeRoom: offices.room,
      officeHours: offices.hours,
    })
    .from(faqEntries)
    .leftJoin(offices, eq(faqEntries.officeId, offices.id))
    .leftJoin(
      faqAudio,
      and(eq(faqAudio.faqId, faqEntries.id), eq(faqAudio.kind, 'answer'), ne(faqAudio.voice, 'espeak-ng-en-us')),
    )
    .where(eq(faqEntries.status, true))

  return rows.map((row) => ({
    id: row.id,
    question: row.question,
    answer: row.answer,
    updatedAt: row.updatedAt,
    audioUrl: row.audioUrl,
    audioHash: row.audioHash,
    office: row.officeName && row.officeRoom && row.officeHours
      ? {
          name: row.officeName,
          room: row.officeRoom,
          hours: row.officeHours,
        }
      : null,
  }))
}

async function listOffices(): Promise<AskOffice[]> {
  return db
    .select({
      id: offices.id,
      name: offices.name,
      room: offices.room,
      building: offices.building,
      hours: offices.hours,
    })
    .from(offices)
}

async function record(event: AskEvent) {
  try {
    await db.insert(askEvents).values(event)
  } catch (error) {
    console.error(
      'Ask event insert failed:',
      error instanceof Error ? error.message : error,
    )
  }
}

askRoutes.post('/ask', async (c) => {
  const result = await processAsk(
    {
      audio: await c.req.arrayBuffer(),
      durationMs: Number(c.req.header('x-duration-ms')),
      startedAt: Date.now(),
    },
    {
      listFaqs,
      listOffices,
      transcribe: transcribeAudio,
      pick: pickFaq,
      record,
    },
  )

  await publishTurn(result)

  return c.json(result.body, result.status)
})

// Mirrors the finished turn onto the TV. The device never sends the answer, so
// what the TV prints is exactly the body the kiosk was given. Failures are the
// device's business: it clears the screen itself when a turn never completes.
async function publishTurn(result: AskResult) {
  const body = result.body
  const text = (key: string) =>
    typeof body[key] === 'string' ? (body[key] as string) : null

  if (result.status === 200 && (body.outcome === 'answer' || body.outcome === 'hedged')) {
    const urls = Array.isArray(body.audio_urls) ? body.audio_urls : []

    await publishTv({
      state: 'answer',
      question: text('question'),
      answer: text('text'),
      office: (body.office as { name: string; room: string; hours: string } | null) ?? null,
      audioUrl: typeof urls[0] === 'string' ? urls[0] : null,
    })

    return
  }
  if (result.status === 200 && body.outcome === 'route') {
    await publishTv({
      state: 'referral',
      question: text('question'),
      answer: text('text'),
      office: (body.office as { name: string; room: string; hours: string } | null) ?? null,
    })
  }
}

askRoutes.get('/faq', async (c) => {
  try {
    const faqs = await listFaqs()
    const response = {
      faqs: faqs.map((faq) => ({
        faq_id: faq.id,
        question: faq.question,
        answer: faq.answer,
        office: faq.office,
        audio_url: faq.audioUrl,
        updated_at: faq.updatedAt.toISOString().slice(0, 10),
      })),
    }

    const body = JSON.stringify(response)
    const hash = createHash('sha256').update(body).digest('hex')
    return c.body(body, 200, { 'Content-Type': 'application/json', ETag: `"${hash}"` })
  } catch (error) {
    console.error('Published FAQ lookup failed:', error instanceof Error ? error.message : error)
    return c.json({ error: 'FAQ service unavailable' }, 503)
  }
})
