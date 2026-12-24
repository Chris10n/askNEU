import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  detectLanguage,
  hasTopicSignal,
  looksGarbled,
  matchFaqs,
  normalizeQuestion,
  type MatchableFaq,
  type MatchableOffice,
} from './match.js'

const faqs: MatchableFaq[] = [
  {
    id: 4,
    question: 'Where is the University Clinic located?',
    answer: 'The University (College) Clinic is located at Room M235 on the 2nd Floor of the Main Building.',
    office: { name: 'University Clinic' },
  },
  {
    id: 7,
    question: 'Where is the Cashier in the Main Building?',
    answer: 'The Cashier is located on the 2nd Floor, Room 202 (M201-M202) of the Main Building.',
    office: { name: 'Cashier' },
  },
  {
    id: 8,
    question: 'What are the payment options available?',
    answer: 'You may head over to the Payment of Fees page to explore the payment options.',
    office: { name: 'Cashier' },
  },
  {
    id: 9,
    question: 'What are the general steps to enroll in school?',
    answer: 'STEP 1: Medical clearance at the College Clinic. STEP 3: Pay at the Cashier.',
    office: null,
  },
  {
    id: 12,
    question: 'Where is the Restroom?',
    answer: 'The restrooms are located at the very far end of the building.',
    office: null,
  },
  {
    id: 15,
    question: 'How do I request an NEU institutional email?',
    answer: 'Request one through the CSD Helpdesk via the Enrollment Procedure page on neu.edu.ph.',
    office: null,
  },
  {
    id: 36,
    question: "Where is the CCR Dean's Office located?",
    answer: 'The College of Criminology (CCR) Deans Office is located at Room M418 on the 4th Floor.',
    office: { name: 'College of Criminology (CCR)' },
  },
  {
    id: 11,
    question: 'Where can I buy school supplies?',
    answer: 'Visit the Temporary NEU Bookstore at Room 112 to check available school supplies.',
    office: { name: 'NEU Bookstore' },
  },
  {
    id: 31,
    question: "Where is the CAS Dean's Office located?",
    answer: "The CAS Dean's Office is located at Room M325 on the 3rd Floor.",
    office: { name: 'College of Arts and Sciences (CAS)' },
  },
]

const offices: MatchableOffice[] = [
  { id: 1, name: 'University Clinic', room: 'M235, 2nd Floor', building: 'Main Building', hours: 'Not specified' },
  { id: 4, name: 'Cashier', room: '202 (M201-M202), 2nd Floor', building: 'Main Building', hours: 'Not specified' },
]

test('a bare keyword still resolves to its FAQ', () => {
  const result = matchFaqs('clinic', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 4)
})

test('a one-letter typo still resolves', () => {
  const result = matchFaqs('where is the clinik', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 4)
})

test('registrar resolves to the enrollment steps', () => {
  const result = matchFaqs('registrar', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 9)
})

test('generic location words alone match nothing', () => {
  for (const text of ['building', 'main building', 'where is the building', 'saan ang gusali']) {
    assert.deepEqual(matchFaqs(text, faqs, offices), { kind: 'none' }, text)
  }
})

test('generic tokens never drag in unrelated location FAQs', () => {
  assert.deepEqual(matchFaqs('kasia main building', faqs, offices), { kind: 'none' })
  assert.deepEqual(matchFaqs('anong oras', faqs, offices), { kind: 'none' })
})

test('the restroom question answers directly, never as a list', () => {
  const result = matchFaqs('Where is the restroom?', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 12)
})

test('a tied keyword is ambiguous, never a suggestion list', () => {
  const result = matchFaqs('cashier', faqs, offices)
  assert.equal(result.kind, 'ambiguous')
  if (result.kind === 'ambiguous') {
    assert.deepEqual(result.faqs.map((faq) => faq.id).sort(), [7, 8])
  }
})

test('synonyms resolve: cr means restroom, payment means the payment FAQ', () => {
  const cr = matchFaqs('where is the cr', faqs, offices)
  assert.equal(cr.kind, 'faq')
  if (cr.kind === 'faq') assert.equal(cr.faq.id, 12)

  const payment = matchFaqs('payment options available', faqs, offices)
  assert.equal(payment.kind, 'faq')
  if (payment.kind === 'faq') assert.equal(payment.faq.id, 8)

  // "pay tuition" only says the cashier concept, which two FAQs cover.
  const tuition = matchFaqs('how do i pay tuition', faqs, offices)
  assert.equal(tuition.kind, 'ambiguous')
  if (tuition.kind === 'ambiguous') {
    assert.deepEqual(tuition.faqs.map((faq) => faq.id).sort(), [7, 8])
  }
})

