import { config } from 'dotenv'

config({ path: '.env' })
config({ path: '.env.local', override: true })

// One-off repair for the staff-console FAQ list in the deployed database:
//
//   npm run faqs:repair            apply corrections
//   npm run faqs:repair -- --dry-run   print the plan, touch nothing
//
// What it does (only to rows that already exist; inserts nothing):
// - fills the answers that were left blank in the console
//   (Admission, Accounting, DISD, College Registrar) and links the
//   matching office (creating the office row if it is missing);
// - sets the OSD Office room to Room M430 (per the staff list) in both
//   the FAQ answer and the office record;
// - rewrites CED/COM/SGS answers that still say "Main Building" to
//   "Integrated School Building B";
// - syncs the answers changed in the latest staff list to their exact
//   canonical text (short Dean's Office forms, University Hall 4th
//   Floor, contact details dropped where the list drops them);
// - removes ALL office hours from FAQ answers ("open Monday to
//   Friday, ..." clauses), everywhere they appear;
// - deletes junk rows whose question is completely blank;
// - unpublishes any remaining published FAQ whose answer is blank
//   (the picker must never serve an empty answer to the TV).
//
// Rows whose answer changes while published get their spoken audio
// regenerated (ensureAudio); if that fails (e.g. no Cloudflare/Blob env
// on this machine) the FAQ is unpublished instead and logged, so staff
// can press Publish in the console once the env vars are present — a
// published FAQ is never left pointing at stale audio.

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')

type Correction = {
  question: string
  answer: string
  officeName?: string
  officeRoom?: string
  officeBuilding?: string
  /** Only apply when the current answer contains this substring. */
  onlyIfIncludes?: string
}

const CORRECTIONS: Correction[] = [
  {
    question: 'Where is the Admission Office located?',
    answer: 'The Admission Office is located at the 2nd floor lobby of the Main Building.',
    officeName: 'Admissions Office',
    officeRoom: '2nd Floor Lobby',
  },
  {
    question: 'Where is the Accounting Office located?',
    answer:
      'The Accounting Office is located at Room M228 on the 2nd Floor of the Main Building.',
    officeName: 'Accounting Office',
    officeRoom: 'M228, 2nd Floor',
  },
  {
    question: 'Where is the Digital Infrastructure & Service Department (DISD) located?',
    answer:
      'The Digital Infrastructure & Service Department (DISD) is located at Room 120 on the 1st floor of the Main Building.',
    officeName: 'Digital Infrastructure & Service Department (DISD)',
    officeRoom: 'Room 120, 1st Floor',
  },
  {
    question: 'Where is the College Registrar located?',
    answer:
      'The College Registrar is located at the 2nd floor lobby of the Main Building.',
    officeName: 'College Registrar',
    officeRoom: '2nd Floor Lobby',
  },
  {
    question: 'Where is the College Registrar Record Section located?',
    answer:
      'The College Registrar Record Section is located at Room M216 on the 2nd Floor of the Main Building.',
    officeName: 'College Registrar Record Section',
    officeRoom: 'M216, 2nd Floor',
  },
  {
    question: 'Where is the OSD Office located?',
    answer: 'The OSD Office is located at Room M430 on the 4th Floor of the Main Building.',
    officeName: 'OSD Office',
    officeRoom: 'M430, 4th Floor',
  },
  {
    question: 'Where is the Multimedia Office located?',
    answer: 'The Multimedia Office is located at the 3rd Floor of the Main Building.',
    onlyIfIncludes: '335',
  },
  {
    question: 'Where is the Auditing Office located?',
    answer:
      'The Auditing Office is located in the administrative section of the Main Building near the Cashier and Accounting offices on the 2nd Floor, Rooms M230–M231. You may inquire at the Main Building Lobby or Accounting Staff desk for assistance.',
    officeName: 'Auditing Office',
    officeRoom: 'M230–M231, 2nd Floor',
  },
  {
    question: 'Where is the University Hall located?',
    answer:
      'The University Hall is located within the New Era University Main Campus complex, accessible from the Main Building grounds. For event venues inside the Main Building itself, the Stage and Multi-Purpose Areas are located on the 4th Floor.',
    officeName: 'University Hall',
    officeRoom: '4th Floor (Stage and Multi-Purpose Areas)',
  },
  {
    question: 'Where is the Basketball Court located?',
    answer:
      'The Basketball Court is located on the 4th Floor of the Main Building in the NEU Gymnasium area. The adjacent 4th-floor restroom is also available nearby.',
    officeName: 'Campus Sports Facilities',
    officeRoom: '4th Floor, NEU Gymnasium',
  },
  {
    question: 'Where is the Badminton Court located?',
    answer:
      'The Badminton Court is located at the NEU Gymnasium within the campus grounds. Check with the Physical Education (PE) department or OSD Office (Room M430, 4th Floor) for court schedules and reservations.',
    officeName: 'Campus Sports Facilities',
    officeRoom: '4th Floor, NEU Gymnasium',
  },
  {
    question: "Where is the College of Education (CED) Dean's Office located?",
    answer:
      "The CED Dean's Office is located at Room B421 on the 4th Floor of the Integrated School Building B.",
    officeName: 'College of Education (CED)',
    officeRoom: 'Room B421',
    officeBuilding: 'Integrated School Building B',
    onlyIfIncludes: 'of the Main Building',
  },
  {
    question: "Where is the College of Music (COM) Dean's Office located?",
    answer:
      "The COM Dean's Office is located at Room B437 on the 4th Floor of the Integrated School Building B.",
    officeName: 'College of Music (COM)',
    officeRoom: 'Room B437',
    officeBuilding: 'Integrated School Building B',
    onlyIfIncludes: 'of the Main Building',
  },
  {
    question: 'Where is the School of Graduate Studies (SGS) Office located?',
    answer:
      'The School of Graduate Studies Office is located at Room B449 (and Room B410 for Graduate Studies inquiries) on the 4th Floor of the Integrated School Building B. (graduatestudies@neu.edu.ph).',
    officeName: 'School of Graduate Studies (SGS)',
    officeRoom: 'Room B449 (and Room B410 for Graduate Studies inquiries)',
    officeBuilding: 'Integrated School Building B',
    onlyIfIncludes: 'of the Main Building',
  },
]

