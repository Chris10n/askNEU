// Primary speech synthesis via Microsoft Edge's online TTS service.
//
// Publishing goes through Edge first because it costs no Cloudflare
// neurons: the shared free daily pool (10,000 neurons) is reserved for
// transcription, which fast-fails for the rest of the day once Aura
// publishes drain it. When ELEVENLABS_API_KEY is set, ElevenLabs is
// the single voice instead (see cloudflare.ts); there is deliberately
// no cross-provider fallback either way.
// The voice is a single warm, natural female assistant narrator
// (en-US-JennyNeural, the closest Edge voice to a polished Siri-style
// delivery) at a slightly slower rate and lifted pitch for smooth
// pacing. Protocol and Sec-MS-GEC v2 token
// generation follow the maintained Python edge-tts client (including its
// custom SHA-256/CS64 digests) — see edgeTts.test.ts for fixed vectors.

import { randomBytes, randomUUID } from 'node:crypto'
import WebSocket from 'ws'

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const SEC_MS_GEC_VERSION = '2-143.0.3650.75'
export const EDGE_VOICE = 'en-US-JennyNeural'
const WIN_EPOCH_SECONDS = 11644473600

const MASK = 0xffffffff
const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]
const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
]
const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491, 0xc0dd25a0,
  0xf9e70ab6, 0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33, 0xd258b060, 0x72766564,
]
const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]
const SHA256_ADJUSTMENT = 0xc9dc06a7
const SHA256_BLOCK_CONSTANTS = [
  ...SHA256_ROUND_CONSTANTS.slice(0, 14),
  SHA256_ADJUSTMENT,
  ...SHA256_ROUND_CONSTANTS.slice(15),
]
const SHA256_SIGMA0_ADJUSTMENT = 0x059c0b80
const SHA256_SIGMA1_ADJUSTMENT = 0x000b92c0
const CS64_COEFFICIENTS: Array<[number, number]> = [
  [0xe82e91b1, 0xb32700d0], [0x44de24c6, 0x88dff51d], [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf], [0x8d1ec211, 0xd405b4d5], [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6], [0xf0a5b9d5, 0x82b2c1fb], [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464], [0xbed20560, 0x3c3c74f3], [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1], [0xcb49e3c6, 0xc5626167],
]
const CS64_FACTOR = 0x82893933
const CS64_ADJUSTMENT0 = 0xf2f90b1a
const CS64_ADJUSTMENT1 = 0x0b1a0000

function rol16(value: number): number {
  const v = value >>> 0
  return ((v << 16) | (v >>> 16)) >>> 0
}

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0
}

function sigma0(value: number): number {
  return (rotr(value, 7) ^ rotr(value, 18) ^ (value >>> 3)) >>> 0
}

function sigma1(value: number): number {
  return (rotr(value, 17) ^ rotr(value, 19) ^ (value >>> 10)) >>> 0
}

function sha256Rounds(
  state: number[],
  words: number[],
  firstRound: number,
): number[] {
  const constants = firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS
  let [a, b, c, d, e, f, g, h] = state
  for (let i = firstRound; i < 64; i++) {
    const bigSigma1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0
    const choose = ((e & f) ^ (~e & g)) >>> 0
    const temp1 = (h + bigSigma1 + choose + constants[i] + words[i]) >>> 0
    const bigSigma0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0
    const majority = ((a & b) ^ (a & c) ^ (b & c)) >>> 0
    const temp2 = (bigSigma0 + majority) >>> 0
    h = g
    g = f
    f = e
    e = (d + temp1) >>> 0
    d = c
    c = b
    b = a
    a = (temp1 + temp2) >>> 0
  }
  return [a, b, c, d, e, f, g, h]
}

function expandSchedule(words: number[], firstWord: number): void {
  for (let i = firstWord; i < 64; i++) {
    words[i] =
      (sigma1(words[i - 2]) + words[i - 7] + sigma0(words[i - 15]) + words[i - 16]) >>> 0
  }
}

