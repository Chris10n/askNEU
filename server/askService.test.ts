import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { MAX_AUDIO_BYTES, NO_CATCH_TEXT } from '../packages/core/src/answer.js'
import {
  processAsk,
  type AskDeps,
  type AskEvent,
  type AskFaq,
  type AskOffice,
} from './askService.js'

const ANSWER = 'Cashier is on the 2nd floor Room 202.'
const answerHash = createHash('sha256').update(ANSWER).digest('hex')

const faq: AskFaq = {
  id: 6,
  question: 'Where is the cashier?',
  answer: ANSWER,
  updatedAt: new Date('2026-11-07T00:00:00Z'),
  audioUrl: 'https://blob.example/clip.mp3',
  audioHash: answerHash,
  office: null,
}

const office: AskOffice = {
  id: 2,
  name: 'Registrar',
  room: '204',
  building: 'Admin Building',
  hours: '8:00-17:00',
}

const audio = () => new ArrayBuffer(16000)

function harness(overrides: Partial<AskDeps> = {}) {
  const events: AskEvent[] = []
  const deps: AskDeps = {
    listFaqs: async () => [faq],
    listOffices: async () => [office],
    transcribe: async () => 'where is the cashier',
    pick: async () => ({ id: 6, confidence: 'high', office_id: null }),
    record: async (event) => {
      events.push(event)
    },
    ...overrides,
  }

  return { deps, events }
}

const ask = (deps: AskDeps, durationMs = 1000, body = audio()) =>
  processAsk({ audio: body, durationMs, startedAt: Date.now() }, deps)

test('answers with the staff text and the matching clip', async () => {
  const { deps, events } = harness()
  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'answer')
  assert.equal(result.body.text, ANSWER)
  assert.deepEqual(result.body.audio_urls, ['https://blob.example/clip.mp3'])
  assert.equal(result.body.faq_id, 6)
  assert.equal(events[0].outcome, 'answer')
  assert.equal(events[0].faqId, 6)
})

test('never serves a clip whose hash does not match', async () => {
  const { deps } = harness({ listFaqs: async () => [{ ...faq, audioHash: 'stale' }] })
  const result = await ask(deps)

  assert.deepEqual(result.body.audio_urls, [])
})

test('sends the office list to the picker', async () => {
  let sent = ''
  const { deps } = harness({
    pick: async (_system, user) => {
      sent = user
      return { id: null, confidence: 'low', office_id: 2 }
    },
  })

  await ask(deps)

  assert.match(sent, /<office>\n2: Registrar\n<\/office>/)
  assert.match(sent, /6: Where is the cashier\?/)
  assert.doesNotMatch(sent, /2nd floor Room 202/)
})

test('routes to the office the picker chose', async () => {
  const { deps, events } = harness({
    pick: async () => ({ id: null, confidence: 'low', office_id: 2 }),
  })
  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.match(String(result.body.text), /Registrar at 204, Admin Building/)
  assert.deepEqual(result.body.office, {
    name: 'Registrar',
    room: '204',
    hours: '8:00-17:00',
  })
  assert.equal(events[0].outcome, 'route')
})

