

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
  | { kind: 'ambiguous'; faqs: TFaq[] }
  | { kind: 'office'; office: TOffice }
  | { kind: 'none' }

const STOPWORDS = new Set(
  (
    'a an the is are was were do does did can could please tell me what where when how why who which in on at of for to from near find show give know i you it this that and or ' +
    // Tagalog/Taglish function and question words: the topic words carry
    // the intent, so these are dropped before scoring.
    'ang ng sa ay si ni kay ko kong mo ka po ba daw raw naman lang pala kasi yung yong iyong ito iyan iyon dito diyan doon mga para ano anong kailan bakit sino paano magkano ilan ako paki'
  ).split(' '),
)

const SYNONYM_GROUPS: Record<string, string[]> = {
  clinic: ['clinic', 'infirmary', 'nurse', 'doctor', 'klinika'],
  cashier: ['cashier', 'payment', 'pay', 'tuition', 'fees', 'fee', 'bayad', 'bayaran', 'magbayad', 'matriculation', 'matrikula'],
  enrollment: ['enroll', 'enrollment', 'enrolment', 'enrol', 'register', 'registration', 'registrar', 'magpatala', 'pagpapatala'],
  admission: ['admission', 'admissions', 'apply', 'application', 'applicant', 'freshman', 'transferee'],
  bookstore: ['bookstore', 'book', 'books', 'supplies', 'libro'],
  library: ['library', 'aklatan'],
  restroom: ['restroom', 'toilet', 'bathroom', 'cr', 'banyo', 'palikuran'],
  announcement: ['announcement', 'announcements', 'news', 'update', 'updates', 'bulletin', 'anunsyo', 'balita'],
  multimedia: ['multimedia'],
  osd: ['osd'],
  building: ['building', 'floor', 'room', 'rooms', 'gusali', 'palapag', 'silid'],
  dress: ['dress', 'attire', 'wear', 'wearing', 'clothes', 'uniform', 'suot', 'damit', 'pananamit'],
  located: ['located', 'location', 'saan', 'nasaan', 'lokasyon', 'kinaroroonan'],
  office: ['office', 'opisina', 'tanggapan'],
  guidance: ['guidance', 'counseling', 'counselling', 'tagapayo'],
  hours: ['hours', 'hour', 'open', 'oras', 'iskedyul'],
  contact: ['contact', 'phone', 'number', 'numero', 'tawag', 'tumawag', 'kontakin'],
  email: ['email', 'institutional'],
  id: ['id', 'picture', 'signature', 'larawan', 'litrato', 'lagda', 'pirma'],
  // Common speech-to-text error: "CAS" is often transcribed as "gas".
  cas: ['cas', 'gas'],
}

function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y'
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3)
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

// Pronunciation folding for Filipino-accented speech and STT errors:
// ph/f, k/c and c-before-front-vowel/s spellings heard alike, and doubled
// letters collapse. Applied to query and FAQ tokens alike, so equivalent
// pronunciations land on the same token.
function fold(word: string): string {
  const folded = word
    .replace(/ph/g, 'f')
    .replace(/k/g, 'c')
    .replace(/c(?=[eiy])/g, 's')
  // Collapse doubled letters only on longer words: short acronyms must
  // survive intact (CCR must never fold onto CR).
  return folded.length >= 5 ? folded.replace(/(.)\1+/g, '$1') : folded
}

const CANONICAL = new Map<string, string>()
for (const [canonicalName, aliases] of Object.entries(SYNONYM_GROUPS)) {
  CANONICAL.set(fold(stem(canonicalName)), canonicalName)
  for (const alias of aliases) {
    CANONICAL.set(fold(stem(alias)), canonicalName)
  }
}

