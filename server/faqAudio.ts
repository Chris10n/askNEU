import { createHash } from 'node:crypto'
import { put } from '@vercel/blob'
import { and, eq } from 'drizzle-orm'
import { db } from './db/index.js'
import { faqAudio } from './db/tables/app.js'
import { synthesizeSpeech } from './ai/cloudflare.js'

// Synthesises the answer once per distinct text. The Blob path contains the
// hash, so an edited answer gets a new URL and the kiosk never plays stale
// audio. Shared by the staff publish routes and scripts/seed-faqs.ts.
export async function ensureAudio(id: number, answer: string, force = false) {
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