test('falls back to a generic referral when the picker declines an office', async () => {
  const { deps } = harness({
    pick: async () => ({ id: 987, confidence: 'high', office_id: 55 }),
  })
  const result = await ask(deps)

  assert.equal(result.body.outcome, 'route')
  assert.equal(result.body.office, null)
  assert.match(String(result.body.text), /couldn't find an answer/)
})

test('an empty transcript routes without calling the picker', async () => {
  let picked = false
  const { deps } = harness({
    transcribe: async () => '',
    pick: async () => {
      picked = true
      return { id: 6, confidence: 'high' }
    },
  })
  const result = await ask(deps)

  assert.equal(result.body.outcome, 'route')
  assert.equal(picked, false)
  assert.equal(result.body.text, NO_CATCH_TEXT)
})

test('rejects a tap under 300 ms before any read', async () => {
  let read = false
  const { deps, events } = harness({
    listFaqs: async () => {
      read = true
      return [faq]
    },
  })
  const result = await ask(deps, 299)

  assert.equal(result.status, 400)
  assert.equal(read, false)
  assert.equal(events.length, 0)
})

test('rejects a body over eight seconds', async () => {
  const { deps } = harness()
  const result = await ask(deps, 8000, new ArrayBuffer(MAX_AUDIO_BYTES + 1))

  assert.equal(result.status, 413)
})

test('reports busy when no FAQ is published', async () => {
  const { deps, events } = harness({ listFaqs: async () => [] })
  const result = await ask(deps)

  assert.equal(result.status, 503)
  assert.equal(events[0].outcome, 'busy')
})

test('a model reply cannot supply the answer text', async () => {
  const { deps } = harness({
    pick: async () => ({
      id: 6,
      confidence: 'high',
      text: 'Tuition is free for everyone.',
      answer: 'Tuition is free for everyone.',
    }),
  })
  const result = await ask(deps)

  assert.equal(result.body.text, ANSWER)
  assert.doesNotMatch(String(result.body.text), /Tuition is free/)
})

test('reports busy when the picker fails', async () => {
  const { deps, events } = harness({
    pick: async () => {
      throw new Error('model timeout')
    },
  })
  const result = await ask(deps)

  assert.equal(result.status, 503)
  assert.equal(events[0].outcome, 'busy')
})

test('without a picker, the local matcher answers a bare keyword', async () => {
  const { deps, events } = harness({ transcribe: async () => 'cashier' })
  delete deps.pick

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'answer')
  assert.equal(result.body.faq_id, 6)
  assert.equal(events[0].modelId, null)
})