function canonical(word: string): string {
  const folded = fold(stem(word))
  return CANONICAL.get(folded) ?? folded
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

function tokenMatches(token: string, candidates: ReadonlySet<string>): boolean {
  if (candidates.has(token)) return true
  if (token.length < 4) return false
  for (const candidate of candidates) {
    if (
      candidate.length >= 4 &&
      candidate[0] === token[0] &&
      editDistance(token, candidate) <= 1
    ) {
      return true
    }
  }
  return false
}

// Concepts that carry no topic intent on their own. A FAQ may only be
// answered or suggested when the question shares a real topic token
// with it; generic words like building/located/office must never drag
// in unrelated FAQs (strict relevance: better no suggestion than a
// wrong one).
const GENERIC_CONCEPTS = new Set(['located', 'building', 'office', 'main', 'hours'])

export function topicTokens(transcript: string): string[] {
  return contentTokens(transcript).filter((token) => !GENERIC_CONCEPTS.has(token))
}

// True when at least one topic token in the transcript matches a
// published FAQ question or office name (exact, canonical, or fuzzy).
// Used as a fast scope check: a coherent question with no topic signal
// at all is out of scope for this kiosk.
export function hasTopicSignal(
  transcript: string,
  faqs: MatchableFaq[],
  offices: MatchableOffice[] = [],
): boolean {
  const signals = new Set<string>()
  for (const faq of faqs) {
    for (const token of contentTokens(faq.question)) signals.add(token)
    if (faq.office) {
      for (const token of contentTokens(faq.office.name)) signals.add(token)
    }
  }
  for (const office of offices) {
    for (const token of contentTokens(office.name)) signals.add(token)
  }
  return topicTokens(transcript).some((token) => tokenMatches(token, signals))
}

// Canonical normalized form of a question (stemmed, folded, synonym- and
// Tagalog-lexicon-mapped tokens) used for debugging logs. The original
// transcript is always preserved alongside it.
export function normalizeQuestion(transcript: string): string {
  return contentTokens(transcript).join(' ')
}

const FILIPINO_MARKERS = new Set(
  'ang ng sa po saan nasaan ano anong kailan paano bakit sino magkano ilan ako ko kong mo ka yung yong ito iyon mga para ba daw raw ay si ni kay dito doon'.split(' '),
)
const ENGLISH_MARKERS = new Set(
  'the is are was were do does did can could please tell me what where when how why who which in on at of for to from i you it this that and or'.split(' '),
)

// Best-effort spoken-language tag for logs: Filipino, English, code-switched
// Taglish, or unknown. Detection only - answers are always in English.
export function detectLanguage(transcript: string): 'en' | 'fil' | 'taglish' | 'unknown' {
  let filipino = 0
  let english = 0
  for (const token of rawTokens(transcript)) {
    if (FILIPINO_MARKERS.has(token)) filipino += 1
    else if (ENGLISH_MARKERS.has(token)) english += 1
  }
  if (filipino > 0 && english > 0) return 'taglish'
  if (filipino > 0) return 'fil'
  if (english > 0) return 'en'
  return 'unknown'
}

// STT hallucination loops (a syllable repeated dozens of times when the
// audio is unclear) must read as unclear speech, not as a question to
// guess at.
export function looksGarbled(transcript: string): boolean {
  const tokens = rawTokens(transcript)
  if (tokens.length < 8) return false
  const counts = new Map<string, number>()
  for (const token of tokens) {
    const count = (counts.get(token) ?? 0) + 1
    if (count >= 6) return true
    counts.set(token, count)
  }
  return counts.size / tokens.length < 0.3
}

const MATCH_THRESHOLD = 3

export function matchFaqs<TFaq extends MatchableFaq, TOffice extends MatchableOffice>(
  transcript: string,
  faqs: TFaq[],
  offices: TOffice[] = [],
): MatchResult<TFaq, TOffice> {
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
      let topicHits = 0
      let answerHits = 0
      for (const token of tokens) {
        const generic = GENERIC_CONCEPTS.has(token)
        if (tokenMatches(token, questionTokens) || tokenMatches(token, officeTokens)) {
          // "located" (from saan/nasaan or the word itself) only nudges:
          // every location FAQ contains it, so it must never outvote the
          // topic token that actually identifies the answer.
          score += token === 'located' ? 1 : 3
          if (!generic) topicHits += 1
        } else if (tokenMatches(token, answerTokens)) {
          score += 1
          if (!generic) answerHits += 1
        }
      }
      // Strict relevance: a real topic hit on the question/office, or at
      // least two distinct topic words landing in the answer. Generic
      // words alone (building/main/located/office/hours) never qualify.
      const eligible = topicHits >= 1 || answerHits >= 2
      return { faq, score, eligible }
    })
    .filter((entry) => entry.score >= MATCH_THRESHOLD && entry.eligible)
    .sort((a, b) => b.score - a.score || a.faq.id - b.faq.id)

  const [best, second] = scored
  if (best) {
    const tied = scored.filter((entry) => entry.score === best.score)
    if (tied.length > 1) {
      return { kind: 'ambiguous', faqs: tied.slice(0, 4).map((entry) => entry.faq) }
    }
    const confident = best.score >= 6 || !second || best.score - second.score >= 3
    return {
      kind: 'faq',
      faq: best.faq,
      score: best.score,
      confidence: confident ? 'high' : 'low',
    }
  }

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


