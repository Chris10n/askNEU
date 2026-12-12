// Offline LAN speech-to-text for AskNEU kiosks.
//
// Runs entirely on a PC on the same Wi-Fi as the devkit (no cloud, no
// quota, no API key after the one-time model download). The firmware
// calls POST /transcribe with the same WAV body it sends to /api/ask
// when the cloud transcription path fails; the returned text goes back
// through the normal /api/ask-text flow, so matching and the TV answer
// behave exactly as for a cloud-transcribed question.

import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'

import { env, pipeline } from '@huggingface/transformers'

const PORT = Number(process.env.PORT || 8787)
const MODEL = 'Xenova/whisper-tiny'
const MAX_BODY = 2 * 1024 * 1024

env.cacheDir = fileURLToPath(new URL('./.cache/', import.meta.url))

let transcriber = null
let ready = false

const readyPromise = (async () => {
  console.log(`loading ${MODEL} (first run downloads the model once)...`)
  transcriber = await pipeline('automatic-speech-recognition', MODEL, { dtype: 'q8' })
  ready = true
  console.log('model ready, offline transcription available')
})().catch((error) => {
  console.error('model load failed:', error)
})

function pcmFloat32(body) {
  let pcm = body
  if (body.length > 44 && body.subarray(0, 4).toString('ascii') === 'RIFF') {
    pcm = body.subarray(44)
  }
  const samples = Math.floor(pcm.length / 2)
  const audio = new Float32Array(samples)
  for (let i = 0; i < samples; i += 1) {
    audio[i] = pcm.readInt16LE(i * 2) / 32768
  }
  return audio
}

// Whisper-tiny needs an explicit language (it defaults to English), so
// every clip is transcribed twice and the Tagalog pass wins only when
// its output actually contains Tagalog markers. English speech forced
// through the Tagalog pass comes back as the same English text, so the
// heuristic is safe in both directions.
const TAGALOG_MARKERS = new Set(
  'ang ng sa po aan anang anpo saan nasaan ano anong kailan paano opisina mga ay ba'.split(' '),
)

function tagalogMarkerCount(text) {
  const hits = new Set(
    text.toLowerCase().split(/[^a-z]+/).filter((word) => TAGALOG_MARKERS.has(word)),
  )
  return hits.size
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    sendJson(res, 200, { ok: true, ready, model: MODEL })
    return
  }

  if (req.method !== 'POST' || req.url !== '/transcribe') {
    sendJson(res, 404, { error: 'not found' })
    return
  }

  const chunks = []
  let size = 0
  req.on('data', (chunk) => {
    size += chunk.length
    if (size <= MAX_BODY) chunks.push(chunk)
  })
  req.on('end', async () => {
    if (size > MAX_BODY) {
      sendJson(res, 413, { error: 'audio too large' })
      return
    }
    try {
      await readyPromise
      if (!transcriber) throw new Error('model is not loaded')
      const audio = pcmFloat32(Buffer.concat(chunks))
      const english = (
        await transcriber(audio, { chunk_length_s: 30, language: 'english' })
      ).text.trim()
      const tagalog = (
        await transcriber(audio, { chunk_length_s: 30, language: 'tagalog' })
      ).text.trim()
      const text = tagalogMarkerCount(tagalog) >= 2 ? tagalog : english
      sendJson(res, 200, { text })
    } catch (error) {
      console.error('transcribe failed:', error)
      sendJson(res, 500, { error: 'transcription failed' })
    }
  })
  req.on('error', () => res.destroy())
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`askneu local STT listening on port ${PORT}`)
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        console.log(`  devkit URL: http://${entry.address}:${PORT}`)
      }
    }
  }
})
