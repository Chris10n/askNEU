import { createHash } from 'node:crypto'
import { put } from '@vercel/blob'
import { and, eq } from 'drizzle-orm'
import { db } from './db/index.js'
import { faqAudio } from './db/tables/app.js'
import { synthesizeSpeech } from './ai/cloudflare.js'
import { EDGE_VOICE } from './ai/edgeTts.js'

// Synthesises the answer once per distinct text. The Blob path contains the
// hash, so an edited answer gets a new URL and the kiosk never plays stale
// audio. Shared by the staff publish routes and scripts/seed-faqs.ts.
export async function ensureAudio(id: number, answer: string, force = false) {
  const textHash = createHash('sha256').update(answer).digest('hex')
  const [existing] = await db
    .select({ blobUrl: faqAudio.blobUrl, textHash: faqAudio.textHash, voice: faqAudio.voice })
    .from(faqAudio)
    .where(and(eq(faqAudio.faqId, id), eq(faqAudio.kind, 'answer')))

  // Only the current single publish voice is reusable; older clips in
  // other voices are regenerated so every answer is spoken by the
  // same narrator.
  if (!force && existing?.textHash === textHash && existing.voice === `edge-${EDGE_VOICE}`) {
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

const spokenCache = new Map<string, string>()

// Spoken audio for turns without a published clip (fallbacks, referrals,
// busy): the TV then always hears the same single narrator instead of
// whatever voice the TV browser happens to have. Content-addressed by
// text hash and cached per instance; failures return null and the TV
// simply shows the text.
export async function ensureSpokenAudio(text: string) {
  if (!text.trim()) return null

  const textHash = createHash('sha256').update(text).digest('hex')
  const cached = spokenCache.get(textHash)

  if (cached) return cached

  try {
    const { audio, voice } = await synthesizeSpeech(text)
    const blob = await put(`spoken/${textHash}-${voice}.mp3`, audio, {
      access: 'public',
      contentType: 'audio/mpeg',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 31536000,
    })

    spokenCache.set(textHash, blob.url)
    return blob.url
  } catch (error) {
    console.warn(
      'Spoken-audio synthesis failed:',
      error instanceof Error ? error.message : String(error),
    )
    return null
  }
}