function normalizeQuestion(q: string) {
  return q
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Remove every office-hours clause from an answer (staff instruction:
 *  answers carry no hours; office hours live in the office record). */
function stripHours(answer: string): string {
  let s = answer
  s = s.replace(/;\s*open Monday to Friday[^)]*/gi, '')
  s = s.replace(/\s*\(open Monday to Friday[^)]*\)/gi, '')
  s = s.replace(/,\s*open Monday to Friday from \d{1,2}:\d{2}\s*(?:AM|PM)\s+to\s+\d{1,2}:\d{2}\s*(?:AM|PM)/gi, '')
  s = s.replace(/\s*open Monday to Friday from \d{1,2}:\d{2}\s*(?:AM|PM)\s+to\s+\d{1,2}:\d{2}\s*(?:AM|PM)/gi, '')
  s = s.replace(/\s*\(\)/g, '')
  s = s.replace(/\s+([.,;:])/g, '$1')
  s = s.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
  return s.trim()
}

// Canonical answer texts from the latest staff list for the FAQs whose
// wording changed (hours removed, short Dean's Office forms, contacts
// dropped where the list drops them, University Hall now 4th Floor).
// Applied unconditionally so the deployed rows match the list exactly.
const CANONICAL: { question: string; answer: string }[] = [
  { question: "Where is the College of Engineering and Architecture (CEA) Dean's Office located?", answer: "The CEA Dean's Office is located at Room M123 on the 1st Floor of the Main Building." },
  { question: "Where is the College of Communication (COC) Dean's Office located?", answer: "The COC Dean's Office is located at Room M128 on the 1st Floor of the Main Building." },
  { question: 'Where is the Guidance and Counseling Center (GCC) located?', answer: 'The Guidance and Counseling Center is located at Room M214 on the 2nd Floor of the Main Building.' },
  { question: 'Where is the NSTP Office located?', answer: 'The National Service Training Program (NSTP) Office is located at Room 201 on the 2nd Floor of the Main Building.' },
  { question: "Where is the College of Arts and Sciences (CAS) Dean's Office located?", answer: "The CAS Dean's Office is located at Room M325 on the 3rd Floor of the Main Building." },
  { question: 'Where is the Office of Student Affairs and Services (OSAS) located?', answer: 'The Office of Student Affairs and Services is located at Room 434 on the 4th Floor of the Main Building.' },
  { question: 'Where is the Central Student Council (CSC) Office located?', answer: 'The Central Student Council Office is located at Room M434 on the 4th Floor of the Main Building.' },
  { question: "Where is the College of Informatics and Computing Studies (CICS) Dean's Office located?", answer: "The CICS Dean's Office is located at Room M415 on the 4th Floor of the Main Building." },
  { question: "Where is the College of Criminology (CCR) Dean's Office located?", answer: "The CCR Dean's Office is located at Room M418 on the 4th Floor of the Main Building." },
  { question: "Where is the College of Education (CED) Dean's Office located?", answer: "The CED Dean's Office is located at Room B421 on the 4th Floor of the Integrated School Building B." },
  { question: "Where is the College of Music (COM) Dean's Office located?", answer: "The COM Dean's Office is located at Room B437 on the 4th Floor of the Integrated School Building B." },
  { question: 'Where is the School of Graduate Studies (SGS) Office located?', answer: 'The School of Graduate Studies Office is located at Room B449 (and Room B410 for Graduate Studies inquiries) on the 4th Floor of the Integrated School Building B. (graduatestudies@neu.edu.ph).' },
  { question: 'What services are offered at the Guidance and Counseling Center (GCC), and how can I schedule a session?', answer: 'Located at Room M214 on the 2nd Floor of the Main Building, the Guidance and Counseling Center provides academic counseling, career guidance, personal counseling, and student testing services. You can walk in, email guidance@neu.edu.ph, or call +63 977 614 3676.' },
  { question: 'Where is the University Hall located?', answer: 'The University Hall is located within the New Era University Main Campus complex, accessible from the Main Building grounds. For event venues inside the Main Building itself, the Stage and Multi-Purpose Areas are located on the 4th Floor.' },
  { question: 'Where is the Basketball Court located?', answer: 'The Basketball Court is located on the 4th Floor of the Main Building in the NEU Gymnasium area. The adjacent 4th-floor restroom is also available nearby.' },
  { question: 'Where is the restroom next to the Basketball Court?', answer: 'The restroom next to the Basketball Court is on the 4th Floor of the Main Building, beside the NEU Gymnasium court area.' },
  // Expanded staff list items 34-50 (hour-free wording, synced to seed).
  { question: "Where is the Safety Officers' Office located?", answer: "The Safety Officers' Office is located on the Ground Floor, main entrance corridor of the Main Building." },
  { question: 'Where is the Building Admin Office located?', answer: 'The Building Admin Office is located on the Ground Floor, left wing of the Main Building.' },
  { question: 'Where is the Property Office located?', answer: 'The Property Office is located on the Ground Floor, left wing of the Main Building.' },
  { question: 'Where is the Quadrangle located?', answer: 'The Quadrangle is located on the Ground Floor of the Main Building.' },
  { question: 'Where is the Elevator located in the Main Building?', answer: 'The Elevator is located on every floor of the Main Building, near the center lobby area.' },
  { question: 'Where is the College of Engineering Faculty Office located?', answer: 'The College of Engineering Faculty Office is located on the Ground Floor, upper-right section of the Main Building.' },
  { question: "Where is the College of Engineering Coordinators' Room located?", answer: "The College of Engineering Coordinators' Room is located on the Ground Floor, inner wing of the Main Building." },
  { question: 'Where is the NEU Multi-purpose Hall located?', answer: 'The NEU Multi-purpose Hall is located on the 2nd Floor, far-left end of the Main Building.' },
  { question: 'Where is the College of Nursing Faculty located?', answer: 'The College of Nursing Faculty is located on the 2nd Floor, right wing (inner section) of the Main Building.' },
  { question: 'Where is the Physical Education Department located?', answer: 'The Physical Education Department is located on the 3rd Floor, far-left upper corner of the Main Building.' },
  { question: 'Where is the Sports Department located?', answer: 'The Sports Department is located on the 3rd Floor, far-left lower corner of the Main Building.' },
  { question: 'Where is the Photo Studio located?', answer: 'The Photo Studio is located on the 3rd Floor, upper-right hallway of the Main Building.' },
  { question: "Where is the University Secretary's Office located?", answer: "The University Secretary's Office is located on the 3rd Floor, lower-right hallway of the Main Building." },
  { question: "Where is the College of Arts and Sciences (CAS) Coordinator's Office located?", answer: "The CAS Coordinator's Office is located on the 3rd Floor, lower-right hallway of the Main Building, next to the CAS Dean's Office." },
  { question: 'Where is the NEU Gymnasium located?', answer: 'The NEU Gymnasium is located on the 4th Floor, far-left end of the Main Building.' },
  { question: 'Where is the Center for Community Extension and Linkages Office located?', answer: 'The Center for Community Extension and Linkages Office is located on the 4th Floor, upper-left hallway of the Main Building.' },
  { question: 'Where is the College of Criminology Office located?', answer: "The College of Criminology Office is located on the 4th Floor, upper-right hallway of the Main Building, beside the CCR Dean's Office." },
]

