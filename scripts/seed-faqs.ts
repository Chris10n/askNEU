import { config } from 'dotenv'

config({ path: '.env' })
config({ path: '.env.local', override: true })

// Seeds the published Main Building FAQ set (students + visitors) into the
// staff console, together with the offices whose room is known.
//
//   npm run seed:faqs              insert missing offices/FAQs as drafts
//   npm run seed:faqs -- --publish also generate audio and publish (needs
//                                  CF_ACCOUNT_ID/CF_API_TOKEN/BLOB_READ_WRITE_TOKEN)
//   npm run seed:faqs -- --dry-run print the plan, touch nothing
//
// Safe to re-run: offices are reused by name and FAQs by exact question, and
// existing rows are never overwritten, so staff edits and office hours filled
// in the console survive. Drafts stay unpublished until staff publish them
// (or --publish is used), matching the staff-review flow in the console.
//
// The source lists the Clinic, Cashier location, Restroom and Announcements
// under both audiences; they are seeded once (category
// "For Students and Visitors") instead of twice — the kiosk picks by
// question, and identical duplicates would only waste TTS quota.

const STUDENTS = 'For Students'
const VISITORS = 'For Visitors & New Applicants'
const BOTH = 'For Students and Visitors'
// Office hours are not in the source list. The column is required, so seeded
// offices carry this placeholder until staff fill in the real hours in the
// console (the TV screen skips it instead of reading it out).
const HOURS_NOT_SPECIFIED = 'Not specified'

type SeedOffice = { name: string; room: string; building: string; hours: string }
type SeedFaq = { question: string; answer: string; category: string; office?: string }

