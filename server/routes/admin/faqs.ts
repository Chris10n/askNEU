import { Hono } from 'hono'
import { z } from 'zod'
import { and, eq, ne } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import { put, del } from '@vercel/blob'
import { db } from '../../db/index.js'
import { faqAudio, faqEntries } from '../../db/tables/app.js'
import { audioMatchesAnswer, needsAudioRegeneration } from '../../../packages/core/src/answer.js'
import { SpeechQuotaError, synthesizeSpeech } from '../../ai/cloudflare.js'
import { requireSession, type AuthEnv } from '../../middleware/session.js'

export const createFaqInput = z.object({
  question: z.string().trim().min(1).max(255),
  answer: z.string().trim().min(1),
  category: z.string().trim().min(1).max(100),
  officeId: z.number().int().positive().nullish(),
  status: z.boolean().optional(),
})

export const updateFaqInput = createFaqInput
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  })

export const adminFaqsRoutes = new Hono<AuthEnv>()

adminFaqsRoutes.use('*', requireSession)

function audioErrorMessage(error: unknown) {
  return error instanceof SpeechQuotaError ? error.message : 'FAQ audio generation failed'
}

async function getAudioUrl(id: number, answer: string) {
  const [row] = await db
    .select({ audioUrl: faqAudio.blobUrl, textHash: faqAudio.textHash })
    .from(faqAudio)
    .where(and(eq(faqAudio.faqId, id), eq(faqAudio.kind, 'answer'), ne(faqAudio.voice, 'espeak-ng-en-us')))

  return row && audioMatchesAnswer(row.textHash, answer) ? row.audioUrl : null
}

// Synthesises the answer once per distinct text. The Blob path contains the
// hash, so an edited answer gets a new URL and the kiosk never plays stale audio.
async function ensureAudio(id: number, answer: string, force = false) {
  const textHash = createHash('sha256').update(answer).digest('hex')
  const [existing] = await db
    .select({ blobUrl: faqAudio.blobUrl, textHash: faqAudio.textHash, voice: faqAudio.voice })
    .from(faqAudio)
    .where(and(eq(faqAudio.faqId, id), eq(faqAudio.kind, 'answer')))

  if (!force && existing?.textHash === textHash && existing.voice !== 'espeak-ng-en-us') {
    return existing.blobUrl
  }

  const { audio, voice } = await synthesizeSpeech(answer)
  const blob = await put(`faq/${id}/${textHash}-${voice}.mp3`, audio, {
    access: 'public',
    contentType: 'audio/mpeg',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 31536000,
  })

  await db
    .insert(faqAudio)
    .values({
      faqId: id,
      kind: 'answer',
      blobUrl: blob.url,
      textHash,
      voice,
    })
    .onConflictDoUpdate({
      target: [faqAudio.faqId, faqAudio.kind],
      set: {
        blobUrl: blob.url,
        textHash,
        voice,
        generatedAt: new Date(),
      },
    })

  return blob.url
}

adminFaqsRoutes.get('/faqs', async (c) => {
  const rows = await db
    .select({
      faq: faqEntries,
      audioUrl: faqAudio.blobUrl,
      audioHash: faqAudio.textHash,
    })
    .from(faqEntries)
    .leftJoin(
      faqAudio,
      and(eq(faqAudio.faqId, faqEntries.id), eq(faqAudio.kind, 'answer'), ne(faqAudio.voice, 'espeak-ng-en-us')),
    )

  const faqs = rows.map(({ faq, audioUrl, audioHash }) => ({
    ...faq,
    audioUrl: audioMatchesAnswer(audioHash, faq.answer) ? audioUrl : null,
  }))

  return c.json({ faqs })
})

adminFaqsRoutes.post('/faqs', async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = createFaqInput.safeParse(body)

  if (!parsed.success) {
    return c.json(
      { error: 'Invalid FAQ data', issues: z.treeifyError(parsed.error) },
      400,
    )
  }

  const [faq] = await db
    .insert(faqEntries)
    .values({ ...parsed.data, status: false })
    .returning()

  if (!parsed.data.status) {
    return c.json({ faq: { ...faq, audioUrl: null } }, 201)
  }

  let createdAudioUrl: string | null = null

  try {
    const audioUrl = await ensureAudio(faq.id, faq.answer)
    createdAudioUrl = audioUrl
    const [published] = await db
      .update(faqEntries)
      .set({ status: true })
      .where(eq(faqEntries.id, faq.id))
      .returning()

    return c.json({ faq: { ...published, audioUrl } }, 201)
  } catch (error) {
    if (createdAudioUrl) {
      try {
        await del(createdAudioUrl)
      } catch {
        // The row is gone either way; an orphan clip costs a few KB.
      }
    }

    try {
      await db.delete(faqEntries).where(eq(faqEntries.id, faq.id))
    } catch {
      // Leave the draft behind rather than hiding the failure.
    }

    console.error(
      'FAQ create with audio failed:',
      error instanceof Error ? error.message : error,
    )
    return c.json({ error: audioErrorMessage(error) }, 503)
  }
})