function sha256Init(data: Buffer): number[] {
  const words: number[] = new Array(64).fill(0)
  words[14] = data.readUIntBE(0, 3)
  words[15] = data.readUIntBE(3, 4)
  for (let i = 16; i < 30; i++) {
    let value = SHA256_SCHEDULE[i - 16]
    if (i - 2 >= 14) {
      value += i === 16
        ? (sigma1(words[i - 2]) ^ SHA256_SIGMA1_ADJUSTMENT)
        : sigma1(words[i - 2])
    }
    if (i - 7 >= 14) value += words[i - 7]
    if (i - 15 >= 14) {
      value += i === 29
        ? (sigma0(words[i - 15]) ^ SHA256_SIGMA0_ADJUSTMENT)
        : sigma0(words[i - 15])
    }
    words[i] = value >>> 0
  }
  words[30] =
    (sigma1(words[28]) +
      words[23] +
      sigma0(words[15]) +
      words[14] +
      SHA256_ADJUSTMENT -
      SHA256_ROUND_CONSTANTS[14]) >>>
    0
  expandSchedule(words, 31)
  const working = sha256Rounds([...SHA256_STATE], words, 14)
  return SHA256_INITIAL.map((word, i) => (word + working[i]) >>> 0)
}

function sha256Digest(data: Buffer): Buffer {
  if (data.length < 7) throw new Error('Token salt must contain at least seven bytes')
  const length = 57 + data.length
  const padZeros = ((55 - length) % 64 + 64) % 64
  const padded = Buffer.concat([
    data.subarray(7),
    Buffer.from([0x80]),
    Buffer.alloc(padZeros),
    (() => {
      const b = Buffer.alloc(8)
      b.writeBigUInt64BE(BigInt(length * 8))
      return b
    })(),
  ])
  let state = sha256Init(data.subarray(0, 7))
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words: number[] = []
    for (let i = 0; i < 16; i++) words.push(padded.readUInt32BE(offset + i * 4))
    expandSchedule(words, 16)
    const working = sha256Rounds(state, words, 0)
    state = state.map((word, i) => (word + working[i]) >>> 0)
  }
  const out = Buffer.alloc(32)
  state.forEach((word, i) => out.writeUInt32BE(word, i * 4))
  return out
}

function wordsLe4Even(data: Buffer): number[] {
  const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)])
  const words: number[] = []
  for (let i = 0; i < padded.length; i += 4) words.push(padded.readUInt32LE(i))
  if (words.length % 2) words.push(0)
  return words
}

function cs64Digest(data: Buffer, digest: Buffer): [number, number] {
  let keyA = (digest.readUInt32LE(0) | 1) >>> 0
  let keyB = (digest.readUInt32LE(4) | 1) >>> 0
  const factors = [Math.imul(keyA, CS64_FACTOR) >>> 0, Math.imul(keyB, CS64_FACTOR) >>> 0]
  const terms = CS64_COEFFICIENTS.map(([coefficient], i) =>
    Math.imul(coefficient, factors[i % 2]) >>> 0)
  const offsets = CS64_COEFFICIENTS.map(([, offset]) => offset)
  wordsLe4Even(Buffer.concat([Buffer.from([0]), data])).forEach((word, index) => {
    let term = Math.imul(word, index % 2 === 0 ? keyA : keyB) >>> 0
    let offset = Math.imul(rol16(word), index % 2 === 0 ? 0xef0569fb : 0xc31713db) >>> 0
    if (index === 0) {
      term = (term + Math.imul(CS64_ADJUSTMENT0, factors[0])) >>> 0
      offset = (offset + CS64_ADJUSTMENT1) >>> 0
    }
    terms.push(term)
    offsets.push(offset)
  })

  let swapAcc = 0
  let swapLast = 0
  let state = 0
  let acc = 0
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i]
    const y = terms[i + 1]
    let t = rol16((offsets[i] + x) >>> 0)
    let q = Math.imul(t, 0x76f50f34) >>> 0
    swapAcc = (swapAcc + (((Math.imul(rol16(q), 0xc3efea97) >>> 0) + q) >>> 0)) >>> 0
    t = rol16((offsets[i + 1] + y) >>> 0)
    q = Math.imul(t, 0x1881ce3c) >>> 0
    swapLast = (((Math.imul(rol16(q), 0x35bd1ec9) >>> 0) + q) >>> 0)
    swapAcc = (swapAcc + swapLast) >>> 0
    state = (Math.imul(state, keyA) + x) >>> 0
    state = Math.imul(rol16(state), 0xcf98b111) >>> 0
    state = Math.imul(rol16(state), 0x87085b9f) >>> 0
    state = Math.imul(rol16(state), 0x12ceb96d) >>> 0
    state = Math.imul(rol16(state), 0x257e1d83) >>> 0
    acc = (acc + state) >>> 0
    t = (Math.imul(state, keyB) + y) >>> 0
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0
    t = Math.imul(rol16(t), 0xd38396ff) >>> 0
    state = Math.imul(rol16(Math.imul(rol16(t), 0x7c932b89) >>> 0), 0xbfa49f69) >>> 0
    acc = (acc + state) >>> 0
  }
  return [(swapLast ^ state) >>> 0, (swapAcc ^ acc) >>> 0]
}

