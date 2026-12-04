import { Mp3Encoder } from '@breezystack/lamejs'
import createEspeak from 'espeak-ng'

export async function synthesizeLocalSpeech(text: string) {
  const engine = await createEspeak({
    arguments: ['-v', 'en-us', '-b', '1', '-w', '/answer.wav', '--', text],
  })
  const wave = Buffer.from(engine.FS.readFile('/answer.wav'))

  // eSpeak writes a 44-byte header followed by mono 16-bit PCM.
  const headerSize = 44
  if (wave.length <= headerSize || wave.length % 2 || wave.toString('ascii', 36, 40) !== 'data') {
    throw new Error('Local speech synthesis produced invalid PCM audio')
  }

  const encoder = new Mp3Encoder(1, wave.readUInt32LE(24), 48)
  const samples = new Int16Array(1152)
  const chunks: Buffer[] = []
  for (let offset = headerSize; offset < wave.length; ) {
    const count = Math.min(samples.length, (wave.length - offset) / 2)
    for (let index = 0; index < count; index += 1, offset += 2) {
      samples[index] = wave.readInt16LE(offset)
    }
    chunks.push(Buffer.from(encoder.encodeBuffer(samples.subarray(0, count))))
  }
  chunks.push(Buffer.from(encoder.flush()))
  return Buffer.concat(chunks)
}