const OFFICES: SeedOffice[] = [
  { name: 'University Clinic', room: 'M235, 2nd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Multimedia Office', room: '3rd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'OSD Office', room: 'M430, 4th Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Cashier', room: '202 (M201–M202), 2nd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'NEU Bookstore', room: '112', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Admissions Office', room: '2nd Floor Lobby', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Engineering and Architecture (CEA)', room: 'Room M123', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Communication (COC)', room: 'Room M128', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Guidance and Counseling Center (GCC)', room: 'Room M214', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'NSTP Office', room: 'Room 201', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Arts and Sciences (CAS)', room: 'Room M325', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Academic Inquiries', room: 'Room M303', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Office of Student Affairs and Services (OSAS)', room: 'Room 434', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Central Student Council (CSC)', room: 'Room M434', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Informatics and Computing Studies (CICS)', room: 'Room M415', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Criminology (CCR)', room: 'Room M418', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Education (CED)', room: 'Room B421', building: 'Integrated School Building B', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Music (COM)', room: 'Room B437', building: 'Integrated School Building B', hours: HOURS_NOT_SPECIFIED },
  { name: 'School of Graduate Studies (SGS)', room: 'Room B449 (and Room B410 for Graduate Studies inquiries)', building: 'Integrated School Building B', hours: HOURS_NOT_SPECIFIED },
  { name: 'Accounting Office', room: 'M228, 2nd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Digital Infrastructure & Service Department (DISD)', room: 'Room 120, 1st Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College Registrar', room: '2nd Floor Lobby', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College Registrar Record Section', room: 'M216, 2nd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Science & Academic Laboratories', room: '2nd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Computer Laboratories', room: '2nd and 4th Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Internal Audit / Auditing Office', room: 'M230–M231, 2nd Floor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'University Hall / Auditorium', room: '4th Floor (Stage and Multi-Purpose Areas)', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Campus Sports Facilities', room: '4th Floor, Basketball Court / NEU Gymnasium', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: "Safety Officers' Office", room: 'Ground Floor, main entrance corridor', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Building Admin Office', room: 'Ground Floor, left wing', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Property Office', room: 'Ground Floor, left wing', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Engineering Faculty Office', room: 'Ground Floor, upper-right section', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: "College of Engineering Coordinators' Room", room: 'Ground Floor, inner wing', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'NEU Multi-purpose Hall', room: '2nd Floor, far-left end', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Nursing Faculty', room: '2nd Floor, right wing (inner section)', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Physical Education Department', room: '3rd Floor, far-left upper corner', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Sports Department', room: '3rd Floor, far-left lower corner', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Photo Studio', room: '3rd Floor, upper-right hallway', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'University Secretary', room: '3rd Floor, lower-right hallway', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: "CAS Coordinator's Office", room: '3rd Floor, lower-right hallway', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'Center for Community Extension and Linkages Office', room: '4th Floor, upper-left hallway', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
  { name: 'College of Criminology Office', room: '4th Floor, upper-right hallway', building: 'Main Building', hours: HOURS_NOT_SPECIFIED },
]

const FAQS: SeedFaq[] = [
  {
    question: 'Where is the University Clinic located?',
    answer: 'The University (College) Clinic is located at Room M235 on the 2nd Floor of the Main Building.',
    category: BOTH,
    office: 'University Clinic',
  },
  {
    question: 'Where is the Multimedia Office located?',
    answer: 'The Multimedia Office is located at the 3rd Floor of the Main Building.',
    category: STUDENTS,
    office: 'Multimedia Office',
  },
  {
    question: 'Where is the OSD Office located?',
    answer: 'The OSD Office is located at Room M430 on the 4th Floor of the Main Building.',
    category: STUDENTS,
    office: 'OSD Office',
  },
  {
    question: 'Where is the Cashier in the Main Building?',
    answer: 'The Cashier is located on the 2nd Floor, Room 202 (M201–M202) of the Main Building.',
    category: BOTH,
    office: 'Cashier',
  },
  {
    question: 'What are the payment options available?',
    answer:
      'You may head over to the Payment of Fees page to explore the different payment options accepted by NEU and learn more about the payment procedure to ensure a smooth transaction.',
    category: STUDENTS,
    office: 'Cashier',
  },
  {
    question: 'What are the general steps to enroll in school?',
    answer: [
      "STEP 1: MEDICAL CONSULTATION (College Clinic - M235)",
      '• Submit X-Ray Results and Physical Exam Results',
      '• Consultation & Issuance of Medical Clearance',
      '',
      "STEP 2: DEAN'S ADVISING & ENCODING OF SUBJECTS (Respective Dean's Office)",
      '• Interview, Allow Enrollment, Course Advising, and Encoding of Subjects',
      '',
      'STEP 3: PAYMENT OF FEES (Cashier - M201 to M202)',
      '• Payment of Matriculation Fee (Tuition and Miscellaneous Fees)',
      '• Issuance of Certificate of Matriculation (COM) and Official Receipt (OR)',
      '  (Note: Permanent Student Number will be reflected in the COM)',
      '',
      'STEP 4: APPLICATION OF ID & INSTITUTIONAL ACCOUNTS (Online)',
      '• Log in to your NEU Institutional Email (if you do not have one yet, request through the CSD Helpdesk via QR Code)',
      '• Submit your picture and signature',
    ].join('\n'),
    category: STUDENTS,
  },
  {
    question: 'Where can I buy school supplies?',
    answer: 'Visit the Temporary NEU Bookstore at Room 112 to check available school supplies.',
    category: STUDENTS,
    office: 'NEU Bookstore',
  },
  {
    question: 'Where can I ask about university announcements?',
    answer: 'Check the official NEU communication channels and campus announcement boards for updates.',
    category: BOTH,
  },
  {
    question: 'Where is the Restroom?',
    answer: 'The restrooms are located at the very far end of the building. All floors have restrooms available.',
    category: BOTH,
  },
  {
    question: 'What is the dress code for visitors entering the campus?',
    answer:
      'Visitors are expected to wear neat, modest attire. Sleeveless tops, shorts, and slippers are generally not allowed inside campus buildings.',
    category: VISITORS,
  },
  {
    question: 'What are the steps and requirements for Admission?',
    answer: [
      'STEP 1: ONLINE',
      '• Submit requirements in digital form through the Admission Form:',
      '  - Accomplished Photo Release Form',
      '  - Proof of Identification (Birth Certificate, any Government-issued ID, 2x2 picture with white background)',
      '  - For Freshmen: Senior High School Report Card (F-138) & Good Moral Certificate',
      '  - For Transferees & Graduate School: Transcript of Records & Transfer Credential Certificate / Honorable Dismissal',
      '',
      'STEP 2: ADMISSION OFFICE - 2nd Floor Lobby',
      '• Submission of Documents (Hardcopy)',
      '• Validation of Submitted Documents',
      '• Filling up and submission of the Photo Consent Form / Data Privacy Form',
      '• Generation of General Student Personal Information Sheet (GSPIS)',
    ].join('\n'),
    category: VISITORS,
    office: 'Admissions Office',
  },
  {
    question: 'How do I request an NEU institutional email?',
    answer:
      'If you do not have an NEU institutional email yet, please request one through the CSD Helpdesk via the Enrollment Procedure page on neu.edu.ph.',
    category: STUDENTS,
  },
  {
    question: 'How do I submit my picture and signature for the Integrated School ID?',
    answer:
      'Integrated School students may submit their picture and signature through the Integrated School ID Submission Form linked on the Enrollment Procedure page on neu.edu.ph.',
    category: STUDENTS,
  },
  {
    question: 'How do I submit my picture and signature for my College ID?',
    answer:
      'College students may submit their picture and signature through the College ID Submission Form linked on the Enrollment Procedure page on neu.edu.ph.',
    category: STUDENTS,
  },
  {
    question: 'Where is New Era University located?',
    answer: 'New Era University is located at #9 Central Avenue, New Era, Quezon City, 1107.',
    category: BOTH,
  },
  {
    question: 'How can I contact New Era University?',
    answer:
      'You may reach New Era University through its trunkline (02) 8981-4221, by email at info@neu.edu.ph, or through its website neu.edu.ph.',
    category: BOTH,
  },
  {
    question: 'What are the campuses of New Era University?',
    answer: 'New Era University has four campuses: Quezon City (Main), Pampanga, Lipa, and General Santos.',
    category: BOTH,
  },
  {
    question: 'What online resources are available for students?',
    answer:
      'Students can use the online resources of New Era University: NEUVLE, NEU Automate, Library Resources, and Research, available through the NEU website.',
    category: STUDENTS,
  },
  {
    question: 'Where is the Admission Office located?',
    answer:
      'The Admission Office is located at the 2nd floor lobby of the Main Building.',
    category: VISITORS,
    office: 'Admissions Office',
  },
  {
    question: "Where is the College of Engineering and Architecture (CEA) Dean's Office located?",
    answer:
      "The CEA Dean's Office is located at Room M123 on the 1st Floor of the Main Building.",
    category: STUDENTS,
    office: 'College of Engineering and Architecture (CEA)',
  },
  {
    question: "Where is the College of Communication (COC) Dean's Office located?",
    answer:
      "The COC Dean's Office is located at Room M128 on the 1st Floor of the Main Building.",
    category: STUDENTS,
    office: 'College of Communication (COC)',
  },
  {
    question: 'Where is the Guidance and Counseling Center (GCC) located?',
    answer:
      'The Guidance and Counseling Center is located at Room M214 on the 2nd Floor of the Main Building.',
    category: STUDENTS,
    office: 'Guidance and Counseling Center (GCC)',
  },
  {
    question: 'Where is the NSTP Office located?',
    answer:
      'The National Service Training Program (NSTP) Office is located at Room 201 on the 2nd Floor of the Main Building.',
    category: STUDENTS,
    office: 'NSTP Office',
  },
  {
    question: "Where is the College of Arts and Sciences (CAS) Dean's Office located?",
    answer:
      "The CAS Dean's Office is located at Room M325 on the 3rd Floor of the Main Building.",
    category: STUDENTS,
    office: 'College of Arts and Sciences (CAS)',
  },
  {
    question: 'Where can I inquire about Juris Doctor (Law) or general academic matters in the Main Building?',
    answer:
      'You can visit Room M303 on the 3rd Floor of the Main Building for academic inquiries, including Juris Doctor (Law) (inquiries@neu.edu.ph / (02) 8981-4221).',
    category: BOTH,
    office: 'Academic Inquiries',
  },
  {
    question: 'Where is the Office of Student Affairs and Services (OSAS) located?',
    answer:
      'The Office of Student Affairs and Services is located at Room 434 on the 4th Floor of the Main Building.',
    category: STUDENTS,
    office: 'Office of Student Affairs and Services (OSAS)',
  },
  {
    question: 'Where is the Central Student Council (CSC) Office located?',
    answer:
      'The Central Student Council Office is located at Room M434 on the 4th Floor of the Main Building.',
    category: STUDENTS,
    office: 'Central Student Council (CSC)',
  },
  {
    question: "Where is the College of Informatics and Computing Studies (CICS) Dean's Office located?",
    answer:
      "The CICS Dean's Office is located at Room M415 on the 4th Floor of the Main Building.",
    category: STUDENTS,
    office: 'College of Informatics and Computing Studies (CICS)',
  },
  {
    question: "Where is the College of Criminology (CCR) Dean's Office located?",
    answer:
      "The CCR Dean's Office is located at Room M418 on the 4th Floor of the Main Building.",
    category: STUDENTS,
    office: 'College of Criminology (CCR)',
  },
  {
    question: "Where is the College of Education (CED) Dean's Office located?",
    answer:
      "The CED Dean's Office is located at Room B421 on the 4th Floor of the Integrated School Building B.",
    category: STUDENTS,
    office: 'College of Education (CED)',
  },
  {
    question: "Where is the College of Music (COM) Dean's Office located?",
    answer:
      "The COM Dean's Office is located at Room B437 on the 4th Floor of the Integrated School Building B.",
    category: STUDENTS,
    office: 'College of Music (COM)',
  },
  {
    question: 'Where is the School of Graduate Studies (SGS) Office located?',
    answer:
      'The School of Graduate Studies Office is located at Room B449 (and Room B410 for Graduate Studies inquiries) on the 4th Floor of the Integrated School Building B. (graduatestudies@neu.edu.ph).',
    category: STUDENTS,
    office: 'School of Graduate Studies (SGS)',
  },
  {
    question: 'Where are the laboratory rooms located in the Main Building?',
    answer:
      'Science and academic laboratory rooms—including the Physics Lab near Room 232A—are located on the 2nd Floor of the Main Building along the inner court wings. For specific class laboratory room assignments, check your Certificate of Matriculation (COM) or inquire at your respective College Dean\'s Office.',
    category: STUDENTS,
    office: 'Science & Academic Laboratories',
  },
  {
    question: 'Where are the Computer Laboratories located?',
    answer:
      'Computer Laboratories are located in the Main Building (such as the 2nd and 4th Floor instructional wings, near the College of Informatics and Computing Studies at Room M415). Check your class schedule on your COM or ask the CICS Dean\'s Office (Room M415) for your assigned lab room.',
    category: STUDENTS,
    office: 'Computer Laboratories',
  },
  {
    question:
      'What services are offered at the Guidance and Counseling Center (GCC), and how can I schedule a session?',
    answer:
      'Located at Room M214 on the 2nd Floor of the Main Building, the Guidance and Counseling Center provides academic counseling, career guidance, personal counseling, and student testing services. You can walk in or reach them at guidance@neu.edu.ph / +63 977 614 3676.',
    category: STUDENTS,
    office: 'Guidance and Counseling Center (GCC)',
  },
  {
    question: 'Where is the Auditing Office located?',
    answer:
      'The Internal Audit / Auditing Office is located in the administrative section of the Main Building (near the Cashier and Accounting offices on the 2nd Floor, Rooms M230–M231). You may inquire at the Main Building Lobby or Accounting Staff desk for assistance.',
    category: STUDENTS,
    office: 'Internal Audit / Auditing Office',
  },
  {
    question: 'Where is the University Hall located?',
    answer:
      'The University Hall is located within the New Era University Main Campus complex, accessible from the Main Building grounds. For event venues inside the Main Building itself, the Stage and Multi-Purpose Areas are located on the 4th Floor.',
    category: BOTH,
    office: 'University Hall / Auditorium',
  },
  {
    question: 'Where is the Basketball Court located?',
    answer:
      'The Basketball Court is located on the 4th Floor of the Main Building in the NEU Gymnasium area. The adjacent 4th-floor CR/restroom is also available nearby.',
    category: STUDENTS,
    office: 'Campus Sports Facilities',
  },
  {
    question: 'Where is the CR/restroom next to the Basketball Court?',
    answer:
      'The CR/restroom next to the Basketball Court is on the 4th Floor of the Main Building, beside the NEU Gymnasium court area.',
    category: STUDENTS,
    office: 'Campus Sports Facilities',
  },
  {
    question: 'Where is the Badminton Court located?',
    answer:
      'The Badminton Court is located at the NEU Gymnasium / Multi-Purpose Sports Complex within the campus grounds. Check with the Physical Education (PE) department or OSD Office (Room M430, 4th Floor) for court schedules and reservations.',
    category: STUDENTS,
    office: 'Campus Sports Facilities',
  },
  {
    question: 'Where is the Accounting Office located?',
    answer:
      'The Accounting Office is located at Room M228 on the 2nd Floor of the Main Building.',
    category: STUDENTS,
    office: 'Accounting Office',
  },
  {
    question: 'Where is the Digital Infrastructure & Service Department (DISD) located?',
    answer:
      'The Digital Infrastructure & Service Department (DISD) is located at Room 120 on the 1st floor of the Main Building.',
    category: STUDENTS,
    office: 'Digital Infrastructure & Service Department (DISD)',
  },
  {
    question: 'Where is the College Registrar located?',
    answer:
      'The College Registrar is located at the 2nd floor lobby of the Main Building.',
    category: STUDENTS,
    office: 'College Registrar',
  },
  {
    question: 'Where is the College Registrar Record Section located?',
    answer:
      'The College Registrar Record Section is located at Room M216 on the 2nd Floor of the Main Building.',
    category: STUDENTS,
    office: 'College Registrar Record Section',
  },
  {
    question: "Where is the Safety Officers' Office located?",
    answer:
      "The Safety Officers' Office is located on the Ground Floor, main entrance corridor of the Main Building.",
    category: STUDENTS,
    office: "Safety Officers' Office",
  },
  {
    question: 'Where is the Building Admin Office located?',
    answer: 'The Building Admin Office is located on the Ground Floor, left wing of the Main Building.',
    category: STUDENTS,
    office: 'Building Admin Office',
  },
  {
    question: 'Where is the Property Office located?',
    answer: 'The Property Office is located on the Ground Floor, left wing of the Main Building.',
    category: STUDENTS,
    office: 'Property Office',
  },
  {
    question: 'Where is the Quadrangle located?',
    answer: 'The Quadrangle is located on the Ground Floor of the Main Building.',
    category: BOTH,
  },
  {
    question: 'Where is the Elevator located in the Main Building?',
    answer: 'The Elevator is located on every floor of the Main Building, near the center lobby area.',
    category: BOTH,
  },
  {
    question: 'Where is the College of Engineering Faculty Office located?',
    answer:
      'The College of Engineering Faculty Office is located on the Ground Floor, upper-right section of the Main Building.',
    category: STUDENTS,
    office: 'College of Engineering Faculty Office',
  },
  {
    question: "Where is the College of Engineering Coordinators' Room located?",
    answer:
      "The College of Engineering Coordinators' Room is located on the Ground Floor, inner wing of the Main Building.",
    category: STUDENTS,
    office: "College of Engineering Coordinators' Room",
  },
  {
    question: 'Where is the NEU Multi-purpose Hall located?',
    answer: 'The NEU Multi-purpose Hall is located on the 2nd Floor, far-left end of the Main Building.',
    category: STUDENTS,
    office: 'NEU Multi-purpose Hall',
  },
  {
    question: 'Where is the College of Nursing Faculty located?',
    answer: 'The College of Nursing Faculty is located on the 2nd Floor, right wing (inner section) of the Main Building.',
    category: STUDENTS,
    office: 'College of Nursing Faculty',
  },
  {
    question: 'Where is the Physical Education Department located?',
    answer: 'The Physical Education (PE) Department is located on the 3rd Floor, far-left upper corner of the Main Building.',
    category: STUDENTS,
    office: 'Physical Education Department',
  },
  {
    question: 'Where is the Sports Department located?',
    answer: 'The Sports Department is located on the 3rd Floor, far-left lower corner of the Main Building.',
    category: STUDENTS,
    office: 'Sports Department',
  },
  {
    question: 'Where is the Photo Studio located?',
    answer: 'The Photo Studio is located on the 3rd Floor, upper-right hallway of the Main Building.',
    category: STUDENTS,
    office: 'Photo Studio',
  },
  {
    question: "Where is the University Secretary's Office located?",
    answer: "The University Secretary's Office is located on the 3rd Floor, lower-right hallway of the Main Building.",
    category: STUDENTS,
    office: 'University Secretary',
  },
  {
    question: "Where is the College of Arts and Sciences (CAS) Coordinator's Office located?",
    answer: "The CAS Coordinator's Office is located on the 3rd Floor, lower-right hallway of the Main Building, next to the CAS Dean's Office.",
    category: STUDENTS,
    office: "CAS Coordinator's Office",
  },
  {
    question: 'Where is the NEU Gymnasium located?',
    answer: 'The NEU Gymnasium is located on the 4th Floor, far-left end of the Main Building.',
    category: BOTH,
    office: 'Campus Sports Facilities',
  },
  {
    question: 'Where is the Center for Community Extension and Linkages Office located?',
    answer: 'The Center for Community Extension and Linkages (CCEL) Office is located on the 4th Floor, upper-left hallway of the Main Building.',
    category: STUDENTS,
    office: 'Center for Community Extension and Linkages Office',
  },
  {
    question: 'Where is the College of Criminology Office located?',
    answer: "The College of Criminology Office is located on the 4th Floor, upper-right hallway of the Main Building, beside the CCR Dean's Office.",
    category: STUDENTS,
    office: 'College of Criminology Office',
  },
]

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const publish = args.includes('--publish')

// The staff console enforces the same limits (question <= 255, category
// <= 100); fail loudly here instead of half-seeding.
for (const faq of FAQS) {
  if (!faq.question.trim() || faq.question.length > 255) {
    throw new Error(`Seed FAQ question is empty or over 255 chars: ${faq.question}`)
  }
  if (!faq.answer.trim()) throw new Error(`Seed FAQ has an empty answer: ${faq.question}`)
  // Staff instruction: answers must not carry office hours (the office
  // record's hours column is the place for those, edited in the console).
  if (/\b\d{1,2}:\d{2}\s*(AM|PM)\b/i.test(faq.answer) || /open Monday/i.test(faq.answer)) {
    throw new Error(`Seed FAQ answer must not contain office hours: ${faq.question}`)
  }
  if (faq.category.length > 100) throw new Error(`Seed FAQ category is over 100 chars: ${faq.category}`)
  if (faq.office && !OFFICES.some((office) => office.name === faq.office)) {
    throw new Error(`Seed FAQ references an unknown office: ${faq.office}`)
  }
}

if (dryRun) {
  console.log(`Dry run: would ensure ${OFFICES.length} offices and ${FAQS.length} FAQs${publish ? ' and publish them' : ''}.\n`)
  for (const office of OFFICES) {
    console.log(`  office  ${office.name} — ${office.room}, ${office.building} (hours: ${office.hours})`)
  }
  console.log('')
  for (const faq of FAQS) {
    console.log(`  FAQ     [${faq.category}] ${faq.question}${faq.office ? ` -> ${faq.office}` : ''}`)
  }
  process.exit(0)
}

const { db } = await import('../server/db/index.js')
const { offices, faqEntries } = await import('../server/db/tables/app.js')
const { eq } = await import('drizzle-orm')
const { ensureAudio } = publish ? await import('../server/faqAudio.js') : { ensureAudio: null }

const officeIds = new Map<string, number>()
let officesCreated = 0

for (const office of OFFICES) {
  const [existing] = await db.select().from(offices).where(eq(offices.name, office.name))
  if (existing) {
    officeIds.set(office.name, existing.id)
    continue
  }
  const [created] = await db.insert(offices).values(office).returning()
  officeIds.set(office.name, created.id)
  officesCreated++
  console.log(`Created office #${created.id} ${office.name} (${office.room}, ${office.building})`)
}

let faqsCreated = 0
let faqsSkipped = 0
let faqsPublished = 0
let faqsPublishFailed = 0

for (const faq of FAQS) {
  const [existing] = await db.select().from(faqEntries).where(eq(faqEntries.question, faq.question))
  let row = existing ?? null

  if (row) {
    faqsSkipped++
    console.log(`Skipped (exists) #${row.id} ${faq.question}`)
  } else {
    const [created] = await db
      .insert(faqEntries)
      .values({
        question: faq.question,
        answer: faq.answer,
        category: faq.category,
        officeId: faq.office ? officeIds.get(faq.office)! : null,
        status: false,
      })
      .returning()
    row = created
    faqsCreated++
    console.log(`Created draft #${row.id} [${faq.category}] ${faq.question}`)
  }

  if (publish && ensureAudio && !row.status) {
    try {
      await ensureAudio(row.id, row.answer)
      await db.update(faqEntries).set({ status: true }).where(eq(faqEntries.id, row.id))
      faqsPublished++
      console.log(`Published #${row.id} (audio generated)`)
    } catch (error) {
      faqsPublishFailed++
      console.error(
        `Could not publish #${row.id} (${error instanceof Error ? error.message : error}); left as draft.`,
      )
    }
  }
}

console.log(
  `\nDone: ${officesCreated} offices created, ${faqsCreated} FAQs created (${faqsSkipped} already existed)` +
    (publish ? `, ${faqsPublished} published, ${faqsPublishFailed} left as drafts.` : '.'),
)
if (!publish) {
  console.log('FAQs are drafts. Review them in the staff console and press Publish (this generates the spoken audio),')
  console.log('or re-run with --publish on a machine that has the Cloudflare/Vercel Blob env vars set.')
  console.log('Reminder: fill in the real office hours for the seeded offices in Offices.')
}