if (dryRun) {
  console.log('Dry run: would apply these corrections to existing rows (no inserts):\n')
  for (const c of CORRECTIONS) {
    console.log(`  FAQ  ${c.question}${c.officeName ? ` -> office "${c.officeName}"` : ''}`)
    console.log(`       answer: ${c.answer.slice(0, 110)}${c.answer.length > 110 ? '…' : ''}`)
  }
  console.log('  + room-number fixes: GCC 210 -> M214, Auditing M201-M203 -> M230-M231, Badminton ref Room 410 -> M430')
  console.log(`  + canonical staff-list sync for ${CANONICAL.length} changed answers (incl. University Hall 4th Floor)`)
  console.log('  + strip ALL office hours from every FAQ answer')
  console.log('  + delete rows whose question is blank')
  console.log('  + unpublish any remaining published FAQ with a blank answer')
  console.log('  + regenerate audio for changed published FAQs (unpublish + warn on failure)')
  process.exit(0)
}

const { db } = await import('../server/db/index.js')
const { offices, faqEntries } = await import('../server/db/tables/app.js')
const { ensureAudio } = await import('../server/faqAudio.js')
const { eq } = await import('drizzle-orm')

let updated = 0
let alreadyOk = 0
let notFound = 0
let unpublished = 0

const allOffices = await db.select().from(offices)
const officeByName = new Map(allOffices.map((o) => [o.name, o]))