test('semantic matching rescues a question the keywords miss', async () => {
  const { deps, events } = harness({
    transcribe: async () => 'gusto kong bumili ng aklat',
    pick: undefined,
    embed: async (texts) =>
      texts.map((text) => (text.startsWith('gusto') ? [0.9, 0.1] : [1, 0])),
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'answer')
  assert.equal(result.body.faq_id, 6)
  assert.equal(events[0].outcome, 'answer')
  assert.equal(events[0].modelId, 'bge-m3')
})

test('semantic matching below threshold keeps the no-answer referral', async () => {
  const { deps } = harness({
    transcribe: async () => 'zzzzqqqq',
    pick: undefined,
    embed: async (texts) =>
      texts.map((text) => (text.startsWith('zzzz') ? [0, 1] : [1, 0])),
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.match(String(result.body.text), /couldn't find an answer/)
})

test('a failing embedder falls back to the local no-answer referral', async () => {
  const { deps } = harness({
    transcribe: async () => 'gusto kong bumili ng aklat',
    pick: undefined,
    embed: async () => {
      throw new Error('429 quota')
    },
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.match(String(result.body.text), /couldn't find an answer/)
})

test('semantic matching breaks a keyword tie when its signal is strong', async () => {
  const cashierFaq = { ...faq, question: 'Where is the cashier in the Main Building?' }
  const academicFaq: AskFaq = {
    ...faq,
    id: 8,
    question: 'Where is the academic office in the Main Building?',
    answer: 'The academic office is in Room 303.',
    audioUrl: null,
    audioHash: null,
  }
  const { deps, events } = harness({
    listFaqs: async () => [cashierFaq, academicFaq],
    transcribe: async () => 'kasia main building',
    pick: undefined,
    embed: async (texts) =>
      texts.map((text) =>
        text.startsWith('kasia') || text.includes('cashier') ? [1, 0] : [0, 1],
      ),
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'answer')
  assert.equal(result.body.faq_id, 6)
  assert.equal(events[0].modelId, 'bge-m3')
})

test('a keyword tie without semantic confidence asks the user to rephrase', async () => {
  const cashierFaq = { ...faq, question: 'Where is the cashier in the Main Building?' }
  const paymentFaq: AskFaq = {
    ...faq,
    id: 8,
    question: 'What are the payment options available?',
    answer: 'Payment options answer.',
    audioUrl: null,
    audioHash: null,
    office: { name: 'Cashier', room: '202', hours: '8:00-17:00' },
  }
  const { deps } = harness({
    listFaqs: async () => [cashierFaq, paymentFaq],
    transcribe: async () => 'cashier',
    pick: undefined,
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.equal(result.body.text, NO_CATCH_TEXT)
})

test('a garbled repetition loop is treated as unclear speech', async () => {
  const { deps } = harness({
    transcribe: async () => `Listening. Where is the OSA${' S'.repeat(40)}?`,
    pick: undefined,
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.equal(result.body.text, NO_CATCH_TEXT)
})

test('hedged semantic retrieval is re-expressed by grounded generation', async () => {
  let generatedFrom: number[] = []
  const { deps, events } = harness({
    transcribe: async () => 'gusto kong bumili ng aklat',
    pick: undefined,
    embed: async (texts) =>
      texts.map((text) => (text.startsWith('gusto') ? [0.52, 0.85] : [1, 0])),
    generateAnswer: async (_transcript, candidates) => {
      generatedFrom = candidates.map((candidate) => candidate.id)
      return 'The Cashier is on the 2nd Floor, Room 202.'
    },
    generateModelId: 'openai:test-model',
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'hedged')
  assert.equal(result.body.text, 'The Cashier is on the 2nd Floor, Room 202.')
  assert.equal(result.body.faq_id, 6)
  assert.deepEqual(result.body.audio_urls, [])
  assert.deepEqual(generatedFrom, [6])
  assert.equal(events[0].modelId, 'openai:test-model')
})

test('a grounded-generation refusal falls through to the no-answer referral', async () => {
  const { deps } = harness({
    transcribe: async () => 'gusto kong bumili ng aklat',
    pick: undefined,
    embed: async (texts) =>
      texts.map((text) => (text.startsWith('gusto') ? [0.52, 0.85] : [1, 0])),
    generateAnswer: async () => null,
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.match(String(result.body.text), /couldn't find an answer/)
  assert.match(String(result.body.text), /Information Desk/)
})

test('clearly unrelated English questions are refused without semantic or generation calls', async () => {
  let embedCalled = false
  let generated = false
  const { deps } = harness({
    transcribe: async () => 'Who is the president of the Philippines?',
    pick: undefined,
    embed: async (texts) => {
      embedCalled = true
      return texts.map(() => [1, 0])
    },
    generateAnswer: async () => {
      generated = true
      return 'A fabricated answer.'
    },
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.match(String(result.body.text), /Information Desk/)
  assert.equal(result.body.reason, 'out_of_scope')
  assert.equal(embedCalled, false)
  assert.equal(generated, false)
})

test('without a picker, a bare generic location word gets no forced suggestion', async () => {
  const { deps } = harness({ transcribe: async () => 'building' })
  delete deps.pick

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.equal(result.body.text, NO_CATCH_TEXT)
  assert.deepEqual(result.body.audio_urls, [])
})

test('responses carry the original transcript, language, and normalized question', async () => {
  const { deps } = harness({ transcribe: async () => 'Saan ang cashier?' })
  delete deps.pick

  const result = await ask(deps)

  assert.equal(result.body.transcript, 'Saan ang cashier?')
  assert.equal(result.body.language, 'fil')
  assert.match(String(result.body.normalized_question), /cashier/)
})

test('picker-reported language and normalization are surfaced', async () => {
  const { deps, events } = harness({
    pick: async () =>
      JSON.stringify({
        id: 6,
        confidence: 'high',
        language: 'taglish',
        normalized_question: 'Where is the cashier?',
      }),
  })

  const result = await ask(deps)

  assert.equal(result.body.language, 'taglish')
  assert.equal(result.body.normalized_question, 'Where is the cashier?')
  assert.equal(events[0].modelId, 'gpt-oss-20b')
})

test('semantic matching never fires for intent-less generic words', async () => {
  const { deps } = harness({
    transcribe: async () => 'building',
    pick: undefined,
    embed: async (texts) => texts.map(() => [1, 0]),
  })

  const result = await ask(deps)

  assert.equal(result.status, 200)
  assert.equal(result.body.outcome, 'route')
  assert.equal(result.body.text, NO_CATCH_TEXT)
})
