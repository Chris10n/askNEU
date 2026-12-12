// OpenRouter intent picker: an LLM reranker that understands the
// student's actual intent across Filipino, Tagalog, Taglish, and
// English, including misspellings and incomplete phrasing. It only
// selects a published FAQ id / office and reports language plus a
// normalized rewrite for logging - answer text always comes from the
// database row, so nothing here can fabricate university information.
//
// Enabled when OPENROUTER_API_KEY is set (see routes/ask.ts askDeps);
// ASKNEU_OPENROUTER_MODEL overrides the default model. Temperature 0
// keeps the same question mapping to the same FAQ.

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

export function openRouterModelId() {
  return process.env.ASKNEU_OPENROUTER_MODEL || 'openai/gpt-4o-mini'
}

export async function pickFaqOpenRouter(system: string, user: string) {
  const apiKey = process.env.OPENROUTER_API_KEY

  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not configured')
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)

  try {
    const response = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'AskNEU Kiosk',
      },
      body: JSON.stringify({
        model: openRouterModelId(),
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: controller.signal,
    })

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200)
      throw new Error(`OpenRouter request failed with status ${response.status}: ${detail}`)
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>
    }
    const content = payload.choices?.[0]?.message?.content

    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('OpenRouter returned an invalid response')
    }

    return content
  } finally {
    clearTimeout(timeout)
  }
}