adminFaqsRoutes.patch('/faqs/:id', async (c) => {
  const id = Number(c.req.param('id'))

  if (!Number.isInteger(id) || id < 1) {
    return c.json({ error: 'Invalid FAQ id' }, 400)
  }

  const body = await c.req.json().catch(() => null)
  const parsed = updateFaqInput.safeParse(body)

  if (!parsed.success) {
    return c.json(
      { error: 'Invalid FAQ data', issues: z.treeifyError(parsed.error) },
      400,
    )
  }

  const [current] = await db
    .select()
    .from(faqEntries)
    .where(eq(faqEntries.id, id))

  if (!current) {
    return c.json({ error: 'FAQ not found' }, 404)
  }

  const nextAnswer = parsed.data.answer ?? current.answer
  const needsAudio = needsAudioRegeneration(current, parsed.data)

  let audioUrl: string | null = null

  if (needsAudio) {
    try {
      audioUrl = await ensureAudio(id, nextAnswer)
    } catch (error) {
      console.error(
        'FAQ update audio failed:',
        error instanceof Error ? error.message : error,
      )
      return c.json({ error: audioErrorMessage(error) }, 503)
    }
  }

  const [faq] = await db
    .update(faqEntries)
    .set(parsed.data)
    .where(eq(faqEntries.id, id))
    .returning()

  return c.json({ faq: { ...faq, audioUrl: audioUrl ?? await getAudioUrl(id, faq.answer) } })
})

async function generateFaqAudio(id: number) {
  const [faq] = await db
    .select()
    .from(faqEntries)
    .where(eq(faqEntries.id, id))

  if (!faq) {
    return null
  }

  const audioUrl = await ensureAudio(faq.id, faq.answer)

  return { faq, audioUrl }
}

async function publishFaq(id: number) {
  const generated = await generateFaqAudio(id)

  if (!generated) {
    return null
  }

  const [publishedFaq] = await db
    .update(faqEntries)
    .set({ status: true })
    .where(eq(faqEntries.id, id))
    .returning()

  return { faq: publishedFaq, audioUrl: generated.audioUrl }
}

adminFaqsRoutes.post('/faqs/:id/publish', async (c) => {
  const id = Number(c.req.param('id'))

  if (!Number.isInteger(id) || id < 1) {
    return c.json({ error: 'Invalid FAQ id' }, 400)
  }

  try {
    const published = await publishFaq(id)

    if (!published) {
      return c.json({ error: 'FAQ not found' }, 404)
    }

    return c.json(
      { faq: { ...published.faq, audioUrl: published.audioUrl } },
      200,
    )
  } catch (error) {
    console.error(
      'FAQ publish failed:',
      error instanceof Error ? error.message : error,
    )
    return c.json({ error: audioErrorMessage(error) }, 503)
  }
})

adminFaqsRoutes.post('/faqs/:id/audio', async (c) => {
  const id = Number(c.req.param('id'))

  if (!Number.isInteger(id) || id < 1) {
    return c.json({ error: 'Invalid FAQ id' }, 400)
  }

  const [faq] = await db
    .select()
    .from(faqEntries)
    .where(eq(faqEntries.id, id))

  if (!faq) {
    return c.json({ error: 'FAQ not found' }, 404)
  }

  try {
    const audioUrl = await ensureAudio(faq.id, faq.answer, true)

    return c.json({ faq: { ...faq, audioUrl } }, 200)
  } catch (error) {
    console.error(
      'FAQ audio regeneration failed:',
      error instanceof Error ? error.message : error,
    )
    return c.json({ error: audioErrorMessage(error) }, 503)
  }
})

adminFaqsRoutes.delete('/faqs/:id', async (c) => {
  const id = Number(c.req.param('id'))

  if (!Number.isInteger(id) || id < 1) {
    return c.json({ error: 'Invalid FAQ id' }, 400)
  }

  const [faq] = await db
    .delete(faqEntries)
    .where(eq(faqEntries.id, id))
    .returning({ id: faqEntries.id })

  if (!faq) {
    return c.json({ error: 'FAQ not found' }, 404)
  }

  return c.body(null, 204)
})
