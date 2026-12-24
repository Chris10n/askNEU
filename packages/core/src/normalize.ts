// Campus text normalization / acronym detection for transcripts.
//
// Detects college, office, facility and abbreviation tokens in a spoken
// or typed question and expands them to their full names, e.g.
// "Saan ang CICS?" -> "Saan ang College of Informatics and Computing
// Studies?". The directory covers every acronym on the Main Building
// floor maps and in the FAQ set, plus the full official NEU directory
// (neu.edu.ph contact/academics pages), so words the kiosk can be asked
// about normalize the same way the matcher and the TV map spell them.
//
// Rules baked in:
// - Case is preserved in detections; lookup is case-aware. All-caps and
//   titlecase tokens resolve through the directory, and common
//   lowercase voice-transcript forms ("cics", "cr", "gym") resolve too —
//   except tokens whose lowercase form is an ordinary word/particle
//   ("our", "po", "con", "col"), which only resolve when shouted in caps.
// - Whole-token matching only: "CCR" is the College of Criminology,
//   never "CR" (Comfort Room) plus a stray C. Standalone "CR" in a
//   campus/facility question is the Comfort Room.
// - Unknown acronyms are never force-expanded: they are flagged
//   `unknown_or_typo` with likely corrections as alternatives, and the
//   normalized text keeps the original token untouched.

export type CampusCategory =
  | 'college_department'
  | 'campus_facility_or_office'
  | 'abbreviation'
  | 'unknown_or_typo'

export type CampusConfidence = 'high' | 'medium' | 'low'

export type CampusDetection = {
  token: string
  category: CampusCategory
  expansion: string
  confidence: CampusConfidence
  alternatives: string[]
}

export type CampusNormalization = {
  normalized_text: string
  detections: CampusDetection[]
}

type DirectoryEntry = {
  expansion: string
  category: Exclude<CampusCategory, 'unknown_or_typo'>
  confidence: CampusConfidence
  alternatives?: string[]
}

const college = (expansion: string): DirectoryEntry => ({
  expansion,
  category: 'college_department',
  confidence: 'high',
})
const office = (expansion: string, confidence: CampusConfidence = 'high'): DirectoryEntry => ({
  expansion,
  category: 'campus_facility_or_office',
  confidence,
})
const abbrev = (expansion: string): DirectoryEntry => ({
  expansion,
  category: 'abbreviation',
  confidence: 'high',
})

/**
 * The campus directory. Keys are the canonical uppercase forms (with a
 * trailing period for abbreviations). Sources: the AskNEU Main Building
 * floor maps + FAQ set (seed-faqs.ts, src/floorMap.ts) and the official
 * NEU directory at neu.edu.ph (College Dean's Offices table and the
 * Office/Building Names and Acronyms table).
 */
export const CAMPUS_DIRECTORY: Record<string, DirectoryEntry> = {
  // --- Colleges / academic units (official NEU directory) ---
  CAS: college('College of Arts and Sciences'),
  CBA: college('College of Business Administration'),
  COA: college('College of Accountancy'),
  COL: college('College of Law'),
  CON: college('College of Nursing'),
  CMD: college('College of Medicine'),
  CMT: college('College of Medical Technology'),
  CMW: college('College of Midwifery'),
  CPT: college('College of Physical Therapy'),
  CRT: college('College of Respiratory Therapy'),
  COAG: college('College of Agriculture'),
  CCR: college('College of Criminology'),
  CEA: college('College of Engineering and Architecture'),
  CED: college('College of Education'),
  CICS: college('College of Informatics and Computing Studies'),
  COC: college('College of Communication'),
  COM: college('College of Music'),
  SGS: college('School of Graduate Studies'),
  SOIR: {
    expansion: 'School of International Relations',
    category: 'college_department',
    confidence: 'high',
    alternatives: ['School for International Relations'],
  },

  // --- Offices & buildings (official NEU acronym table) ---
  MB: office('Main Building'),
  PSB: office('Professional Schools Building'),
  SOM: office('School of Management'),
  MLB: office('Main Library Building'),
  UH: office('University Hall'),
  UHALL: office('University Hall'),
  OP: office('Office of the President'),
  OVPA: office('Office of the Vice-President for Administration'),
  OVPAA: office('Office of the Vice-President for Academic Affairs'),
  OVPR: office('Office of the Vice-President for Research'),
  OUM: office('Office of the University Minister'),
  HRD: office('Human Resource Department'),
  OUR: office('Office of the University Registrar'),
  'OUR-RMO': office('Office of the University Registrar - Records Management Office'),
  ASFAO: office('Admission, Scholarships, Finance Assistance Office'),
  DPO: office('Data Privacy Office'),
  PO: office('Property Office'),
  PPO: office('Press Publications Office'),

  // --- AskNEU Main Building maps & FAQ offices ---
  CR: office('Comfort Room'),
  GCC: office('Guidance and Counseling Center'),
  OSAS: office('Office of Student Affairs and Services'),
  CSC: office('Central Student Council'),
  // Verified against the 4F plan label "Office of the Student
  // Discipline Office" over the M230 block (displayed as M430).
  OSD: office('Office of Student Discipline'),
  DISD: office('Digital Infrastructure & Service Department'),
  NSTP: office('National Service Training Program'),
  HR: {
    expansion: 'Human Resources Department',
    category: 'campus_facility_or_office',
    confidence: 'high',
    alternatives: ['Human Resources'],
  },
  MPH: office('Multi-Purpose Hall', 'medium'),
  GYM: office('Gymnasium'),

  // --- Common abbreviations (period is part of the key) ---
  'DEPT.': abbrev('Department'),
  'PROF.': abbrev('Professor'),
  'BLDG.': abbrev('Building'),
  'RM.': abbrev('Room'),
  'FLR.': abbrev('Floor'),
  'UNIV.': abbrev('University'),
  'AVE.': abbrev('Avenue'),
  'BLVD.': abbrev('Boulevard'),
  'DR.': {
    expansion: 'Doctor',
    category: 'abbreviation',
    confidence: 'medium',
    alternatives: ['Drive'],
  },
}