async function ensureOffice(c: Correction) {
  if (!c.officeName) return undefined
  const existing = officeByName.get(c.officeName)
  if (existing) {
    const patch: Partial<{ room: string; building: string }> = {}
    if (c.officeRoom && existing.room !== c.officeRoom) patch.room = c.officeRoom
    if (c.officeBuilding && existing.building !== c.officeBuilding) {
      patch.building = c.officeBuilding
    }
    if (Object.keys(patch).length) {
      const [row] = await db
        .update(offices)
        .set(patch)
        .where(eq(offices.id, existing.id))
        .returning()
      officeByName.set(c.officeName, row)
      console.log(`  office #${row.id} "${row.name}" updated (${Object.keys(patch).join(', ')})`)
    }
    return officeByName.get(c.officeName)!
  }
  const [created] = await db
    .insert(offices)
    .values({
      name: c.officeName,
      room: c.officeRoom ?? 'Not specified',
      building: c.officeBuilding ?? 'Main Building',
      hours: 'Not specified',
    })
    .returning()
  officeByName.set(c.officeName, created)
  console.log(`  office #${created.id} "${created.name}" created`)
  return created
}

const allFaqs = await db.select().from(faqEntries)
const byQuestion = new Map(allFaqs.map((f) => [normalizeQuestion(f.question), f]))

