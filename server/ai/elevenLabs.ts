// ElevenLabs speech synthesis: the single publish voice when
// ELEVENLABS_API_KEY is configured. Without a key the kiosk keeps
// using the Edge narrator (see cloudflare.ts synthesizeSpeech) -
// the deployment always speaks in exactly one voice.

const ELEVENLABS_URL = 'https://api.elevenlabs.io/v1/text-to-speech'

export function elevenLabsVoiceId() {
  // Default: Rachel, ElevenLabs' premade warm female narrator.
  // Override with ASKNEU_ELEVENLABS_VOICE_ID to use a cloned/custom voice.
  return process.env.ASKNEU_ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'
}

export function elevenLabsModelId() {
  return process.env.ASKNEU_ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2'
}

export async function synthesizeElevenLabs(text: string) {
  const apiKey = process.env.ELEVENLABS_API_KEY

  if (!apiKey) {
    throw new Error('ELEVENLABS_API_KEY is not configured')
  }

  const voiceId = elevenLabsVoiceId()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20000)

  try {
    const response = await fetch(`${ELEVENLABS_URL}/${voiceId}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: elevenLabsModelId(),
        voice_settings: {
          stability: 0.55,
          similarity_boost: 0.75,
          use_speaker_boost: true,
        },
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200)
      throw new Error(`ElevenLabs request failed with status ${response.status}: ${detail}`)
    }

    const audio = Buffer.from(await response.arrayBuffer())

    if (!audio.length) {
      throw new Error('ElevenLabs returned no audio')
    }

    return { audio, voice: `elevenlabs-${voiceId}` }
  } finally {
    clearTimeout(timeout)
  }
}
