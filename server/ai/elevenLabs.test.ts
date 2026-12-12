import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { elevenLabsVoiceId, synthesizeElevenLabs } from './elevenLabs.js'

async function withFetchStub<T>(stub: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = stub
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

test('synthesizes speech through ElevenLabs with the configured voice', async () => {
  process.env.ELEVENLABS_API_KEY = 'test-key'
  delete process.env.ASKNEU_ELEVENLABS_VOICE_ID
  let sentUrl = ''
  let sentHeaders: Record<string, string> = {}

  const result = await withFetchStub(
    (async (url, init) => {
      sentUrl = String(url)
      sentHeaders = init?.headers as Record<string, string>
      return {
        ok: true,
        arrayBuffer: async () => new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer,
      } as Response
    }) as typeof fetch,
    () => synthesizeElevenLabs('Where is the Cashier?'),
  )

  assert.equal(result.voice, `elevenlabs-${elevenLabsVoiceId()}`)
  assert.equal(result.audio.length, 4)
  assert.match(sentUrl, /api\.elevenlabs\.io\/v1\/text-to-speech\//)
  assert.equal(sentHeaders['xi-api-key'], 'test-key')
  delete process.env.ELEVENLABS_API_KEY
})

test('throws when no ElevenLabs key is configured', async () => {
  delete process.env.ELEVENLABS_API_KEY
  await assert.rejects(synthesizeElevenLabs('hello'), /not configured/)
})
