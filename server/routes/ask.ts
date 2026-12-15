import { and, eq, ne, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { createHash } from 'node:crypto'
import type { AskDeps, AskEvent, AskFaq, AskOffice, AskResult } from '../askService.js'
import { processAsk, processAskText } from '../askService.js'
import { db } from '../db/index.js'
import {
  askEvents,
  faqAudio,
  faqEntries,
  offices,
} from '../db/tables/app.js'
import { embedTexts, pickFaq, transcribeAudio } from '../ai/cloudflare.js'
import { generateGroundedAnswer, openAIModelId } from '../ai/openai.js'
import { openRouterModelId, pickFaqOpenRouter } from '../ai/openRouter.js'
import { ensureSpokenAudio } from '../faqAudio.js'
import { requireDeviceToken, type DeviceEnv } from '../middleware/device.js'
import { publishTv } from './tv.js'

export const askRoutes = new Hono<DeviceEnv>()

askRoutes.use('/ask', requireDeviceToken)
askRoutes.use('/ask-text', requireDeviceToken)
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
    // Blank-answer rows (created by hand in the console and published by
    // mistake) must never be picked: the TV would show a question with no
    // answer text at all. Defense in depth alongside scripts/repair-faqs.ts.
    .where(and(eq(faqEntries.status, true), sql`trim(${faqEntries.answer}) <> ''`))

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

// Local keyword matching is the default. OpenAI (when OPENAI_API_KEY
// is set) enables grounded RAG generation over retrieved passages
// without displacing the deterministic matcher; a hosted intent
// picker joins only when explicitly enabled: OpenRouter when
// OPENROUTER_API_KEY is set, otherwise Cloudflare when
// ASKNEU_AI_PICKER=1.
function askDeps(): AskDeps {
  const picker = process.env.OPENROUTER_API_KEY
    ? { pick: pickFaqOpenRouter, pickModelId: `openrouter:${openRouterModelId()}` }
    : process.env.ASKNEU_AI_PICKER === '1'
      ? { pick: pickFaq, pickModelId: 'gpt-oss-20b' }
      : {}

  const generation = process.env.OPENAI_API_KEY
    ? { generateAnswer: generateGroundedAnswer, generateModelId: `openai:${openAIModelId()}` }
    : {}

  return {
    listFaqs,
    listOffices,
    transcribe: transcribeAudio,
    ...picker,
    ...generation,
    // Multilingual embeddings rescue questions the keyword matcher cannot
    // place; failures (e.g. daily quota) fall back to the local result.
    ...(process.env.ASKNEU_SEMANTIC === '0' ? {} : { embed: embedTexts }),
    record,
  }
}

askRoutes.post('/ask', async (c) => {
  const result = await processAsk(
    {
      audio: await c.req.arrayBuffer(),
      durationMs: Number(c.req.header('x-duration-ms')),
      startedAt: Date.now(),
    },
    askDeps(),
  )

  await publishTurn(result)

  return c.json(result.body, result.status)
})

// Text-in twin of /ask for local kiosks and simulators that already have a
// transcript: same matching, same TV mirror, no audio upload. published
// turn flow is identical, so the TV behaves exactly as for a voice ask.
askRoutes.post('/ask-text', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { text?: unknown } | null
  const text = typeof body?.text === 'string' ? body.text : ''

  if (!text.trim()) {
    return c.json({ error: 'text is required' }, 400)
  }

  const result = await processAskText({ text, startedAt: Date.now() }, askDeps())

  await publishTurn(result)

  return c.json(result.body, result.status)
})

// Mirrors the finished turn onto the TV. The device never sends the answer, so
// what the TV prints is exactly the body the kiosk was given. Failed turns
// (503) publish nothing: the TV stays on its processing state and resolves
// through its own timeout fallback if no answer ever arrives. Every spoken
// turn carries MP3 audio in the single publish voice (synthesised on the fly
// for fallbacks/referrals that have no published clip), so the TV never
// falls back to its browser's built-in voice.
async function publishTurn(result: AskResult) {
  const body = result.body
  const text = (key: string) =>
    typeof body[key] === 'string' ? (body[key] as string) : null

  if (result.status === 200 && (body.outcome === 'answer' || body.outcome === 'hedged')) {
    const urls = Array.isArray(body.audio_urls) ? body.audio_urls : []
    const answerText = text('text')

    await publishTv({
      state: 'answer',
      question: text('question'),
      answer: answerText,
      office: (body.office as { name: string; room: string; hours: string } | null) ?? null,
      audioUrl:
        typeof urls[0] === 'string'
          ? urls[0]
          : await ensureSpokenAudio(answerText ?? ''),
    })

    return
  }
  if (result.status === 200 && body.outcome === 'route') {
    await publishTv({
      state: 'referral',
      question: text('question'),
      answer: text('text'),
      office: (body.office as { name: string; room: string; hours: string } | null) ?? null,
      audioUrl: await ensureSpokenAudio(text('text') ?? ''),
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
