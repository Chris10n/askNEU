import { findMapDestination, computeRoute, ROOMS, FLOOR_EXTRAS, FLOOR_META, type FloorKey } from '../src/floorMap.js'

// Audit: every seed FAQ (office-linked or location question) against
// findMapDestination, exactly as TvScreen calls it (officeName, officeRoom,
// question/title, answerText). Temporary dev audit - delete after use or
// keep as a regression check.
const cases: { q: string; a: string; office?: string; room?: string; expectMap: boolean; floor?: string; note: string }[] = [
  { q: 'Where is the University Clinic located?', a: 'The University (College) Clinic is located at Room M235 on the 2nd Floor of the Main Building.', office: 'University Clinic', room: 'M235, 2nd Floor', expectMap: true, note: 'Clinic' },
  { q: 'Where is the Multimedia Office located?', a: 'The Multimedia Office is located at the 3rd Floor of the Main Building.', office: 'Multimedia Office', room: '3rd Floor', expectMap: true, note: 'Multimedia' },
  { q: 'Where is the OSD Office located?', a: 'The OSD Office is located at Room M430 on the 4th Floor of the Main Building.', office: 'OSD Office', room: 'M430, 4th Floor', expectMap: true, note: 'OSD' },
  { q: 'Where is the Cashier in the Main Building?', a: 'The Cashier is located on the 2nd Floor, Room 202 (M201–M202) of the Main Building.', office: 'Cashier', room: '202 (M201–M202), 2nd Floor', expectMap: true, note: 'Cashier' },
  { q: 'What are the payment options available?', a: 'You may head over to the Payment of Fees page to explore the different payment options accepted by NEU and learn more about the payment procedure to ensure a smooth transaction.', office: 'Cashier', room: '202 (M201–M202), 2nd Floor', expectMap: true, note: 'Payment options (office-linked to Cashier)' },
  { q: 'What are the general steps to enroll in school?', a: 'STEP 1: MEDICAL CONSULTATION (College Clinic - M235) STEP 3: PAYMENT OF FEES (Cashier - M201 to M202)', expectMap: true, note: 'Enrollment steps (Step 1 Clinic)' },
  { q: 'Where can I buy school supplies?', a: 'Visit the Temporary NEU Bookstore at Room 112 to check available school supplies.', office: 'NEU Bookstore', room: '112', expectMap: true, note: 'Bookstore' },
  { q: 'Where can I ask about university announcements?', a: 'Check the official NEU communication channels and campus announcement boards for updates.', expectMap: false, note: 'Announcements' },
  { q: 'Where is the Restroom?', a: 'The restrooms are located at the very far end of the building. All floors have restrooms available.', expectMap: true, floor: 'grd', note: 'Restroom generic' },
  { q: 'Where is the Restroom on the 2nd Floor?', a: 'The restrooms are located at the very far end of the building.', expectMap: true, floor: '2f', note: 'Restroom 2F' },
  { q: 'Where is the Restroom on the 3rd Floor?', a: 'The restrooms are located at the very far end of the building.', expectMap: true, floor: '3f', note: 'Restroom 3F' },
  { q: 'Where is the Restroom on the 4th Floor?', a: 'The restrooms are located at the very far end of the building.', expectMap: true, floor: '4f', note: 'Restroom 4F' },
  { q: 'What is the dress code for visitors entering the campus?', a: 'Visitors are expected to wear neat, modest attire.', expectMap: false, note: 'Dress code' },
  { q: 'What are the steps and requirements for Admission?', a: 'STEP 2: ADMISSION OFFICE - 2nd Floor Lobby', office: 'Admissions Office', room: '2nd Floor Lobby', expectMap: true, floor: '2f', note: 'Admission steps (office-linked)' },
  { q: 'How do I request an NEU institutional email?', a: 'If you do not have an NEU institutional email yet, please request one through the CSD Helpdesk via the Enrollment Procedure page on neu.edu.ph.', expectMap: false, note: 'Email' },
  { q: 'How do I submit my picture and signature for the Integrated School ID?', a: 'Integrated School students may submit their picture and signature through the Integrated School ID Submission Form linked on the Enrollment Procedure page on neu.edu.ph.', expectMap: false, note: 'IS ID' },
  { q: 'How do I submit my picture and signature for my College ID?', a: 'College students may submit their picture and signature through the College ID Submission Form linked on the Enrollment Procedure page on neu.edu.ph.', expectMap: false, note: 'College ID' },
  { q: 'Where is New Era University located?', a: 'New Era University is located at #9 Central Avenue, New Era, Quezon City, 1107.', expectMap: false, note: 'NEU address' },
  { q: 'How can I contact New Era University?', a: 'You may reach New Era University through its trunkline (02) 8981-4221, by email at info@neu.edu.ph, or through its website neu.edu.ph.', expectMap: false, note: 'Contact' },
  { q: 'What are the campuses of New Era University?', a: 'New Era University has four campuses: Quezon City (Main), Pampanga, Lipa, and General Santos.', expectMap: false, note: 'Campuses' },
  { q: 'What online resources are available for students?', a: 'Students can use the online resources of New Era University: NEUVLE, NEU Automate, Library Resources, and Research, available through the NEU website.', expectMap: false, note: 'Online resources' },
  { q: 'Where is the Admission Office located?', a: 'The Admission Office is located at the 2nd floor lobby of the Main Building.', office: 'Admissions Office', room: '2nd Floor Lobby', expectMap: true, floor: '2f', note: 'Admissions' },
  { q: "Where is the College of Engineering and Architecture (CEA) Dean's Office located?", a: 'The College of Engineering and Architecture (CEA) Deans Office is located at Room M123 on the 1st Floor of the Main Building.', office: 'College of Engineering and Architecture (CEA)', room: 'Room M123', expectMap: true, note: 'CEA' },
  { q: "Where is the College of Communication (COC) Dean's Office located?", a: 'The College of Communication (COC) Deans Office is located at Room M128 on the 1st Floor of the Main Building.', office: 'College of Communication (COC)', room: 'Room M128', expectMap: true, note: 'COC' },
  { q: 'Where is the Guidance and Counseling Center (GCC) located?', a: 'The Guidance and Counseling Center (GCC) is located at Room M214 on the 2nd Floor of the Main Building.', office: 'Guidance and Counseling Center (GCC)', room: 'Room M214', expectMap: true, note: 'GCC' },
  { q: 'Where is the NSTP Office located?', a: 'The National Service Training Program (NSTP) Office is located at Room 201 on the 2nd Floor of the Main Building.', office: 'NSTP Office', room: 'Room 201', expectMap: true, note: 'NSTP' },
  { q: "Where is the College of Arts and Sciences (CAS) Dean's Office located?", a: 'The College of Arts and Sciences (CAS) Deans Office is located at Room M325 on the 3rd Floor of the Main Building.', office: 'College of Arts and Sciences (CAS)', room: 'Room M325', expectMap: true, note: 'CAS' },
  { q: 'Where can I inquire about Juris Doctor (Law) or general academic matters in the Main Building?', a: 'You can visit Room M303 on the 3rd Floor of the Main Building for academic inquiries, including Juris Doctor (Law).', office: 'Academic Inquiries', room: 'Room M303', expectMap: true, note: 'Academic Inquiries' },
  { q: 'Where is the Office of Student Affairs and Services (OSAS) located?', a: 'The Office of Student Affairs and Services (OSAS) is located at Room 434 on the 4th Floor of the Main Building.', office: 'Office of Student Affairs and Services (OSAS)', room: 'Room 434', expectMap: true, note: 'OSAS' },
  { q: 'Where is the Central Student Council (CSC) Office located?', a: 'The Central Student Council (CSC) Office is located at Room M434 on the 4th Floor of the Main Building.', office: 'Central Student Council (CSC)', room: 'Room M434', expectMap: true, note: 'CSC' },
  { q: "Where is the College of Informatics and Computing Studies (CICS) Dean's Office located?", a: 'The College of Informatics and Computing Studies (CICS) Deans Office is located at Room M415 on the 4th Floor of the Main Building.', office: 'College of Informatics and Computing Studies (CICS)', room: 'Room M415', expectMap: true, note: 'CICS' },
  { q: "Where is the College of Criminology (CCR) Dean's Office located?", a: 'The College of Criminology (CCR) Deans Office is located at Room M418 on the 4th Floor of the Main Building.', office: 'College of Criminology (CCR)', room: 'Room M418', expectMap: true, note: 'CCR' },
  { q: "Where is the College of Education (CED) Dean's Office located?", a: 'The College of Education (CED) Deans Office is located at Room B421 on the 4th Floor of the Integrated School Building B.', office: 'College of Education (CED)', room: 'Room B421', expectMap: false, note: 'CED Building B (not Main)' },
  { q: "Where is the College of Music (COM) Dean's Office located?", a: 'The College of Music (COM) Deans Office is located at Room B437 on the 4th Floor of the Integrated School Building B.', office: 'College of Music (COM)', room: 'Room B437', expectMap: false, note: 'COM Building B (not Main)' },
  { q: 'Where is the School of Graduate Studies (SGS) Office located?', a: 'The School of Graduate Studies (SGS) Office is located at Room B449 (and Room B410 for Graduate Studies inquiries) on the 4th Floor of the Integrated School Building B.', office: 'School of Graduate Studies (SGS)', room: 'Room B449 (and Room B410 for Graduate Studies inquiries)', expectMap: false, note: 'SGS Building B (not Main)' },
  { q: 'Where are the laboratory rooms located in the Main Building?', a: 'Science and academic laboratory rooms—including the Physics Lab near Room 232A—are located on the 2nd Floor of the Main Building along the inner court wings.', office: 'Science & Academic Laboratories', room: '2nd Floor', expectMap: true, note: 'Science Labs' },
  { q: 'Where is the Physics Lab located?', a: 'Science and academic laboratory rooms—including the Physics Lab near Room 232A—are located on the 2nd Floor of the Main Building along the inner court wings.', expectMap: true, floor: '2f', note: 'Physics Lab (232A mention)' },
  { q: 'Where is Room 232A?', a: 'The Physics Lab near Room 232A is located on the 2nd Floor of the Main Building.', expectMap: true, floor: '2f', note: 'Room 232A direct' },
  { q: 'Where are the Computer Laboratories located?', a: 'Computer Laboratories are located in the Main Building (such as the 2nd and 4th Floor instructional wings, near the College of Informatics and Computing Studies at Room M415).', office: 'Computer Laboratories', room: '2nd and 4th Floor', expectMap: true, note: 'Computer Labs' },
  { q: 'What services are offered at the Guidance and Counseling Center (GCC), and how can I schedule a session?', a: 'Located at Room M214 on the 2nd Floor of the Main Building, the Guidance and Counseling Center provides academic counseling.', office: 'Guidance and Counseling Center (GCC)', room: 'Room M214', expectMap: true, note: 'GCC services' },
  { q: 'Where is the Auditing Office located?', a: 'The Internal Audit / Auditing Office is located in the administrative section of the Main Building (near the Cashier and Accounting offices on the 2nd Floor, Rooms M230–M231).', office: 'Internal Audit / Auditing Office', room: 'M230–M231, 2nd Floor', expectMap: true, note: 'Auditing' },
  { q: 'Where is the University Hall located?', a: 'The University Hall is located within the New Era University Main Campus complex, accessible from the Main Building grounds. For event venues inside the Main Building itself, the Stage and Multi-Purpose Areas are located on the 4th Floor.', office: 'University Hall / Auditorium', room: '4th Floor (Stage and Multi-Purpose Areas)', expectMap: true, floor: '4f', note: 'University Hall' },
  { q: 'Where is the Basketball Court located?', a: 'The Basketball Court is located on the 4th Floor of the Main Building in the NEU Gymnasium area. The adjacent 4th-floor CR/restroom is also available nearby.', office: 'Campus Sports Facilities', room: '4th Floor, Basketball Court / NEU Gymnasium', expectMap: true, floor: '4f', note: 'Basketball' },
  { q: 'Where is the CR/restroom next to the Basketball Court?', a: 'The CR/restroom next to the Basketball Court is on the 4th Floor of the Main Building, beside the NEU Gymnasium court area.', office: 'Campus Sports Facilities', room: '4th Floor, Basketball Court / NEU Gymnasium', expectMap: true, floor: '4f', note: 'Basketball-adjacent CR' },
  { q: 'Where is the Badminton Court located?', a: 'The Badminton Court is located at the NEU Gymnasium / Multi-Purpose Sports Complex within the campus grounds. Check with the Physical Education (PE) department or OSD Office (Room M430, 4th Floor) for court schedules and reservations.', office: 'Campus Sports Facilities', room: 'NEU Gymnasium / Sports Complex', expectMap: true, note: 'Badminton' },
  { q: 'Where is the Accounting Office located?', a: 'The Accounting Office is located at Room M228 on the 2nd Floor of the Main Building.', office: 'Accounting Office', room: 'M228, 2nd Floor', expectMap: true, note: 'Accounting' },
  { q: 'Where is the Digital Infrastructure & Service Department (DISD) located?', a: 'The Digital Infrastructure & Service Department (DISD) is located at Room 120 on the 1st floor of the Main Building.', office: 'Digital Infrastructure & Service Department (DISD)', room: 'Room 120, 1st Floor', expectMap: true, note: 'DISD' },
  { q: 'Where is the College Registrar located?', a: 'The College Registrar is located at the 2nd floor lobby of the Main Building.', office: 'College Registrar', room: '2nd Floor Lobby', expectMap: true, note: 'Registrar' },
  { q: 'Where is the College Registrar Record Section located?', a: 'The College Registrar Record Section is located at Room M216 on the 2nd Floor of the Main Building.', office: 'College Registrar Record Section', room: 'M216, 2nd Floor', expectMap: true, note: 'Record Section' },
  { q: "Where is the Safety Officers' Office located?", a: "The Safety Officers' Office is located on the Ground Floor, main entrance corridor of the Main Building.", office: "Safety Officers' Office", room: 'Ground Floor, main entrance corridor', expectMap: true, floor: 'grd', note: 'Safety Officers' },
  { q: 'Where is the Building Admin Office located?', a: 'The Building Admin Office is located on the Ground Floor, left wing of the Main Building.', office: 'Building Admin Office', room: 'Ground Floor, left wing', expectMap: true, floor: 'grd', note: 'Building Admin' },
  { q: 'Where is the Property Office located?', a: 'The Property Office is located on the Ground Floor, left wing of the Main Building.', office: 'Property Office', room: 'Ground Floor, left wing', expectMap: true, floor: 'grd', note: 'Property Office' },
  { q: 'Where is the Quadrangle located?', a: 'The Quadrangle is located on the Ground Floor of the Main Building.', expectMap: true, floor: 'grd', note: 'Quadrangle' },
  { q: 'Where is the Elevator located in the Main Building?', a: 'The Elevator is located on every floor of the Main Building, near the center lobby area.', expectMap: true, floor: 'grd', note: 'Elevator generic' },
  { q: 'Where is the Elevator on the 3rd Floor?', a: 'The Elevator is located on every floor of the Main Building, near the center lobby area.', expectMap: true, floor: '3f', note: 'Elevator 3F' },
  { q: 'Where is the College of Engineering Faculty Office located?', a: 'The College of Engineering Faculty Office is located on the Ground Floor, upper-right section of the Main Building.', office: 'College of Engineering Faculty Office', room: 'Ground Floor, upper-right section', expectMap: true, floor: 'grd', note: 'CE Faculty Office' },
  { q: "Where is the College of Engineering Coordinators' Room located?", a: "The College of Engineering Coordinators' Room is located on the Ground Floor, inner wing of the Main Building.", office: "College of Engineering Coordinators' Room", room: 'Ground Floor, inner wing', expectMap: true, floor: 'grd', note: 'CE Coordinators Room' },
  { q: 'Where is the NEU Multi-purpose Hall located?', a: 'The NEU Multi-purpose Hall is located on the 2nd Floor, far-left end of the Main Building.', office: 'NEU Multi-purpose Hall', room: '2nd Floor, far-left end', expectMap: true, floor: '2f', note: 'Multi-purpose Hall' },
  { q: 'Where is the College of Nursing Faculty located?', a: 'The College of Nursing Faculty is located on the 2nd Floor, right wing (inner section) of the Main Building.', office: 'College of Nursing Faculty', room: '2nd Floor, right wing (inner section)', expectMap: true, floor: '2f', note: 'Nursing Faculty' },
  { q: 'Where is UHALL?', a: 'University Hall is on the 4th Floor of the Main Building.', office: 'UHALL', room: '4th Floor', expectMap: true, floor: '4f', note: 'UHALL alias' },
  { q: 'Where is DISD?', a: 'The Digital Infrastructure & Service Department (DISD) is located at Room 120 on the 1st Floor.', office: 'DISD', room: 'Room 120, 1st Floor', expectMap: true, floor: 'grd', note: 'DISD alias' },
  { q: 'Where is the Physical Education Department located?', a: 'The Physical Education Department is located on the 3rd Floor, far-left upper corner of the Main Building.', office: 'Physical Education Department', room: '3rd Floor, far-left upper corner', expectMap: true, floor: '3f', note: 'PE Department' },
  { q: 'Where is the Sports Department located?', a: 'The Sports Department is located on the 3rd Floor, far-left lower corner of the Main Building.', office: 'Sports Department', room: '3rd Floor, far-left lower corner', expectMap: true, floor: '3f', note: 'Sports Department' },
  { q: 'Where is the Photo Studio located?', a: 'The Photo Studio is located on the 3rd Floor, upper-right hallway of the Main Building.', office: 'Photo Studio', room: '3rd Floor, upper-right hallway', expectMap: true, floor: '3f', note: 'Photo Studio' },
  { q: "Where is the University Secretary's Office located?", a: "The University Secretary's Office is located on the 3rd Floor, lower-right hallway of the Main Building.", office: 'University Secretary', room: '3rd Floor, lower-right hallway', expectMap: true, floor: '3f', note: 'University Secretary' },
  { q: "Where is the College of Arts and Sciences (CAS) Coordinator's Office located?", a: "The CAS Coordinator's Office is located on the 3rd Floor, lower-right hallway of the Main Building, next to the CAS Dean's Office.", office: "CAS Coordinator's Office", room: '3rd Floor, lower-right hallway', expectMap: true, floor: '3f', note: 'CAS Coordinator' },
  { q: 'Where is the NEU Gymnasium located?', a: 'The NEU Gymnasium is located on the 4th Floor, far-left end of the Main Building.', office: 'Campus Sports Facilities', room: 'NEU Gymnasium / Sports Complex', expectMap: true, floor: '4f', note: 'NEU Gymnasium' },
  { q: 'Where is the Center for Community Extension and Linkages Office located?', a: 'The Center for Community Extension and Linkages Office is located on the 4th Floor, upper-left hallway of the Main Building.', office: 'Center for Community Extension and Linkages Office', room: '4th Floor, upper-left hallway', expectMap: true, floor: '4f', note: 'CCEL' },
  { q: 'Where is the College of Criminology Office located?', a: "The College of Criminology Office is located on the 4th Floor, upper-right hallway of the Main Building, beside the CCR Dean's Office.", office: 'College of Criminology Office', room: '4th Floor, upper-right hallway', expectMap: true, floor: '4f', note: 'Criminology Office' },
  { q: 'Where is the Male Restroom on the 2nd Floor?', a: 'The restrooms are located at the very far end of the building.', expectMap: true, floor: '2f', note: 'Male Restroom 2F (gender)' },
  { q: 'Where is the Female Restroom on the 3rd Floor?', a: 'The restrooms are located at the very far end of the building.', expectMap: true, floor: '3f', note: 'Female Restroom 3F (gender)' },
]