test('a full question still wins outright', () => {
  const result = matchFaqs('Where is the Cashier in the Main Building?', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') {
    assert.equal(result.faq.id, 7)
    assert.equal(result.confidence, 'high')
  }
})

test('unrelated words match nothing', () => {
  assert.deepEqual(matchFaqs('cafeteria menu', faqs, offices), { kind: 'none' })
  assert.deepEqual(matchFaqs('', faqs, offices), { kind: 'none' })
})

test('tagalog where-questions resolve to the english FAQ', () => {
  const cashier = matchFaqs('Saan ang cashier?', faqs, offices)
  assert.equal(cashier.kind, 'faq')
  if (cashier.kind === 'faq') assert.equal(cashier.faq.id, 7)

  const clinic = matchFaqs('Nasaan ang klinika?', faqs, offices)
  assert.equal(clinic.kind, 'faq')
  if (clinic.kind === 'faq') assert.equal(clinic.faq.id, 4)

  const cr = matchFaqs('Saan ang CR?', faqs, offices)
  assert.equal(cr.kind, 'faq')
  if (cr.kind === 'faq') assert.equal(cr.faq.id, 12)
})

test('tagalog intent words keep the topic token', () => {
  const enroll = matchFaqs('Paano mag-enroll?', faqs, offices)
  assert.equal(enroll.kind, 'faq')
  if (enroll.kind === 'faq') assert.equal(enroll.faq.id, 9)

  const email = matchFaqs('humingi ng institutional email', faqs, offices)
  assert.equal(email.kind, 'faq')
  if (email.kind === 'faq') assert.equal(email.faq.id, 15)

  const hours = matchFaqs('anong oras ang clinic', faqs, offices)
  assert.equal(hours.kind, 'faq')
  if (hours.kind === 'faq') assert.equal(hours.faq.id, 4)
})

test('filipino-accent spelling variants still resolve', () => {
  const result = matchFaqs('saan ang klinik', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 4)
})

test('cr means the restroom, never the CCR office', () => {
  const result = matchFaqs('Saan ang CR?', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 12)
})

test('a tagalog buying question resolves to the bookstore', () => {
  const result = matchFaqs('Saan ako makakabili ng libro?', faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 11)
})

test('topic signal separates NEU questions from unrelated ones', () => {
  assert.equal(hasTopicSignal('Where is the cashier?', faqs, offices), true)
  assert.equal(hasTopicSignal('Who is the president of the Philippines?', faqs, offices), false)
  assert.equal(hasTopicSignal('kasia main building', faqs, offices), false)
})

test('language detection tags filipino, english, and taglish', () => {
  assert.equal(detectLanguage('Saan ang cashier?'), 'fil')
  assert.equal(detectLanguage('Where is the cashier?'), 'en')
  assert.equal(detectLanguage('Where is ang cashier?'), 'taglish')
  assert.equal(detectLanguage('zzzz'), 'unknown')
})

test('normalization canonicalizes tagalog and misspellings', () => {
  assert.match(normalizeQuestion('Nasaan ang klinika?'), /clinic/)
  assert.match(normalizeQuestion('where is the clinik'), /clinic/)
})

test('speech-to-text gas resolves to the CAS college', () => {
  const result = matchFaqs("Where is the gas dean's office?", faqs, offices)
  assert.equal(result.kind, 'faq')
  if (result.kind === 'faq') assert.equal(result.faq.id, 31)
})

test('repetition loops look garbled, normal questions do not', () => {
  assert.equal(looksGarbled(`Listening. Where is the OSA${' S'.repeat(40)}?`), true)
  assert.equal(looksGarbled('Where is the cashier in the Main Building?'), false)
  assert.equal(looksGarbled('Saan ang cashier?'), false)
})

test('a bare tagalog location word matches nothing', () => {
  assert.deepEqual(matchFaqs('saan ang gusali', faqs, offices), { kind: 'none' })
})
