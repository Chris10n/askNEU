import {
  audioMatchesAnswer,
  checkUpload,
  NO_CATCH_TEXT,
  referralText,
} from '../packages/core/src/answer.js'
import {
  buildUserMessage,
  parsePickResult,
  SYSTEM_PROMPT,
} from '../packages/core/src/pick.js'
import {
  detectLanguage,
  hasTopicSignal,
  looksGarbled,
  matchFaqs,
  normalizeQuestion,
  topicTokens,
} from '../packages/core/src/match.js'
import { semanticBestMatch, type EmbedFn } from './ai/semantic.js'

export type AskOutcome = 'answer' | 'hedged' | 'route' | 'busy'
export type AskStatus = 200 | 400 | 413 | 503

export type AskFaq = {
  id: number
  question: string
  answer: string
  updatedAt: Date
  audioUrl: string | null
  audioHash: string | null
  office: {
    name: string
    room: string
    hours: string
  } | null
}

export type AskOffice = {
  id: number
  name: string
  room: string
  building: string
  hours: string
}

export type AskEvent = {
  outcome: AskOutcome
  faqId: number | null
  confidence: string | null
  modelId: string | null
  sttMs: number | null
  modelMs: number | null
  totalMs: number
}

export type AskDeps = {
  listFaqs: () => Promise<AskFaq[]>
  listOffices: () => Promise<AskOffice[]>
  transcribe: (audio: ArrayBuffer) => Promise<string>
  // Optional hosted-model picker. When omitted (the production default),
  // matching is purely local keyword/synonym scoring — see pick stage below.
  pick?: (system: string, user: string) => Promise<unknown>
  pickModelId?: string
  // Optional multilingual embeddings used to rescue questions the local
  // keyword matcher cannot place (Tagalog/Taglish, rewordings). When
  // omitted or failing, the local result stands.
  embed?: EmbedFn
  // Optional grounded generation over retrieved passages (RAG), used
  // only for hedged semantic retrievals. Null means the passages do
  // not answer the question, so the turn falls through to clarify.
  generateAnswer?: (transcript: string, candidates: AskFaq[]) => Promise<string | null>
  generateModelId?: string
  record: (event: AskEvent) => Promise<void>
}

export type AskInput = {
  audio: ArrayBuffer
  durationMs: number
  startedAt: number
}

export type AskResult = {
  status: AskStatus
  body: Record<string, unknown>
}

function routeResponse(office: AskOffice | null, question: string) {
  return {
    outcome: 'route' as const,
    // Echoed so the TV can print what the student asked, not just the referral.
    question: question || null,
    text: referralText(office),
    office: office
      ? { name: office.name, room: office.room, hours: office.hours }
      : null,
    audio_urls: [] as string[],
  }
}

