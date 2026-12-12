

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

const GENERIC_LOCATION_WORDS = new Set([
  'where', 'is', 'the', 'a', 'an', 'main', 'building', 'floor', 'room', 'rooms',
  'location', 'located', 'find', 'tell', 'me', 'know', 'show', 'give', 'please', 'what',
  'saan', 'nasaan', 'ang', 'sa', 'gusali', 'palapag', 'silid', 'lokasyon', 'kinaroroonan',
])
const LOCATION_NOUNS = new Set([
  'building', 'floor', 'room', 'rooms', 'location', 'main',
  'gusali', 'palapag', 'silid', 'lokasyon',
])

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
        // "located" (from saan/nasaan or the word itself) only nudges:
        // every location FAQ contains it, so it must never outvote the
        // topic token that actually identifies the answer.
        const weight = token === 'located' ? 1 : 3
        if (tokenMatches(token, questionTokens)) score += weight
        else if (tokenMatches(token, officeTokens)) score += weight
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

export function formatMatchList(faqs: Array<{ question: string }>): string {
  const lines = faqs.map((faq) => `• ${faq.question}`)
  return `I found a few related topics. Please ask about one of these in full:\n${lines.join('\n')}`
}