// Lowercase/titlecase forms of these keys are ordinary words or
// particles ("our" the pronoun, Tagalog "po", the English word "con",
// a name abbreviation "col"), so they only resolve in ALL-CAPS (or with
// a period, for abbreviations — none of these take one).
const CASE_SENSITIVE_ONLY = new Set(['OUR', 'CON', 'COL', 'PO'])

function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => i)
  for (let j = 1; j <= b.length; j++) {
    let diagonal = rows[0]
    rows[0] = j
    for (let i = 1; i <= a.length; i++) {
      const above = rows[i]
      rows[i] = Math.min(
        rows[i - 1] + 1,
        rows[i] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return rows[a.length]
}

function sortedLetters(s: string): string {
  return [...s].sort().join('')
}

/** Likely corrections for an unknown all-caps token (directory keys). */
function suggestCorrections(core: string): string[] {
  const key = core.toUpperCase()
  const scored: { key: string; rank: number }[] = []
  for (const dirKey of Object.keys(CAMPUS_DIRECTORY)) {
    const bare = dirKey.replace(/\.$/, '')
    const anagram = bare.length === key.length && sortedLetters(bare) === sortedLetters(key)
    const distance = editDistance(key, bare)
    const allowed = bare.length <= 4 ? distance <= 1 : distance <= 2
    if (!anagram && !allowed) continue
    scored.push({ key: dirKey, rank: anagram ? 0 : distance })
  }
  return scored
    .sort((x, y) => x.rank - y.rank || x.key.localeCompare(y.key))
    .slice(0, 3)
    .map((s) => s.key)
}

type Lookup = { key: string; entry: DirectoryEntry }

function lookup(core: string, hasPeriod: boolean): Lookup | null {
  const upper = core.toUpperCase()
  // Abbreviations carry their period in the key ("Dept." -> "DEPT.").
  if (hasPeriod) {
    const entry = CAMPUS_DIRECTORY[`${upper}.`]
    if (entry) return { key: `${upper}.`, entry }
  }
  const entry = CAMPUS_DIRECTORY[upper]
  if (!entry) return null
  const allCaps = core.length >= 2 && core === upper
  const titlecase = /^[A-Z][a-z]+$/.test(core)
  if (!allCaps && !titlecase && CASE_SENSITIVE_ONLY.has(upper)) return null
  if (titlecase && CASE_SENSITIVE_ONLY.has(upper)) return null
  if (core === core.toLowerCase() && CASE_SENSITIVE_ONLY.has(upper)) return null
  return { key: upper, entry }
}

const TOKEN_RE = /[A-Za-z][A-Za-z]*(?:-[A-Za-z]+)*\.?/g
const VOWEL_RE = /[aeiou]/i
// Ordinary vowel-less English words that are not shorthand.
const COMMON_VOWELLESS = new Set(['try', 'fly', 'shy', 'cry', 'dry', 'why', 'rhythm'])

/**
 * Normalize a transcript/question: expand every known campus token to
 * its full name in `normalized_text` and report each detection. Unknown
 * all-caps tokens, unknown dotted abbreviations and vowel-less
 * shorthand are flagged `unknown_or_typo` and left untouched.
 */
export function normalizeCampusText(input: string): CampusNormalization {
  const detections: CampusDetection[] = []
  let normalized = ''
  let cursor = 0

  for (const match of input.matchAll(TOKEN_RE)) {
    const raw = match[0]
    const start = match.index
    const hasPeriod = raw.endsWith('.')
    const core = hasPeriod ? raw.slice(0, -1) : raw
    const hit = lookup(core, hasPeriod)

    if (hit) {
      const spanEnd = hit.key.endsWith('.') ? start + raw.length : start + core.length
      const token = hit.key.endsWith('.') ? raw : core
      detections.push({
        token,
        category: hit.entry.category,
        expansion: hit.entry.expansion,
        confidence: hit.entry.confidence,
        alternatives: hit.entry.alternatives ?? [],
      })
      normalized += input.slice(cursor, start) + hit.entry.expansion
      cursor = spanEnd
      continue
    }

    const isAllCaps = core.length >= 2 && core === core.toUpperCase() && /[A-Z]/.test(core)
    // Unknown dotted tokens are deliberately NOT flagged: a trailing
    // period is usually just sentence punctuation ("...in the Main
    // Building."), and only dictionary abbreviations expand.
    const looksLikeShorthand =
      core.length >= 3 &&
      !VOWEL_RE.test(core) &&
      !COMMON_VOWELLESS.has(core.toLowerCase())
    if (isAllCaps || looksLikeShorthand) {
      detections.push({
        token: core,
        category: 'unknown_or_typo',
        expansion: '',
        confidence: 'low',
        alternatives: isAllCaps || hasPeriod ? suggestCorrections(core) : [],
      })
    }
  }

  normalized += input.slice(cursor)
  return { normalized_text: normalized, detections }
}