// Keep existing Staff FAQ rows aligned with the exact question wording in
// the approved Main Building FAQ list instead of inserting duplicates when
// seed-faqs.ts is run after the wording was standardized.
const QUESTION_RENAMES = [
  {
    from: 'Where is the Elevator located?',
    to: 'Where is the Elevator located in the Main Building?',
  },
  {
    from: 'Where is the Physical Education (PE) Department located?',
    to: 'Where is the Physical Education Department located?',
  },
  {
    from: 'Where is the University Secretary located?',
    to: "Where is the University Secretary's Office located?",
  },
  {
    from: "Where is the CAS Coordinator's Office located?",
    to: "Where is the College of Arts and Sciences (CAS) Coordinator's Office located?",
  },
  {
    from: 'Where is the Center for Community Extension and Linkages (CCEL) Office located?',
    to: 'Where is the Center for Community Extension and Linkages Office located?',
  },
  {
    from: 'Where is the CR/restroom next to the Basketball Court?',
    to: 'Where is the restroom next to the Basketball Court?',
  },
] as const

for (const rename of QUESTION_RENAMES) {
  const row = byQuestion.get(normalizeQuestion(rename.from))
  if (!row || byQuestion.has(normalizeQuestion(rename.to))) continue
  await db.update(faqEntries).set({ question: rename.to }).where(eq(faqEntries.id, row.id))
  row.question = rename.to
  byQuestion.delete(normalizeQuestion(rename.from))
  byQuestion.set(normalizeQuestion(rename.to), row)
  console.log(`Renamed #${row.id}: ${rename.from} -> ${rename.to}`)
}

for (const c of CORRECTIONS) {
  const row = byQuestion.get(normalizeQuestion(c.question))
  if (!row) {
    notFound++
    console.log(`Not found (skipped): ${c.question}`)
    continue
  }
  if (c.onlyIfIncludes && !row.answer.includes(c.onlyIfIncludes)) {
    alreadyOk++
    console.log(`Skipped (already correct) #${row.id} ${row.question}`)
    continue
  }
  const office = await ensureOffice(c)
  const patch: Partial<{ answer: string; officeId: number | null; status: boolean }> = {}
  if (row.answer !== c.answer) patch.answer = c.answer
  if (office && row.officeId !== office.id) patch.officeId = office.id
  if (!Object.keys(patch).length) {
    alreadyOk++
    console.log(`Skipped (already correct) #${row.id} ${row.question}`)
    continue
  }

  const wasPublished = row.status
  if (/admission/i.test(c.question) && /M106/.test(row.answer)) {
    console.warn(
      `  NOTE: #${row.id} said the Admission Office is at Room M106 on the 1st Floor, but the latest staff list says the 2nd floor lobby and the 2F floor plan labels an "Admission Office/ ASFAMO" block on the 2nd Floor (GRD M106 carries no plan label) — correcting to the 2nd floor lobby.`,
    )
  }
  await db.update(faqEntries).set(patch).where(eq(faqEntries.id, row.id))
  if (patch.answer) row.answer = patch.answer
  updated++
  console.log(`Updated #${row.id} ${row.question}`)

  if (wasPublished && patch.answer) {
    try {
      await ensureAudio(row.id, c.answer, true)
      console.log(`  audio regenerated, still published #${row.id}`)
    } catch (error) {
      await db.update(faqEntries).set({ status: false }).where(eq(faqEntries.id, row.id))
      unpublished++
      console.warn(
        `  audio regeneration failed for #${row.id} (${error instanceof Error ? error.message : error}); unpublished — press Publish in the staff console.`,
      )
    }
  }
}

// Room-number string fixes inside otherwise-correct staff answers
// (preserve the staff wording, only correct the stale room number).
const ROOM_FIXES: { question: string; variants: string[]; to: string }[] = [
  {
    question: 'Where is the Guidance and Counseling Center (GCC) located?',
    variants: ['Room 210'],
    to: 'Room M214',
  },
  {
    question:
      'What services are offered at the Guidance and Counseling Center (GCC), and how can I schedule a session?',
    variants: ['Room 210'],
    to: 'Room M214',
  },
  {
    question: 'Where is the Auditing Office located?',
    variants: ['M201–M203', 'M201-M203'],
    to: 'M230–M231',
  },
  {
    question: 'Where is the Badminton Court located?',
    variants: ['Room 410'],
    to: 'Room M430',
  },
]

