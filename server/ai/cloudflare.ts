import { synthesizeLocalSpeech } from './localSpeech.js'

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4/accounts'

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
      throw new Error(`Cloudflare AI request failed with status ${response.status}`)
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
      // The kiosk answers in English; pin it so noise is not "detected" as
      // another language. VAD + no previous text keep silence from hallucinating.
      language: 'en',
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

export async function synthesizeSpeech(text: string) {
  if (!text.trim()) {
    throw new Error('Cannot synthesize empty text')
  }

  const input = { text, speaker: 'luna', encoding: 'mp3' }
  try {
    const audio = await runCloudflareBinary('@cf/deepgram/aura-2-en', input, 10000)
    return { audio, voice: 'aura-2-en-luna' }
  } catch (error) {
    if (!canUseSpeechFallback(error)) throw error
    console.warn('Aura 2 unavailable for FAQ audio:', String(error))
  }

  try {
    const audio = await runCloudflareBinary('@cf/deepgram/aura-1', input, 10000)
    return { audio, voice: 'aura-1-luna' }
  } catch (error) {
    if (!canUseSpeechFallback(error)) throw error
    console.warn('Generating FAQ audio locally after Aura 1 failed:', String(error))
    return { audio: await synthesizeLocalSpeech(text), voice: 'espeak-ng-en-us' }
  }
}
