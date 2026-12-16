import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { CAMPUS_DIRECTORY, normalizeCampusText } from './normalize.js'

test('expands a college acronym in a Tagalog question', () => {
  const result = normalizeCampusText('Saan ang CICS?')
  assert.equal(result.normalized_text, 'Saan ang College of Informatics and Computing Studies?')
  assert.deepEqual(result.detections, [
    {
      token: 'CICS',
      category: 'college_department',
      expansion: 'College of Informatics and Computing Studies',
      confidence: 'high',
      alternatives: [],
    },
  ])
})

test('standalone CR is the Comfort Room', () => {
  const result = normalizeCampusText('Where is the CR?')
  assert.equal(result.normalized_text, 'Where is the Comfort Room?')
  assert.equal(result.detections[0]?.expansion, 'Comfort Room')
  assert.equal(result.detections[0]?.category, 'campus_facility_or_office')
})

test('CCR is the college, never CR plus a stray letter', () => {
  const result = normalizeCampusText('CCR Dean\'s Office')
  assert.equal(result.detections[0]?.token, 'CCR')
  assert.equal(result.detections[0]?.expansion, 'College of Criminology')
  assert.equal(result.normalized_text, "College of Criminology Dean's Office")
})

test('lowercase voice forms resolve, case-sensitive words do not', () => {
  assert.equal(normalizeCampusText('sa cics office').detections[0]?.token, 'cics')
  assert.equal(normalizeCampusText('cr malapit dito').detections[0]?.expansion, 'Comfort Room')
  // "our" the pronoun and Tagalog "po" must never become office acronyms.
  assert.deepEqual(normalizeCampusText('our registrar po').detections, [])
  assert.equal(
    normalizeCampusText('OUR office').detections[0]?.expansion,
    'Office of the University Registrar',
  )
})

test('expands dotted abbreviations and building shorthands', () => {
  const result = normalizeCampusText('Rm. 120 sa MB, Dept. Office ni Prof. Santos')
  assert.match(result.normalized_text, /^Room 120 sa Main Building, Department Office ni Professor Santos$/)
  assert.deepEqual(
    result.detections.map((d) => [d.token, d.category]),
    [
      ['Rm.', 'abbreviation'],
      ['MB', 'campus_facility_or_office'],
      ['Dept.', 'abbreviation'],
      ['Prof.', 'abbreviation'],
    ],
  )
})

test('unknown acronyms are flagged with likely corrections, never expanded', () => {
  const result = normalizeCampusText('Where is CISC?')
  assert.equal(result.normalized_text, 'Where is CISC?')
  assert.equal(result.detections[0]?.category, 'unknown_or_typo')
  assert.equal(result.detections[0]?.expansion, '')
  assert.ok(result.detections[0]?.alternatives.includes('CICS'))

  const plan = normalizeCampusText('ASFAMO office')
  assert.equal(plan.detections[0]?.category, 'unknown_or_typo')
  assert.ok(plan.detections[0]?.alternatives.includes('ASFAO'))
})

test('ordinary words and sentence-final punctuation are not flagged', () => {
  assert.deepEqual(normalizeCampusText('The student asked about the library books in the Main Building.').detections, [])
  assert.deepEqual(normalizeCampusText('Please try to fly there.').detections, [])
  assert.equal(normalizeCampusText('pls').detections[0]?.category, 'unknown_or_typo')
})

test('official NEU directory acronyms expand correctly', () => {
  const cases: Record<string, string> = {
    CBA: 'College of Business Administration',
    COA: 'College of Accountancy',
    COL: 'College of Law',
    CON: 'College of Nursing',
    CMD: 'College of Medicine',
    CMT: 'College of Medical Technology',
    SOIR: 'School of International Relations',
    SGS: 'School of Graduate Studies',
    PSB: 'Professional Schools Building',
    SOM: 'School of Management',
    MLB: 'Main Library Building',
    UH: 'University Hall',
    HRD: 'Human Resource Department',
  }
  for (const [token, expansion] of Object.entries(cases)) {
    const result = normalizeCampusText(token)
    assert.equal(result.detections[0]?.expansion, expansion, token)
    assert.equal(result.normalized_text, expansion, token)
  }
})

test('every directory entry is detectable (coverage guarantee)', () => {
  for (const [key, entry] of Object.entries(CAMPUS_DIRECTORY)) {
    const result = normalizeCampusText(key)
    assert.equal(result.detections.length, 1, `${key} should produce exactly one detection`)
    assert.equal(result.detections[0]?.expansion, entry.expansion, key)
    assert.equal(result.detections[0]?.category, entry.category, key)
  }
})