export function generateSecMsGecV2(unixSeconds: number = Date.now() / 1000): string {
  let ticks = unixSeconds + WIN_EPOCH_SECONDS
  ticks -= ticks % 300
  ticks *= 1e7
  const data = Buffer.from(`${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`, 'ascii')
  const digest = sha256Digest(data)
  const [first, second] = cs64Digest(data, digest)
  const packed = Buffer.alloc(8)
  packed.writeUInt32LE(first, 0)
  packed.writeUInt32LE(second, 4)
  return `${packed.toString('hex').toUpperCase()}-${digest.toString('hex').toUpperCase()}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function dateToString(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${WEEKDAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCDate())} ` +
    `${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ` +
    'GMT+0000 (Coordinated Universal Time)'
  )
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export async function synthesizeEdgeSpeech(
  text: string,
): Promise<{ audio: Buffer; voice: string }> {
  const connectionId = randomUUID().replace(/-/g, '')
  const url =
    `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
    `?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${connectionId}` +
    `&Sec-MS-GEC=${generateSecMsGecV2()}` +
    `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let settled = false
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    }
    const timer = setTimeout(() => fail(new Error('Edge TTS timed out')), 30000)

    const ws = new WebSocket(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
        'Accept-Encoding': 'gzip, deflate, br, zstd',
        'Accept-Language': 'en-US,en;q=0.9',
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        Cookie: `muid=${randomBytes(16).toString('hex').toUpperCase()};`,
      },
    })

    ws.on('open', () => {
      const timestamp = dateToString()
      ws.send(
        `X-Timestamp:${timestamp}\r\n` +
          'Content-Type:application/json; charset=utf-8\r\n' +
          'Path:speech.config\r\n\r\n' +
          '{"context":{"synthesis":{"audio":{"metadataoptions":{' +
          '"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"' +
          '},' +
          '"outputFormat":"audio-24khz-48kbitrate-mono-mp3"' +
          '}}}}\r\n',
      )
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
        `<voice name='${EDGE_VOICE}'>` +
        `<prosody pitch='+2Hz' rate='-2%' volume='+0%'>${escapeXml(text)}</prosody>` +
        '</voice></speak>'
      ws.send(
        `X-RequestId:${randomUUID().replace(/-/g, '')}\r\n` +
          'Content-Type:application/ssml+xml\r\n' +
          `X-Timestamp:${timestamp}Z\r\n` +
          'Path:ssml\r\n\r\n' +
          ssml,
      )
    })

    ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      if (!isBinary) {
        const message = data.toString('utf8')
        if (message.includes('Path:turn.end')) {
          if (settled) return
          settled = true
          clearTimeout(timer)
          const audio = Buffer.concat(chunks)
          ws.close()
          if (audio.length === 0) {
            reject(new Error('Edge TTS returned no audio'))
          } else {
            resolve({ audio, voice: `edge-${EDGE_VOICE}` })
          }
        }
        return
      }
      const packet = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
      if (packet.length < 2) return
      const headerLength = packet.readUInt16BE(0)
      const header = packet.subarray(2, 2 + headerLength).toString('utf8')
      if (header.includes('Path:audio')) {
        chunks.push(packet.subarray(2 + headerLength))
      }
    })

    ws.on('error', (error: Error) => fail(error))
    ws.on('close', (code: number) => {
      if (!settled) fail(new Error(`Edge TTS closed before turn end (code ${code}, chunks ${chunks.length})`))
    })
  })
}
