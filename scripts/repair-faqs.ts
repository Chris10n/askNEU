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
// - corrects the OSD Office room (430 -> 410, matching the staff list)
//   in both the FAQ answer and the office record;
// - rewrites CED/COM/SGS answers that still say "Main Building" to
//   "Integrated School Building B";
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
    answer:
      'The Admissions Office is located on the 1st Floor, Room M106 of the Main Building (officially starting on June 1, 2026 for hardcopy document submission and processing).',
    officeName: 'Admissions Office',
    officeRoom: 'M106, 1st Floor',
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
    question: "Where is the College of Education (CED) Dean's Office located?",
    answer:
      'The College of Education (CED) Deans Office is located at Room B421 on the 4th Floor of the Integrated School Building B (open Monday to Friday, 8:00 AM - 5:00 PM).',
    officeName: 'College of Education (CED)',
    officeRoom: 'Room B421',
    officeBuilding: 'Integrated School Building B',
    onlyIfIncludes: 'of the Main Building',
  },
  {
    question: "Where is the College of Music (COM) Dean's Office located?",
    answer:
      'The College of Music (COM) Deans Office is located at Room B437 on the 4th Floor of the Integrated School Building B (open Monday to Friday, 8:00 AM - 5:00 PM).',
    officeName: 'College of Music (COM)',
    officeRoom: 'Room B437',
    officeBuilding: 'Integrated School Building B',
    onlyIfIncludes: 'of the Main Building',
  },
  {
    question: 'Where is the School of Graduate Studies (SGS) Office located?',
    answer:
      'The School of Graduate Studies (SGS) Office is located at Room B449 (and Room B410 for Graduate Studies inquiries) on the 4th Floor of the Integrated School Building B (graduatestudies@neu.edu.ph; open Monday to Friday, 8:00 AM - 5:00 PM).',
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

if (dryRun) {
  console.log('Dry run: would apply these corrections to existing rows (no inserts):\n')
  for (const c of CORRECTIONS) {
    console.log(`  FAQ  ${c.question}${c.officeName ? ` -> office "${c.officeName}"` : ''}`)
    console.log(`       answer: ${c.answer.slice(0, 110)}${c.answer.length > 110 ? '…' : ''}`)
  }
  console.log('  + room-number fixes: GCC 210 -> M214, Auditing M201-M203 -> M230-M231, Badminton ref Room 410 -> M430')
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
  if (/admission/i.test(c.question) && /lobby/i.test(row.answer)) {
    console.warn(
      `  NOTE: #${row.id} said the Admission Office is at the 2nd floor lobby, but the enrollment-steps FAQ, the office record, and the floor plan all say Room M106 on the 1st Floor — correcting to M106 for consistency. Verify with staff if Admissions really moved.`,
    )
  }
  await db.update(faqEntries).set(patch).where(eq(faqEntries.id, row.id))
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