// One kiosk question, from upload to JSON body. Every outside call is injected
// so the wiring (offices in the prompt, audio hash guard, event) can be tested
// without a database or Cloudflare.
export async function processAsk(
  { audio, durationMs, startedAt }: AskInput,
  deps: AskDeps,
): Promise<AskResult> {
  const problem = checkUpload(audio.byteLength, durationMs)

  if (problem) {
    return { status: problem.status, body: { error: problem.error } }
  }

  let sttMs: number | null = null
  let modelMs: number | null = null
  let stage = 'db'

  const elapsed = () => Date.now() - startedAt
  const latency = () => ({ stt: sttMs, model: modelMs, total: elapsed() })

  // Per-question debug trail, logged structured at every exit and echoed
  // into 200 bodies for client-side debugging. The original transcript
  // is always preserved; language/normalized never alter the answer,
  // which always comes from a published FAQ row.
  const debug: {
    transcript: string | null
    language: string | null
    normalizedQuestion: string | null
    candidates: Array<{ faqId: number; score: number }> | null
    selectedFaqId: number | null
    confidence: string | null
    reason: string | null
  } = {
    transcript: null,
    language: null,
    normalizedQuestion: null,
    candidates: null,
    selectedFaqId: null,
    confidence: null,
    reason: null,
  }

  const done = (result: AskResult): AskResult => {
    if (result.status === 200) {
      result.body.transcript = debug.transcript
      result.body.language = debug.language
      result.body.normalized_question = debug.normalizedQuestion
      if (debug.reason) result.body.reason = debug.reason
    }
    console.log(
      JSON.stringify({
        event: 'ask',
        transcript: debug.transcript,
        language: debug.language,
        normalizedQuestion: debug.normalizedQuestion,
        candidates: debug.candidates,
        selectedFaqId: debug.selectedFaqId,
        confidence: debug.confidence,
        outcome: typeof result.body.outcome === 'string' ? result.body.outcome : null,
        status: result.status,
        finalAnswer: typeof result.body.text === 'string' ? result.body.text : null,
        reason: debug.reason,
        stage: result.status === 503 ? stage : undefined,
      }),
    )
    return result
  }

  try {
    // Both directory reads are independent. Fetch them together so the
    // question can reach transcription/matching after one round trip instead
    // of waiting for two sequential database queries.
    const [faqs, offices] = await Promise.all([deps.listFaqs(), deps.listOffices()])

    if (faqs.length === 0) {
      await deps.record({
        outcome: 'busy',
        faqId: null,
        confidence: null,
        modelId: null,
        sttMs,
        modelMs,
        totalMs: elapsed(),
      })

      debug.reason = 'no_published_faqs'

      return done({ status: 503, body: { error: 'No published FAQs available' } })
    }

    stage = 'stt'
    const sttStartedAt = Date.now()
    const transcript = await deps.transcribe(audio)
    sttMs = Date.now() - sttStartedAt
    debug.transcript = transcript
    debug.language = detectLanguage(transcript)
    debug.normalizedQuestion = normalizeQuestion(transcript)

    if (!transcript) {
      await deps.record({
        outcome: 'route',
        faqId: null,
        confidence: null,
        modelId: null,
        sttMs,
        modelMs,
        totalMs: elapsed(),
      })

      // No usable transcript: do not query the picker at all. The distinct
      // text lets the TV show "Didn't catch that" instead of "No match".
      debug.reason = 'empty_transcript'

      return done({
        status: 200,
        body: { ...routeResponse(null, ''), text: NO_CATCH_TEXT, latency_ms: latency() },
      })
    }

    stage = 'pick'
    const modelStartedAt = Date.now()

    // Default path (no hosted picker wired): local keyword/synonym matching
    // against the published FAQs. Short words like "clinic" resolve to an
    // answer; ambiguous or garbled speech asks the user to rephrase
    // instead of showing guesses, and nothing leaves the server here.
    if (!deps.pick) {
      const garbled = looksGarbled(transcript)
      const match = garbled ? { kind: 'none' as const } : matchFaqs(transcript, faqs, offices)
      modelMs = Date.now() - modelStartedAt

      if (match.kind === 'faq') {
        const outcome = match.confidence === 'high' ? 'answer' : 'hedged'

        await deps.record({
          outcome,
          faqId: match.faq.id,
          confidence: match.confidence,
          modelId: null,
          sttMs,
          modelMs,
          totalMs: elapsed(),
        })

        debug.selectedFaqId = match.faq.id
        debug.confidence = match.confidence
        debug.candidates = [{ faqId: match.faq.id, score: match.score }]

        return done({
          status: 200,
          body: {
            outcome,
            text: match.faq.answer,
            question: match.faq.question,
            office: match.faq.office,
            audio_urls: audioMatchesAnswer(match.faq.audioHash, match.faq.answer)
              ? [match.faq.audioUrl]
              : [],
            faq_id: match.faq.id,
            updated_at: match.faq.updatedAt.toISOString().slice(0, 10),
            latency_ms: latency(),
          },
        })
      }

      if (match.kind === 'ambiguous') {
        if (deps.embed) {
          try {
            const semantic = await semanticBestMatch(transcript, match.faqs, deps.embed)

            if (semantic && semantic.confidence === 'high') {
              const outcome = 'answer'
              modelMs = Date.now() - modelStartedAt

              await deps.record({
                outcome,
                faqId: semantic.faq.id,
                confidence: semantic.confidence,
                modelId: 'bge-m3',
                sttMs,
                modelMs,
                totalMs: elapsed(),
              })

              debug.selectedFaqId = semantic.faq.id
              debug.confidence = semantic.confidence
              debug.candidates = semantic.candidates

              return done({
                status: 200,
                body: {
                  outcome,
                  text: semantic.faq.answer,
                  question: semantic.faq.question,
                  office: semantic.faq.office,
                  audio_urls: audioMatchesAnswer(semantic.faq.audioHash, semantic.faq.answer)
                    ? [semantic.faq.audioUrl]
                    : [],
                  faq_id: semantic.faq.id,
                  updated_at: semantic.faq.updatedAt.toISOString().slice(0, 10),
                  latency_ms: latency(),
                },
              })
            }
          } catch (error) {
            console.warn(
              'Semantic tie-break unavailable, keeping the tie unresolved:',
              error instanceof Error ? error.message : String(error),
            )
          }
        }
      }

      // No topic token, no rescue: intent-less questions ("building")
      // must never be force-matched to whatever FAQ is nearest.
      const topicTokenList = topicTokens(transcript)
      // Fast NEU-scope guardrail: a coherent English question whose
      // topic words match nothing published is refused outright -
      // no embedding or generation call is spent on it.
      const clearlyUnrelated =
        detectLanguage(transcript) === 'en' &&
        topicTokenList.length >= 2 &&
        !hasTopicSignal(transcript, faqs, offices)

      if (
        (match.kind === 'none' || match.kind === 'ambiguous') &&
        deps.embed &&
        topicTokenList.length > 0 &&
        !clearlyUnrelated
      ) {
        try {
          const semantic = await semanticBestMatch(transcript, faqs, deps.embed)

          if (semantic) {
            // RAG: a hedged (fuzzy) retrieval may be re-expressed from
            // the top passages by the grounded generator; a refusal
            // means the passages do not answer, so fall through to the
            // clarify/no-match handling below instead of guessing.
            let generated: string | null = null
            let generationRefused = false

            if (deps.generateAnswer && semantic.confidence === 'low') {
              const byId = new Map(faqs.map((candidate) => [candidate.id, candidate]))
              const topPassages = semantic.candidates
                .map((candidate) => byId.get(candidate.faqId))
                .filter((candidate): candidate is AskFaq => candidate !== undefined)
              generated = await deps.generateAnswer(transcript, topPassages)
              generationRefused = generated === null
            }

            if (generated) {
              modelMs = Date.now() - modelStartedAt

              await deps.record({
                outcome: 'hedged',
                faqId: semantic.faq.id,
                confidence: semantic.confidence,
                modelId: deps.generateModelId ?? 'openai:rag',
                sttMs,
                modelMs,
                totalMs: elapsed(),
              })

              debug.selectedFaqId = semantic.faq.id
              debug.confidence = semantic.confidence
              debug.candidates = semantic.candidates

              return done({
                status: 200,
                body: {
                  outcome: 'hedged',
                  text: generated,
                  question: semantic.faq.question,
                  office: semantic.faq.office,
                  audio_urls: [],
                  faq_id: semantic.faq.id,
                  updated_at: semantic.faq.updatedAt.toISOString().slice(0, 10),
                  latency_ms: latency(),
                },
              })
            }

            if (generationRefused) {
              debug.reason = 'grounded_generation_refused'
            } else {
              const outcome = semantic.confidence === 'high' ? 'answer' : 'hedged'
              modelMs = Date.now() - modelStartedAt

              await deps.record({
                outcome,
                faqId: semantic.faq.id,
                confidence: semantic.confidence,
                modelId: 'bge-m3',
                sttMs,
                modelMs,
                totalMs: elapsed(),
              })

              debug.selectedFaqId = semantic.faq.id
              debug.confidence = semantic.confidence
              debug.candidates = semantic.candidates

              return done({
                status: 200,
                body: {
                  outcome,
                  text: semantic.faq.answer,
                  question: semantic.faq.question,
                  office: semantic.faq.office,
                  audio_urls: audioMatchesAnswer(semantic.faq.audioHash, semantic.faq.answer)
                    ? [semantic.faq.audioUrl]
                    : [],
                  faq_id: semantic.faq.id,
                  updated_at: semantic.faq.updatedAt.toISOString().slice(0, 10),
                  latency_ms: latency(),
                },
              })
            }
          }
        } catch (error) {
          console.warn(
            'Semantic matching unavailable, keeping the local result:',
            error instanceof Error ? error.message : String(error),
          )
        }
      }

      const office = match.kind === 'office' ? match.office : null

      // Unclear speech (garbled loop, tied intents, or no topic at all)
      // asks the user to speak again - never a guess, never a list of
      // suggestions. A clear question with no matching FAQ keeps the
      // honest no-answer referral below.
      const unclear =
        garbled || match.kind === 'ambiguous' || topicTokenList.length === 0

      debug.reason = unclear
        ? 'unclear_speech'
        : office
          ? null
          : clearlyUnrelated
            ? 'out_of_scope'
            : 'no_matching_faq'

      await deps.record({
        outcome: 'route',
        faqId: null,
        confidence: null,
        modelId: null,
        sttMs,
        modelMs,
        totalMs: elapsed(),
      })

      if (unclear) {
        return done({
          status: 200,
          body: { ...routeResponse(null, ''), text: NO_CATCH_TEXT, latency_ms: latency() },
        })
      }

      return done({
        status: 200,
        body: { ...routeResponse(office, transcript), latency_ms: latency() },
      })
    }

    const modelOutput = await deps.pick(
      SYSTEM_PROMPT,
      buildUserMessage(
        transcript,
        faqs.map(({ id, question }) => ({ id, question })),
        offices.map(({ id, name }) => ({ id, name })),
      ),
    )
    modelMs = Date.now() - modelStartedAt

    const picked = parsePickResult(
      modelOutput,
      new Set(faqs.map((faq) => faq.id)),
      new Set(offices.map((office) => office.id)),
    )
    if (picked.language) debug.language = picked.language
    if (picked.normalizedQuestion) debug.normalizedQuestion = picked.normalizedQuestion
    debug.confidence = picked.confidence
    debug.candidates =
      picked.id !== null
        ? [{ faqId: picked.id, score: picked.confidence === 'high' ? 1 : 0.5 }]
        : []
    const selected = picked.id === null
      ? null
      : faqs.find((faq) => faq.id === picked.id)

    if (!selected) {
      const office = offices.find((row) => row.id === picked.officeId) ?? null

      debug.reason = office ? null : 'picker_declined'

      await deps.record({
        outcome: 'route',
        faqId: null,
        confidence: picked.confidence,
        modelId: deps.pickModelId ?? 'gpt-oss-20b',
        sttMs,
        modelMs,
        totalMs: elapsed(),
      })

      return done({
        status: 200,
        body: { ...routeResponse(office, transcript), latency_ms: latency() },
      })
    }

    const outcome = picked.confidence === 'high' ? 'answer' : 'hedged'

    await deps.record({
      outcome,
      faqId: selected.id,
      confidence: picked.confidence,
      modelId: deps.pickModelId ?? 'gpt-oss-20b',
      sttMs,
      modelMs,
      totalMs: elapsed(),
    })

    debug.selectedFaqId = selected.id

    return done({
      status: 200,
      body: {
        outcome,
        text: selected.answer,
        question: selected.question,
        office: selected.office,
        audio_urls: audioMatchesAnswer(selected.audioHash, selected.answer)
          ? [selected.audioUrl]
          : [],
        faq_id: selected.id,
        updated_at: selected.updatedAt.toISOString().slice(0, 10),
        latency_ms: latency(),
      },
    })
  } catch (error) {
    console.error(
      `Ask pipeline failed at ${stage} after ${elapsed()} ms:`,
      error instanceof Error ? error.message : error,
    )

    await deps.record({
      outcome: 'busy',
      faqId: null,
      confidence: null,
      modelId: null,
      sttMs,
      modelMs,
      totalMs: elapsed(),
    })

    const detail = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200)

    debug.reason = `pipeline_failed:${stage}`

    return done({ status: 503, body: { error: 'Ask service unavailable', stage, detail } })
  }
}

// Text-in twin of processAsk for local/simulated kiosks and tests: the
// caller already has transcribed text, so the injected transcribe step just
// returns it. The placeholder buffer is 1 s of silence, which satisfies the
// upload limits without pretending to be a recording.
export async function processAskText(
  input: { text: string; startedAt: number },
  deps: AskDeps,
): Promise<AskResult> {
  return processAsk(
    { audio: new ArrayBuffer(32_000), durationMs: 1000, startedAt: input.startedAt },
    { ...deps, transcribe: async () => input.text },
  )
}
