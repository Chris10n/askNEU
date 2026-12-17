import {
  DISPLAY_CODES,
  FLOOR_EXTRAS,
  FLOOR_META,
  ROOM_NAMES,
  ROOMS,
  type FloorKey,
} from '../src/floorMap.js'

// Verifies the schematic map against the Main Building room directory
// transcribed from the four uploaded floor-plan SVGs (MB GRD/2ND/3RD/
// 4TH FLR): every directory room number must exist on the map for that
// floor, and every directory named office must be labeled somewhere on
// its floor. Map-only extras (split-room fragments, glyph-labeled
// restrooms with no room ID) are reported separately for review.

const DIRECTORY: Record<FloorKey, { numbers: string[]; named: string[] }> = {
  grd: {
    numbers: [
      'M101', 'M102', 'M103', 'M104', 'M105', 'M106', 'M107', 'M108', 'M109', 'M110',
      'M111', 'M112', 'M113', 'M114', 'M115', 'M116', 'M117', 'M118', 'M119', 'M120',
      'M121', 'M122', 'M123', 'M124', 'M125', 'M128', 'M131', 'M132', 'M133', 'M134',
    ],
    named: [
      'Canteen', 'DISD', 'Comms', 'Elevator',
      'Building Admin Office', 'Property Office', "Safety Officers' Office",
      'College of Engineering Faculty Office', "College of Engineering Coordinators' Room",
      'Office of the Student Discipline', "College of Engineering Dean's Office",
    ],
  },
  '2f': {
    numbers: [
      'M201', 'M202', 'M203', 'M204', 'M205', 'M206', 'M207A', 'M207B', 'M208', 'M209A-B',
      'M210', 'M211', 'M212', 'M213', 'M214', 'M215', 'M216', 'M217', 'M218', 'M219',
      'M220', 'M221', 'M226', 'M227', 'M228', 'M229', 'M230', 'M231',
    ],
    named: [
      'Admission', 'College Clinic', 'Guidance and Counseling Center',
      "Guidance Director's Office", 'Auditing Office', "Registrar's Office", 'Elevator',
      'NEU Multi-purpose Hall', 'College of Nursing Faculty',
    ],
  },
  '3f': {
    numbers: [
      'M201', 'M202', 'M203', 'M204', 'M205', 'M206', 'M207A', 'M207B', 'M208', 'M209A-B',
      'M210', 'M211', 'M212', 'M213', 'M214', 'M215', 'M216', 'M217', 'M218', 'M219',
      'M220', 'M221', 'M226', 'M227', 'M228', 'M229', 'M230', 'M231',
    ],
    named: [
      'Human Resources Department', "University Minister's Office",
      'Vice President for Administration', "University President's Office", 'Elevator',
      'Physical Education Department', 'Sports Department', 'Photo Studio',
      'University Secretary', "CAS Coordinator's Office",
    ],
  },
  '4f': {
    numbers: [
      'M201', 'M202', 'M203', 'M204', 'M205', 'M206', 'M207A', 'M207B', 'M208', 'M209A-B',
      'M210', 'M211', 'M212', 'M213', 'M214', 'M215', 'M216', 'M217', 'M218', 'M219',
      'M220', 'M221', 'M226', 'M227', 'M228', 'M229', 'M230', 'M231',
    ],
    named: [
      'Vice President of Student Affairs', 'College of Informatics and Computing Studies',
      'Vice President for Academic Affairs', 'Elevator',
      'NEU Gymnasium', 'CCEL Office', 'College of Criminology Office',
    ],
  },
}

// Normalize both sides: "&" vs "-" in M209A-B, and the uncertain "M208 ?"
// path id counts as the M208 room for presence purposes.
const norm = (id: string) => id.replace(/\s*\?$/, '').replace('&', '-').toUpperCase()

let failures = 0
for (const fl of Object.keys(FLOOR_META) as FloorKey[]) {
  const dir = DIRECTORY[fl]
  const roomKeys = Object.keys(ROOMS[fl])
  const normKeys = new Map<string, string[]>()
  for (const k of roomKeys) {
    const n = norm(k)
    normKeys.set(n, [...(normKeys.get(n) ?? []), k])
  }

  const missing = dir.numbers.filter((n) => !normKeys.has(norm(n)))
  const extraNumbers = roomKeys.filter((k) => /^M\d/.test(k) && !dir.numbers.some((n) => norm(n) === norm(k)))
  console.log(`\n== ${fl.toUpperCase()} (directory ${dir.numbers.length} numbers)`)
  console.log(`  missing from map: ${missing.length ? missing.join(', ') : 'none'}`)
  if (missing.length) failures += missing.length
  console.log(`  map numbered keys not in directory: ${extraNumbers.length ? extraNumbers.join(', ') : 'none'}`)
  const dupIds = [...normKeys.entries()].filter(([, ks]) => ks.length > 1)
  if (dupIds.length) {
    console.log(`  duplicate normalized ids: ${dupIds.map(([n, ks]) => `${n} (${ks.join(' + ')})`).join('; ')}`)
  }

  // Named offices: some keyword must appear in a rendered label,
  // subtitle, or extra label on this floor.
  const haystacks = [
    ...roomKeys.map((id) => DISPLAY_CODES[fl]?.[id] ?? id),
    ...Object.values(ROOM_NAMES[fl] ?? {}),
    ...FLOOR_EXTRAS[fl].flatMap((e) => [e.id, e.label.replace(/\n/g, ' ')]),
    ...(fl === 'grd' ? [] : []),
  ].map((s) => s.toLowerCase())
  const elevatorHay = haystacks.some((s) => s.includes('elevator'))
  for (const name of dir.named) {
    if (name === 'Elevator') {
      if (!elevatorHay) { failures++; console.log(`  NAMED MISSING: Elevator`) }
      continue
    }
    const keys = name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && w !== 'office' && w !== 'the')
    // Also accept the office acronym (e.g. CICS for College of
    // Informatics and Computing Studies) appearing in a label/subtitle.
    const acronym = name
      .split(/[^A-Za-z]+/)
      .filter((w) => w && !['of', 'the', 'and', 'for'].includes(w.toLowerCase()))
      .map((w) => w[0])
      .join('')
      .toLowerCase()
    const found =
      keys.some((k) => haystacks.some((h) => h.includes(k))) ||
      (acronym.length >= 2 && haystacks.some((h) => h.includes(acronym)))
    console.log(`  named "${name}": ${found ? 'present' : 'MISSING'}`)
    if (!found) failures++
  }

  // The M112 identifier must not render as a room on upper floors.
  if (fl !== 'grd') {
    const m112 = haystacks.filter((h) => /(^|\s)m112(\s|$)/.test(h))
    console.log(`  upper-floor M112 labels: ${m112.length ? m112.join(', ') : 'none (correct)'}`)
    if (m112.length) failures += m112.length
  }
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL DIRECTORY CHECKS PASS')