for (const fix of ROOM_FIXES) {
  const row = byQuestion.get(normalizeQuestion(fix.question))
  if (!row) {
    console.log(`Room fix not found (skipped): ${fix.question}`)
    continue
  }
  let next = row.answer
  for (const v of fix.variants) next = next.split(v).join(fix.to)
  if (next === row.answer) {
    alreadyOk++
    console.log(`Skipped (room already correct) #${row.id} ${row.question}`)
    continue
  }
  const wasPublished = row.status
  await db.update(faqEntries).set({ answer: next }).where(eq(faqEntries.id, row.id))
  row.answer = next
  updated++
  console.log(`Room-fixed #${row.id} ${row.question}`)
  if (wasPublished) {
    try {
      await ensureAudio(row.id, next, true)
      console.log(`  audio regenerated, still published #${row.id}`)
    } catch (error) {
      await db.update(faqEntries).set({ status: false }).where(eq(faqEntries.id, row.id))
      unpublished++
      console.warn(
        `  audio regeneration failed for #${row.id} (${error instanceof Error ? error.message : error}); unpublished — press Publish in the staff console.`,
      )
    }
  }
}

// Canonical staff-list sync: set the exact latest-list wording for the
// answers that changed (same audio safety as the passes above).
for (const c of CANONICAL) {
  const row = byQuestion.get(normalizeQuestion(c.question))
  if (!row) {
    console.log(`Canonical sync not found (skipped): ${c.question}`)
    continue
  }
  if (row.answer === c.answer) {
    alreadyOk++
    console.log(`Skipped (already canonical) #${row.id} ${row.question}`)
    continue
  }
  const wasPublished = row.status
  await db.update(faqEntries).set({ answer: c.answer }).where(eq(faqEntries.id, row.id))
  row.answer = c.answer
  updated++
  console.log(`Canonical-synced #${row.id} ${row.question}`)
  if (wasPublished) {
    try {
      await ensureAudio(row.id, c.answer, true)
      console.log(`  audio regenerated, still published #${row.id}`)
    } catch (error) {
      await db.update(faqEntries).set({ status: false }).where(eq(faqEntries.id, row.id))
      unpublished++
      console.warn(
        `  audio regeneration failed for #${row.id} (${error instanceof Error ? error.message : error}); unpublished — press Publish in the staff console.`,
      )
    }
  }
}

// Remove ALL office hours from every remaining FAQ answer (legacy rows
// whose wording differs from the canonical list, e.g. Dean's Office
// answers carrying an "(open Monday to Friday, ...)" clause).
for (const row of byQuestion.values()) {
  if (!row.question.trim()) continue // blank rows are deleted below
  const stripped = stripHours(row.answer)
  if (stripped === row.answer) continue
  const wasPublished = row.status
  await db.update(faqEntries).set({ answer: stripped }).where(eq(faqEntries.id, row.id))
  row.answer = stripped
  updated++
  console.log(`Stripped hours from #${row.id} ${row.question}`)
  if (wasPublished) {
    try {
      await ensureAudio(row.id, stripped, true)
      console.log(`  audio regenerated, still published #${row.id}`)
    } catch (error) {
      await db.update(faqEntries).set({ status: false }).where(eq(faqEntries.id, row.id))
      unpublished++
      console.warn(
        `  audio regeneration failed for #${row.id} (${error instanceof Error ? error.message : error}); unpublished — press Publish in the staff console.`,
      )
    }
  }
}

// Delete junk rows with a completely blank question.
const blankRows = allFaqs.filter((f) => !f.question.trim())
for (const row of blankRows) {
  await db.delete(faqEntries).where(eq(faqEntries.id, row.id))
  console.log(`Deleted blank-question row #${row.id}`)
}

// Safety net: no published FAQ may have a blank answer.
const remaining = await db.select().from(faqEntries)
for (const row of remaining) {
  if (row.status && !row.answer.trim()) {
    await db.update(faqEntries).set({ status: false }).where(eq(faqEntries.id, row.id))
    unpublished++
    console.warn(`Unpublished blank-answer FAQ #${row.id} ${row.question}`)
  }
}

console.log(
  `\nDone: ${updated} FAQs updated, ${alreadyOk} already correct, ${notFound} corrections not found, ` +
    `${blankRows.length} blank rows deleted, ${unpublished} unpublished.`,
)
