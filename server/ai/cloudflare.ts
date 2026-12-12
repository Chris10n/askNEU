import { synthesizeEdgeSpeech } from './edgeTts.js'

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4/accounts'

export class SpeechQuotaError extends Error {
  constructor() {
    super('Cloudflare’s daily audio quota is exhausted. It resets daily at 8:00 a.m. Philippine time.')
  }
}

class CloudflareAudioError extends Error {
  constructor(readonly status: number) {
    super(`Cloudflare AI request failed with status ${status}`)
  }
}

function getCloudflareUrl(model: string) {
  const accountId = process.env.CF_ACCOUNT_ID

  if (!accountId) {
    throw new Error('CF_ACCOUNT_ID is not configured')
  }

  return `${CLOUDFLARE_API}/${accountId}/ai/run/${model}`
}

async function runCloudflare(model: string, body: unknown, timeoutMs: number) {
  const token = process.env.CF_API_TOKEN

  if (!token) {
    throw new Error('CF_API_TOKEN is not configured')
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(getCloudflareUrl(model), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        errors?: { code?: number; message?: string }[]
      } | null
      const upstream = payload?.errors?.[0]
      const detail = upstream
        ? ` (code ${upstream.code ?? '?'}: ${upstream.message ?? 'no message'})`
        : ''
      throw new Error(`Cloudflare AI request failed with status ${response.status}${detail}`)
    }

    const payload = (await response.json()) as {
      success?: boolean
      result?: unknown
      errors?: unknown
    }

    if (payload.success === false || payload.result === undefined) {
      throw new Error('Cloudflare AI returned no result')
    }

    return payload.result
  } finally {
    clearTimeout(timeout)
  }
}

