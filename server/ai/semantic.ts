// Semantic rescue for questions the keyword matcher cannot place:
// multilingual embeddings (bge-m3) compare meaning, so Tagalog,
// Taglish, mispronounced, or reworded questions can still land on the
// intended English FAQ. FAQ vectors are cached per warm instance and
// keyed by the FAQ's updatedAt + question, so edits never serve stale
// vectors. Any embedding failure (e.g. daily quota spent) propagates
// to the caller, which keeps the local-match result.

import type { AskFaq } from '../askService.js'

export type EmbedFn = (texts: string[]) => Promise<number[][]>

export const SEMANTIC_ANSWER_THRESHOLD = 0.55
export const SEMANTIC_HEDGE_THRESHOLD = 0.48

const cache = new Map<string, number[]>()

function faqCacheKey(faq: AskFaq): string {
  return `${faq.id}|${faq.updatedAt.toISOString()}|${faq.question}|${faq.office?.name ?? ''}`
}

function faqText(faq: AskFaq): string {
  return `${faq.question} ${faq.office?.name ?? ''}`.trim()
}

function cosine(a: number[], b: number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom === 0 ? 0 : dot / denom
}

export type SemanticCandidate = { faqId: number; score: number }

export async function semanticBestMatch(
  transcript: string,
  faqs: AskFaq[],
  embed: EmbedFn,
): Promise<{
  faq: AskFaq
  score: number
  confidence: 'high' | 'low'
  candidates: SemanticCandidate[]
} | null> {
  const missing = faqs.filter((faq) => !cache.has(faqCacheKey(faq)))
  let queryVector: number[]

  if (missing.length > 0) {
    const vectors = await embed([...missing.map(faqText), transcript])
    if (vectors.length !== missing.length + 1) {
      throw new Error('Embedding model returned an unexpected vector count')
    }
    missing.forEach((faq, index) => cache.set(faqCacheKey(faq), vectors[index]))
    queryVector = vectors[vectors.length - 1]
  } else {
    const [vector] = await embed([transcript])
    if (!vector) throw new Error('Embedding model returned no query vector')
    queryVector = vector
  }

  const scored: Array<{ faq: AskFaq; score: number }> = []
  for (const faq of faqs) {
    const vector = cache.get(faqCacheKey(faq))
    if (!vector) continue
    scored.push({ faq, score: cosine(queryVector, vector) })
  }
  scored.sort((a, b) => b.score - a.score)
  const [best] = scored

  if (!best || best.score < SEMANTIC_HEDGE_THRESHOLD) return null

  return {
    faq: best.faq,
    score: best.score,
    confidence: best.score >= SEMANTIC_ANSWER_THRESHOLD ? 'high' : 'low',
    candidates: scored
      .slice(0, 3)
      .map((entry) => ({ faqId: entry.faq.id, score: Math.round(entry.score * 1000) / 1000 })),
  }
}
