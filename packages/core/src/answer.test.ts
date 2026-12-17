import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  audioMatchesAnswer,
  checkUpload,
  MAX_AUDIO_BYTES,
  needsAudioRegeneration,
  referralText,
} from './answer.js'

test('rejects an empty body', () => {
  assert.deepEqual(checkUpload(0, 1000), {
    status: 400,
    error: 'Empty audio body',
  })
})

test('accepts a clip at the minimum length', () => {
  assert.equal(checkUpload(16000, 300), null)
})

test('rejects a tap shorter than 300 ms', () => {
  assert.deepEqual(checkUpload(16000, 299), {
    status: 400,
    error: 'Recording shorter than 300 ms',
  })
})

test('rejects a missing duration header', () => {
  assert.deepEqual(checkUpload(16000, Number.NaN), {
    status: 400,
    error: 'Invalid duration header',
  })
})

test('accepts an eight second clip', () => {
  assert.equal(checkUpload(MAX_AUDIO_BYTES, 8000), null)
})

test('rejects a body larger than eight seconds', () => {
  assert.deepEqual(checkUpload(MAX_AUDIO_BYTES + 1, 8000), {
    status: 413,
    error: 'Recording exceeds 8000 ms',
  })
})

test('rejects a duration header over eight seconds', () => {
  assert.deepEqual(checkUpload(16000, 8001), {
    status: 413,
    error: 'Recording exceeds 8000 ms',
  })
})

test('names the room and building in a referral', () => {
  assert.equal(
    referralText({
      name: 'Registrar',
      room: '204',
      building: 'Admin Building',
      hours: '8:00-17:00',
    }),
    "I couldn't find that in my published information. Please visit the Registrar at 204, Admin Building (8:00-17:00).",
  )
})

test('omits placeholder hours from a referral', () => {
  assert.equal(
    referralText({
      name: 'Multimedia Office',
      room: '335, 3rd Floor',
      building: 'Main Building',
      hours: 'Not specified',
    }),
    "I couldn't find that in my published information. Please visit the Multimedia Office at 335, 3rd Floor, Main Building.",
  )
})

test('falls back to a generic referral without an office', () => {
  assert.equal(
    referralText(null),
    "Sorry, I couldn't find an answer. Please try asking the Information Desk on the 2nd Floor.",
  )
})

const published = { status: true, answer: 'one' }
const draft = { status: false, answer: 'one' }

test('regenerates audio when a published answer changes', () => {
  assert.equal(needsAudioRegeneration(published, { answer: 'two' }), true)
})

test('does not touch audio when a draft answer changes', () => {
  assert.equal(needsAudioRegeneration(draft, { answer: 'two' }), false)
})

test('ensures audio on every publish', () => {
  assert.equal(needsAudioRegeneration(published, { status: true }), true)
})

test('does not regenerate while unpublishing', () => {
  assert.equal(
    needsAudioRegeneration(published, { status: false, answer: 'two' }),
    false,
  )
})

test('does not regenerate when nothing relevant changed', () => {
  assert.equal(needsAudioRegeneration(published, {}), false)
})

const ONE_HASH = '7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed'

test('serves a clip only when its hash matches the answer', () => {
  assert.equal(audioMatchesAnswer(ONE_HASH, 'one'), true)
  assert.equal(audioMatchesAnswer(ONE_HASH, 'two'), false)
  assert.equal(audioMatchesAnswer(null, 'one'), false)
})