function pinInside(floor: FloorKey, pin: [number, number]) {
  const hits: string[] = []
  for (const [id, r] of Object.entries(ROOMS[floor])) {
    const [x0, y0, x1, y1] = r.bbox
    if (pin[0] >= x0 && pin[0] <= x1 && pin[1] >= y0 && pin[1] <= y1) hits.push('ROOM:' + id)
  }
  for (const e of FLOOR_EXTRAS[floor]) {
    const [x0, y0, x1, y1] = e.bbox
    if (pin[0] >= x0 && pin[0] <= x1 && pin[1] >= y0 && pin[1] <= y1) hits.push('EXTRA:' + e.id)
  }
  return hits
}

let fail = 0
for (const c of cases) {
  const d = findMapDestination({ officeName: c.office, officeRoom: c.room, question: c.q, answerText: c.a })
  const got = !!d
  const ok = got === c.expectMap && (!c.floor || d?.floor === c.floor)
  if (!ok) fail++
  let extra = ''
  if (d) {
    extra = ` -> ${FLOOR_META[d.floor].label} label="${d.label}" code=${d.roomCode ?? '-'} path=${d.pathId ?? '-'} pin=${d.pin ? d.pin.join(',') : '-'}`
    if (d.pin) extra += ` pinInside=[${pinInside(d.floor, d.pin).join(';') || 'none'}]`
    if (d.bbox) extra += ` bbox=${d.bbox.join(',')}`
    try {
      const r = computeRoute(d.floor, d.bbox ? { bbox: d.bbox } : { pin: d.pin! })
      extra += ` routePts=${r.points.length}`
    } catch (e) {
      extra += ` ROUTE-ERROR ${e instanceof Error ? e.message : e}`
      fail++
    }
  }
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${c.note}: expectMap=${c.expectMap} got=${got}${extra}`)
}

console.log('\n--- Rooms/extras rendered per floor (inside meta crop?) ---')
for (const fl of Object.keys(FLOOR_META) as FloorKey[]) {
  const [fx, fy, fw, fh] = FLOOR_META[fl].crop
  const outside = (b: number[]) => !(b[0] >= fx && b[2] <= fx + fw && b[1] >= fy && b[3] <= fy + fh)
  const badRooms = Object.entries(ROOMS[fl]).filter(([, r]) => outside(r.bbox)).map(([id]) => id)
  const badExtras = FLOOR_EXTRAS[fl].filter((e) => outside(e.bbox)).map((e) => e.id)
  console.log(fl, 'rooms=', Object.keys(ROOMS[fl]).length, 'outsideCrop=', badRooms.join(',') || '-', '| extras=', FLOOR_EXTRAS[fl].map((e) => e.id).join(','), 'outside=', badExtras.join(',') || '-')
  // huge bboxes (fragment paths spanning multiple areas)
  for (const [id, r] of Object.entries(ROOMS[fl])) {
    const w = r.bbox[2] - r.bbox[0], h = r.bbox[3] - r.bbox[1]
    if (w > 1600 || h > 1100) console.log(`   HUGE ${fl} ${id} bbox=${r.bbox.join(',')} w=${w} h=${h}`)
  }
}
console.log(fail ? `\n${fail} FAILURES` : '\nALL OK')
