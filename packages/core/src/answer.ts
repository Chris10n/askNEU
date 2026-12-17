// Limits and wording shared by the kiosk contract, so the numbers live in one
// place instead of being repeated in the route and the firmware docs.

import { createHash } from 'node:crypto'

export const MIN_QUESTION_MS = 300
export const MAX_QUESTION_MS = 8000
export const MAX_AUDIO_BYTES = 16000 * 2 * (MAX_QUESTION_MS / 1000) + 44

export type UploadProblem = {
  status: 400 | 413
  error: string
}

export function checkUpload(bytes: number, durationMs: number): UploadProblem | null {
  if (bytes === 0) {
    return { status: 400, error: 'Empty audio body' }
  }

  if (bytes > MAX_AUDIO_BYTES) {
    return { status: 413, error: `Recording exceeds ${MAX_QUESTION_MS} ms` }
  }

  if (!Number.isFinite(durationMs)) {
    return { status: 400, error: 'Invalid duration header' }
  }

  if (durationMs < MIN_QUESTION_MS) {
    return { status: 400, error: `Recording shorter than ${MIN_QUESTION_MS} ms` }
  }

  if (durationMs > MAX_QUESTION_MS) {
    return { status: 413, error: `Recording exceeds ${MAX_QUESTION_MS} ms` }
  }

  return null
}

export type ReferralOffice = {
  name: string
  room: string
  building: string | null
  hours: string
}

// Returned when speech-to-text heard nothing usable. The TV recognises this
// exact text (mirrored in src/TvScreen.tsx) and shows its "Didn't catch
// that" variant instead of the generic no-match fallback.
export const NO_CATCH_TEXT =
  "I didn't catch that. Please tap the devkit and speak clearly, then try again."

export function referralText(office?: ReferralOffice | null) {
  if (!office) {
    return "Sorry, I couldn't find an answer. Please try asking the Information Desk on the 2nd Floor."
  }

  const place = office.building ? `${office.room}, ${office.building}` : office.room

  // Placeholder hours ("Not specified", blank, or a dash) are never
  // spoken or shown — the clause is simply omitted.
  const hours = office.hours?.trim() ?? ''
  const hoursPart =
    hours && hours !== '—' && !/not specified/i.test(hours) ? ` (${hours})` : ''

  return `I couldn't find that in my published information. Please visit the ${office.name} at ${place}${hoursPart}.`
}

// A published answer must never be served with an older clip. Publishing always
// makes sure one exists; an answer edit only matters while the entry is public.
export function needsAudioRegeneration(
  current: { status: boolean; answer: string },
  patch: { status?: boolean; answer?: string },
) {
  const staysPublished = patch.status ?? current.status
  const answerChanged = (patch.answer ?? current.answer) !== current.answer

  return staysPublished && (patch.status === true || answerChanged)
}

// The clip is only usable when its text hash matches the row being served. This
// holds even if a write half-failed and left an older clip behind.
export function audioMatchesAnswer(textHash: string | null, answer: string) {
  return textHash !== null &&
    textHash === createHash('sha256').update(answer).digest('hex')
}
