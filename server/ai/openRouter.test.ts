import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { openRouterModelId, pickFaqOpenRouter } from './openRouter.js'

async function withFetchStub<T>(
  stub: typeof fetch,
  run: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = stub
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

test('posts the picker prompt to OpenRouter at temperature zero', async () => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  delete process.env.ASKNEU_OPENROUTER_MODEL
  let sentUrl = ''
  let sentInit: RequestInit | undefined

  const content = await withFetchStub(
    (async (url, init) => {
      sentUrl = String(url)
      sentInit = init
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"id":4,"confidence":"high"}' } }],
        }),
      } as Response
    }) as typeof fetch,
    () => pickFaqOpenRouter('system prompt', 'user prompt'),
  )

  assert.equal(content, '{"id":4,"confidence":"high"}')
  assert.equal(sentUrl, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(openRouterModelId(), 'openai/gpt-4o-mini')
  const headers = sentInit?.headers as Record<string, string>
  assert.equal(headers.Authorization, 'Bearer test-key')
  const body = JSON.parse(String(sentInit?.body)) as {
    model: string
    temperature: number
    messages: Array<{ role: string; content: string }>
  }
  assert.equal(body.temperature, 0)
  assert.equal(body.messages[0].content, 'system prompt')
  assert.equal(body.messages[1].content, 'user prompt')
  delete process.env.OPENROUTER_API_KEY
})

test('throws a descriptive error on a failed OpenRouter request', async () => {
  process.env.OPENROUTER_API_KEY = 'test-key'

  await withFetchStub(
    (async () =>
      ({
        ok: false,
        status: 429,
        text: async () => 'rate limited',
      }) as unknown as Response) as typeof fetch,
    async () => {
      await assert.rejects(pickFaqOpenRouter('system', 'user'), /status 429/)
    },
  )
  delete process.env.OPENROUTER_API_KEY
})

test('throws when no API key is configured', async () => {
  delete process.env.OPENROUTER_API_KEY
  await assert.rejects(pickFaqOpenRouter('system', 'user'), /not configured/)
})
