// Deterministic local FAQ matching — no external AI involved.
//
// The kiosk used to send every transcript to a hosted model to pick an FAQ.
// This matcher replaces that step with keyword/synonym scoring over the
// published FAQs (the same rows the staff console manages), so short or
// partial questions like "clinic", "registrar" or "building" still resolve:
// a clear winner answers, a tie (or a bare location word like "building")
// returns a short list of matching topics, and a known office name routes
// to that office. Only when nothing scores does the caller fall back to the
// generic referral. The hosted picker remains available behind
// ASKNEU_AI_PICKER=1 (see server/askService.ts).

export type MatchableFaq = {
  id: number
  question: string
  answer: string
  office?: { name: string } | null
}

export type MatchableOffice = {
  id: number
  name: string
  room: string
  building: string
  hours: string
}

export type MatchResult<TFaq extends MatchableFaq, TOffice extends MatchableOffice> =
  | { kind: 'faq'; faq: TFaq; score: number; confidence: 'high' | 'low' }
  | { kind: 'list'; faqs: TFaq[] }
  | { kind: 'office'; office: TOffice }
  | { kind: 'none' }

const STOPWORDS = new Set(
  'a an the is are was were do does did can could please tell me what where when how why who which in on at of for to from near find show give know i you it this that and or'.split(' '),
)

// Alias groups: every alias (and the canonical word itself) maps to the
// canonical token, so "payment", "tuition" and "cashier" all compare equal,
// as do Taglish staples like "cr" for restroom.
const SYNONYM_GROUPS: Record<string, string[]> = {
  clinic: ['clinic', 'infirmary', 'nurse', 'doctor'],
  cashier: ['cashier', 'payment', 'pay', 'tuition', 'fees', 'fee', 'bayad', 'matriculation'],
  enrollment: ['enroll', 'enrollment', 'enrolment', 'enrol', 'register', 'registration', 'registrar'],
  admission: ['admission', 'admissions', 'apply', 'application', 'applicant'],
  bookstore: ['bookstore', 'book', 'books', 'supplies'],
  restroom: ['restroom', 'toilet', 'bathroom', 'cr'],
  announcement: ['announcement', 'announcements', 'news', 'update', 'updates', 'bulletin'],
  multimedia: ['multimedia'],
  osd: ['osd'],
  building: ['building', 'floor', 'room', 'rooms'],
  dress: ['dress', 'attire', 'wear', 'wearing', 'clothes', 'uniform'],
}

function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y'
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3)
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

const CANONICAL = new Map<string, string>()
for (const [canonical, aliases] of Object.entries(SYNONYM_GROUPS)) {
  CANONICAL.set(stem(canonical), canonical)
  for (const alias of aliases) {
    CANONICAL.set(stem(alias), canonical)
  }
}

function canonical(word: string): string {
  const stemmed = stem(word)
  return CANONICAL.get(stemmed) ?? stemmed
}

function rawTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
}

function contentTokens(text: string): string[] {
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const raw of rawTokens(text)) {
    if (STOPWORDS.has(raw)) continue
    const token = canonical(raw)
    if (!seen.has(token)) {
      seen.add(token)
      tokens.push(token)
    }
  }
  return tokens
}

function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => i)
  for (let j = 1; j <= b.length; j++) {
    let diagonal = rows[0]
    rows[0] = j
    for (let i = 1; i <= a.length; i++) {
      const above = rows[i]
      rows[i] = Math.min(
        rows[i] + 1,
        rows[i - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return rows[a.length]
}

// Exact canonical match, or a one-edit typo for longer words ("clinik").
function tokenMatches(token: string, candidates: ReadonlySet<string>): boolean {
  if (candidates.has(token)) return true
  if (token.length < 5) return false
  for (const candidate of candidates) {
    if (candidate.length >= 5 && editDistance(token, candidate) <= 1) return true
  }
  return false
}

// A transcript made only of generic location words ("building", "main
// building", "where is the building") cannot pick one FAQ — offer the FAQs
// that answer where something is instead.
const GENERIC_LOCATION_WORDS = new Set([
  'where', 'is', 'the', 'a', 'an', 'main', 'building', 'floor', 'room', 'rooms',
  'location', 'located', 'find', 'tell', 'me', 'know', 'show', 'give', 'please', 'what',
])
const LOCATION_NOUNS = new Set(['building', 'floor', 'room', 'rooms', 'location', 'main'])

function isGenericLocationQuestion(text: string): boolean {
  const tokens = rawTokens(text)
  return (
    tokens.length > 0 &&
    tokens.every((token) => GENERIC_LOCATION_WORDS.has(token)) &&
    tokens.some((token) => LOCATION_NOUNS.has(token))
  )
}

const MATCH_THRESHOLD = 3

export function matchFaqs<TFaq extends MatchableFaq, TOffice extends MatchableOffice>(
  transcript: string,
  faqs: TFaq[],
  offices: TOffice[] = [],
): MatchResult<TFaq, TOffice> {
  if (isGenericLocationQuestion(transcript)) {
    const locations = faqs
      .filter((faq) => /where (is|can i)/i.test(faq.question))
      .slice(0, 5)
    if (locations.length > 0) {
      return { kind: 'list', faqs: locations }
    }
  }

  const tokens = contentTokens(transcript)
  if (tokens.length === 0) {
    return { kind: 'none' }
  }

  const scored = faqs
    .map((faq) => {
      const questionTokens = new Set(contentTokens(faq.question))
      const answerTokens = new Set(contentTokens(faq.answer))
      const officeTokens = new Set(faq.office ? contentTokens(faq.office.name) : [])
      let score = 0
      for (const token of tokens) {
        if (tokenMatches(token, questionTokens)) score += 3
        else if (tokenMatches(token, officeTokens)) score += 3
        else if (tokenMatches(token, answerTokens)) score += 1
      }
      return { faq, score }
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.faq.id - b.faq.id)

  const [best, second] = scored
  if (best && best.score >= MATCH_THRESHOLD) {
    const tied = scored.filter((entry) => entry.score === best.score)
    if (tied.length > 1) {
      return { kind: 'list', faqs: tied.slice(0, 4).map((entry) => entry.faq) }
    }
    const confident = best.score >= 6 || !second || best.score - second.score >= 3
    return {
      kind: 'faq',
      faq: best.faq,
      score: best.score,
      confidence: confident ? 'high' : 'low',
    }
  }

  // No FAQ scored enough: route by office name/synonym if one clearly fits
  // ("cashier hours", "multimedia office").
  let bestOffice: TOffice | null = null
  let bestOfficeScore = 0
  for (const office of offices) {
    const officeTokens = new Set(contentTokens(office.name))
    let score = 0
    for (const token of tokens) {
      if (tokenMatches(token, officeTokens)) score += 3
    }
    if (score > bestOfficeScore) {
      bestOfficeScore = score
      bestOffice = office
    }
  }
  if (bestOffice && bestOfficeScore >= MATCH_THRESHOLD) {
    return { kind: 'office', office: bestOffice }
  }

  return { kind: 'none' }
}

// Spoken/printed list shown when several topics match (or the question was
// only a generic location word). Titles are the staff-written questions.
export function formatMatchList(faqs: Array<{ question: string }>): string {
  const lines = faqs.map((faq) => `• ${faq.question}`)
  return `I found a few related topics. Please ask about one of these in full:\n${lines.join('\n')}`
}