async function runCloudflareBinary(
  model: string,
  body: unknown,
  timeoutMs: number,
) {
  const token = process.env.CF_API_TOKEN

  if (!token) {
    throw new Error('CF_API_TOKEN is not configured')
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(getCloudflareUrl(model), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    if (!response.ok) {
      if (response.status === 429) {
        const payload = await response.json().catch(() => null) as {
          errors?: { code?: number; message?: string }[]
        } | null
        if (payload?.errors?.some(({ code, message }) =>
          code === 3036 || message?.includes('daily free allocation'),
        )) {
          throw new SpeechQuotaError()
        }
      }
      throw new CloudflareAudioError(response.status)
    }

    const audio = Buffer.from(await response.arrayBuffer())
    if (!response.headers.get('content-type')?.startsWith('audio/') || !audio.length) {
      throw new CloudflareAudioError(502)
    }
    return audio
  } finally {
    clearTimeout(timeout)
  }
}

export async function transcribeAudio(audio: ArrayBuffer) {
  const result = await runCloudflare(
    '@cf/openai/whisper-large-v3-turbo',
    {
      audio: Buffer.from(audio).toString('base64'),
      // No language pin: Whisper auto-detects, so Tagalog/Taglish speech
      // transcribes as spoken and the matcher maps meaning onto the
      // English FAQ set. VAD + no previous text keep silence from
      // hallucinating.
      vad_filter: true,
      condition_on_previous_text: false,
    },
    6000,
  )

  if (
    typeof result !== 'object' ||
    result === null ||
    !('text' in result) ||
    typeof result.text !== 'string'
  ) {
    throw new Error('Whisper returned an invalid transcript')
  }

  return result.text.trim()
}

// Multilingual embeddings (bge-m3) for semantic FAQ matching: a Tagalog
// or paraphrased question lands near the intended English FAQ even when
// no keywords overlap. Cost is ~1 neuron per million-token scale, i.e.
// negligible against the daily pool.
export async function embedTexts(texts: string[]) {
  const result = await runCloudflare('@cf/baai/bge-m3', { text: texts }, 15000)
  const data = (result as { data?: unknown })?.data

  if (
    !Array.isArray(data) ||
    data.length !== texts.length ||
    !data.every((vector) => Array.isArray(vector) && vector.every((n) => typeof n === 'number'))
  ) {
    throw new Error('Embedding model returned an invalid response')
  }

  return data as number[][]
}

export async function pickFaq(system: string, user: string) {
  const pickBody = (withReasoning: boolean) => ({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0,
    max_tokens: 512,
    ...(withReasoning ? { reasoning_effort: 'low' } : {}),
  })

  let result: unknown

  try {
    result = await runCloudflare(
      '@cf/openai/gpt-oss-20b',
      pickBody(true),
      8000,
    )
  } catch (error) {
    // reasoning_effort is accepted today but is not in the published request
    // schema; if a provider update rejects it, the pick must still run.
    if (!(error instanceof Error) || !error.message.includes('status 400')) {
      throw error
    }

    result = await runCloudflare(
      '@cf/openai/gpt-oss-20b',
      pickBody(false),
      8000,
    )
  }

  if (typeof result === 'string') {
    return result
  }

  if (
    typeof result === 'object' &&
    result !== null &&
    'response' in result &&
    typeof result.response === 'string'
  ) {
    return result.response
  }

  if (
    typeof result === 'object' &&
    result !== null &&
    'choices' in result &&
    Array.isArray(result.choices)
  ) {
    const firstChoice = result.choices[0]

    if (
      typeof firstChoice === 'object' &&
      firstChoice !== null &&
      'message' in firstChoice &&
      typeof firstChoice.message === 'object' &&
      firstChoice.message !== null &&
      'content' in firstChoice.message &&
      typeof firstChoice.message.content === 'string'
    ) {
      return firstChoice.message.content
    }
  }

  throw new Error('FAQ picker returned an invalid response')
}

function canUseSpeechFallback(error: unknown) {
  if (error instanceof CloudflareAudioError) {
    return error.status === 408 || error.status === 429 || error.status >= 500
  }
  return error instanceof Error && (error.name === 'AbortError' || error instanceof TypeError)
}

// The single AskNEU voice: one young female narrator for every published
// answer clip, on every kiosk. Never switch speakers per-answer. Luna is
// the Aura fallback voice; the primary publish voice is Edge's warm
// assistant narrator (see synthesizeSpeech).
export const ASKNEU_VOICE = 'luna'

export async function synthesizeSpeech(text: string) {
  if (!text.trim()) {
    throw new Error('Cannot synthesize empty text')
  }

  // Edge TTS first: it costs no Cloudflare neurons. The free daily pool is
  // 10,000 neurons account-wide, and Aura publishes (~2,727 neurons per 1k
  // chars) drain it in one batch, after which Whisper transcription
  // fast-fails with 429 (code 4006) for the rest of the day. Publishing
  // must not spend the pool that transcription needs.
  try {
    return await synthesizeEdgeSpeech(text)
  } catch (error) {
    console.warn('Edge TTS unavailable for FAQ audio, falling back to Aura:', String(error))
  }

  const input = { text, speaker: ASKNEU_VOICE, encoding: 'mp3' }
  try {
    const audio = await runCloudflareBinary('@cf/deepgram/aura-2-en', input, 10000)
    return { audio, voice: `aura-2-en-${ASKNEU_VOICE}` }
  } catch (error) {
    if (error instanceof SpeechQuotaError) {
      console.warn('Aura 2 daily quota exhausted, falling back to Aura 1 with the same voice:', error.message)
    } else if (!canUseSpeechFallback(error)) {
      throw error
    } else {
      console.warn('Aura 2 unavailable for FAQ audio:', String(error))
    }
  }

  try {
    const audio = await runCloudflareBinary('@cf/deepgram/aura-1', input, 10000)
    return { audio, voice: `aura-1-${ASKNEU_VOICE}` }
  } catch (error) {
    if (error instanceof SpeechQuotaError) {
      console.warn('Aura 1 daily quota exhausted:', error.message)
    } else if (!canUseSpeechFallback(error)) {
      throw error
    } else {
      console.warn('Aura 1 unavailable for FAQ audio:', String(error))
    }

    throw error
  }
}
