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
import { looksGarbled, matchFaqs, topicTokens } from '../packages/core/src/match.js'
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
  // Optional multilingual embeddings used to rescue questions the local
  // keyword matcher cannot place (Tagalog/Taglish, rewordings). When
  // omitted or failing, the local result stands.
  embed?: EmbedFn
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

  try {
    const faqs = await deps.listFaqs()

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

      return { status: 503, body: { error: 'No published FAQs available' } }
    }

    const offices = await deps.listOffices()

    stage = 'stt'
    const sttStartedAt = Date.now()
    const transcript = await deps.transcribe(audio)
    sttMs = Date.now() - sttStartedAt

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
      return {
        status: 200,
        body: { ...routeResponse(null, ''), text: NO_CATCH_TEXT, latency_ms: latency() },
      }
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

        return {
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
        }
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

              return {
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
              }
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
      if (
        (match.kind === 'none' || match.kind === 'ambiguous') &&
        deps.embed &&
        topicTokens(transcript).length > 0
      ) {
        try {
          const semantic = await semanticBestMatch(transcript, faqs, deps.embed)

          if (semantic) {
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

            return {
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
        garbled || match.kind === 'ambiguous' || topicTokens(transcript).length === 0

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
        return {
          status: 200,
          body: { ...routeResponse(null, ''), text: NO_CATCH_TEXT, latency_ms: latency() },
        }
      }

      return {
        status: 200,
        body: { ...routeResponse(office, transcript), latency_ms: latency() },
      }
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
    const selected = picked.id === null
      ? null
      : faqs.find((faq) => faq.id === picked.id)

    if (!selected) {
      const office = offices.find((row) => row.id === picked.officeId) ?? null

      await deps.record({
        outcome: 'route',
        faqId: null,
        confidence: picked.confidence,
        modelId: 'gpt-oss-20b',
        sttMs,
        modelMs,
        totalMs: elapsed(),
      })

      return {
        status: 200,
        body: { ...routeResponse(office, transcript), latency_ms: latency() },
      }
    }

    const outcome = picked.confidence === 'high' ? 'answer' : 'hedged'

    await deps.record({
      outcome,
      faqId: selected.id,
      confidence: picked.confidence,
      modelId: 'gpt-oss-20b',
      sttMs,
      modelMs,
      totalMs: elapsed(),
    })

    return {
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
    }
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

    return { status: 503, body: { error: 'Ask service unavailable', stage, detail } }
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
