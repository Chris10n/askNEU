import { readFileSync } from 'node:fs'
import { DISPLAY_CODES, ROOMS, FLOOR_EXTRAS, FLOOR_META, findMapDestination, type FloorKey } from '../src/floorMap.js'

// Deep audit: every room code / room-ish token mentioned anywhere in the
// seed FAQs (office records, questions and answers, incl. secondary
// mentions like "Physics Lab near Room 232A" or "M201 to M202") must
// correspond to a block that exists on a Main Building floor map:
// either a numbered room in ROOMS (via the 3F/4F->2F path-id reuse),
// a FLOOR_EXTRAS block, or a NAMED alias destination.

const seed = readFileSync(new URL('./seed-faqs.ts', import.meta.url), 'utf8')
  // Only the OFFICES/FAQS data counts: stop before the script's own
  // validation code (its `> 255` / `> 100` limits are not room codes).
  .split('\nconst args')[0]
  // Drop comment lines and phone numbers so form/phone digits
  // (F-138, +63 977 614 3676…) are not mistaken for room codes.
  .split('\n')
  .filter((l) => !l.trim().startsWith('//'))
  .join('\n')
  .replace(/\+63[\d\s()\-]+/g, ' ')
  .replace(/\(\d{2}\)\s*\d{4}-\d{4}/g, ' ')

// Collect codes with a snippet of context.
const codeRe = /(?<![\dA-Za-z-])(?:[MB]\d{3}[A-Z]?|\d{3}[A-Z]?)(?![\dA-Za-z])/g
const contexts = new Map<string, string[]>()
for (const line of seed.split('\n')) {
  for (const m of line.matchAll(codeRe)) {
    const code = m[0].toUpperCase()
    const arr = contexts.get(code) ?? []
    if (arr.length < 2) arr.push(line.trim().slice(0, 110))
    contexts.set(code, arr)
  }
}

const floors = Object.keys(FLOOR_META) as FloorKey[]

function blockFor(code: string): string[] {
  const hits: string[] = []
  const digits = code.replace(/\D/g, '')
  const letter = code.match(/[A-Z]$/) && !/^M\d/.test(code) ? '' : code.slice(-1) && /[A-Z]$/.test(code) ? code.slice(-1) : ''
  for (const fl of floors) {
    // Exact room key (e.g. M106 on grd, M228 on 2f)
    if (ROOMS[fl][code]) hits.push(`${fl}:ROOM ${code}`)
    // Display-code alias via LAST TWO digits (3F/4F files reuse 2F ids,
    // and bare codes like 201 mean M201 on that floor)
    if (digits.length === 3) {
      const base = `M${FLOOR_META[fl].idDigit}${digits.slice(-2)}`
      if (ROOMS[fl][base]) hits.push(`${fl}:ROOM ${base} (shown as ${base})`)
      if (letter && letter !== 'M' && ROOMS[fl][base + letter]) hits.push(`${fl}:ROOM ${base + letter}`)
    }
    // Staff display code for a 3F/4F path-id block (M226 shown as M325…)
    if (Object.values(DISPLAY_CODES[fl] ?? {}).includes(code)) hits.push(`${fl}:DISPLAY ${code}`)
    // Named extra block whose label/id carries the code or its office
    for (const e of FLOOR_EXTRAS[fl]) {
      if (e.id.toUpperCase().includes(code) || e.label.toUpperCase().includes(code)) hits.push(`${fl}:EXTRA ${e.id}`)
    }
  }
  return hits
}

// Codes that only make sense in Integrated School Building B.
const buildingB = (code: string) => /^B\d{3}$/.test(code)

let gaps = 0
for (const code of [...contexts.keys()].sort()) {
  const isB = buildingB(code)
  const dest = findMapDestination({
    question: `Where is ${code} located?`,
    answerText: contexts.get(code)!.join(' '),
  })
  const blocks = blockFor(code)
  const status = isB ? 'BUILDING-B' : blocks.length || dest ? 'OK' : 'GAP'
  if (status === 'GAP') gaps++
  console.log(
    `${status.padEnd(11)} ${code.padEnd(6)} namedDest=${dest ? `${dest.floor}/${dest.pathId ?? dest.pin?.join(',') ?? dest.label}` : '-'} blocks=[${blocks.join('; ') || '-'}]`,
  )
  for (const c of contexts.get(code)!) console.log(`             ctx: ${c}`)
}
console.log(gaps ? `\n${gaps} Main Building code(s) with NO block/destination on any map` : '\nNo Main Building gaps (Building B codes listed separately)')
