import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { generateGroundedAnswer, openAIModelId, pickFaqOpenAI } from './openai.js'

async function withFetchStub<T>(stub: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = stub
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

function jsonResponse(content: string) {
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
  } as Response
}

test('picker posts at temperature zero and returns model content', async () => {
  process.env.OPENAI_API_KEY = 'test-key'
  delete process.env.ASKNEU_OPENAI_MODEL
  let sentBody = ''

  const content = await withFetchStub(
    (async (_url, init) => {
      sentBody = String(init?.body)
      return jsonResponse('{"id":4,"confidence":"high"}')
    }) as typeof fetch,
    () => pickFaqOpenAI('system prompt', 'user prompt'),
  )

  assert.match(content, /"id":4/)
  assert.equal(openAIModelId(), 'gpt-4o-mini')
  const body = JSON.parse(sentBody) as { temperature: number; model: string }
  assert.equal(body.temperature, 0)
  assert.equal(body.model, 'gpt-4o-mini')
  delete process.env.OPENAI_API_KEY
})

test('grounded generation returns the model answer when passages answer', async () => {
  process.env.OPENAI_API_KEY = 'test-key'

  const answer = await withFetchStub(
    (async () => jsonResponse('The Cashier is on the 2nd Floor, Room 202.')) as typeof fetch,
    () =>
      generateGroundedAnswer('Saan ang cashier?', [
        { question: 'Where is the Cashier?', answer: 'The Cashier is on the 2nd Floor, Room 202.' },
      ]),
  )

  assert.equal(answer, 'The Cashier is on the 2nd Floor, Room 202.')
  delete process.env.OPENAI_API_KEY
})

test('grounded generation returns null on REFUSE and without passages', async () => {
  process.env.OPENAI_API_KEY = 'test-key'

  const refused = await withFetchStub(
    (async () => jsonResponse('REFUSE')) as typeof fetch,
    () =>
      generateGroundedAnswer('Who is the president of the Philippines?', [
        { question: 'Where is the Cashier?', answer: 'Room 202.' },
      ]),
  )

  assert.equal(refused, null)
  assert.equal(await generateGroundedAnswer('anything', []), null)
  delete process.env.OPENAI_API_KEY
})
