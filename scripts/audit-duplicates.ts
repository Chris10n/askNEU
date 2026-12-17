import { readFileSync } from 'node:fs'
import {
  DISPLAY_CODES,
  FLOOR_EXTRAS,
  FLOOR_META,
  ROOMS,
  findMapDestination,
  type BBox,
  type FloorKey,
} from '../src/floorMap.js'

// Duplicate audit, three levels:
//  1) Exact duplicate FAQ questions in the seed set.
//  2) Distinct FAQs sharing one map destination (floor+block/pin).
//  3) Duplicate rendered labels and double-drawn blocks on each floor
//     (comfort-room "CR" labels repeat by design and are excluded).

const seed = readFileSync(new URL('./seed-faqs.ts', import.meta.url), 'utf8')
const dataOnly = seed.split('\nconst args')[0]

const questions = [...dataOnly.matchAll(/question:\s*'([^']+)'|question:\s*"([^"]+)"/g)].map(
  (m) => (m[1] ?? m[2]).replace(/\\'/g, "'").trim(),
)
const normQ = (q: string) => q.toLowerCase().replace(/\s+/g, ' ').trim()
const seenQ = new Map<string, number>()
for (const q of questions) seenQ.set(normQ(q), (seenQ.get(normQ(q)) ?? 0) + 1)
const dupQs = [...seenQ.entries()].filter(([, n]) => n > 1)
console.log(`FAQs parsed: ${questions.length}; exact duplicate questions: ${dupQs.length ? dupQs.map(([q, n]) => `${n}x "${q}"`).join(', ') : 'none'}`)

// --- shared destinations -------------------------------------------------
// Rebuild office/question/answer triples from the audit-map-coverage
// cases is heavy; instead group by NAMED destination targets reached
// from every office name in the seed OFFICES table.
const officeNames = [...dataOnly.matchAll(/name:\s*(?:'([^']+)'|"([^"]+)")/g)].map((m) => m[1] ?? m[2])
const officeRooms = [...dataOnly.matchAll(/room:\s*'([^']+)'/g)].map((m) => m[1])
const byTarget = new Map<string, string[]>()
officeNames.forEach((name, i) => {
  const d = findMapDestination({ officeName: name, officeRoom: officeRooms[i] })
  if (!d) return
  const key = `${d.floor}:${d.pathId ?? (d.pin ? d.pin.join(',') : d.bbox?.join(',') ?? d.label)}`
  byTarget.set(key, [...(byTarget.get(key) ?? []), `${name} (${officeRooms[i]})`])
})
console.log('\nShared destinations (multiple offices -> same block/pin):')
let shared = 0
for (const [key, names] of byTarget) {
  if (names.length > 1) {
    shared++
    console.log(`  ${key} <- ${names.join(' | ')}`)
  }
}
if (!shared) console.log('  none')

// --- rendered label duplicates per floor --------------------------------
console.log('\nDuplicate rendered labels per floor (CR excluded):')
let labelDups = 0
for (const fl of Object.keys(FLOOR_META) as FloorKey[]) {
  const labels = new Map<string, string[]>()
  const push = (label: string, src: string) => {
    if (label === 'CR') return
    labels.set(label, [...(labels.get(label) ?? []), src])
  }
  for (const id of Object.keys(ROOMS[fl])) {
    push(DISPLAY_CODES[fl]?.[id] ?? (id === 'M208 ?' ? 'M208 N' : id.replace(/\s*\?$/, '')), `room ${id}`)
  }
  for (const e of FLOOR_EXTRAS[fl]) push(e.label, `extra ${e.id}`)
  for (const [label, srcs] of labels) {
    if (srcs.length > 1) {
      labelDups++
      console.log(`  ${fl}: "${label}" x${srcs.length} (${srcs.join(', ')})`)
    }
  }
}
if (!labelDups) console.log('  none')

// --- double-drawn blocks: extra bbox mostly covered by a room bbox ------
console.log('\nExtras mostly overlapping a room block (>60% of extra area):')
let overlaps = 0
const area = (b: BBox) => Math.max(1, (b[2] - b[0]) * (b[3] - b[1]))
for (const fl of Object.keys(FLOOR_META) as FloorKey[]) {
  const roomEntries = Object.entries(ROOMS[fl])
  for (const e of FLOOR_EXTRAS[fl]) {
    const ea = area(e.bbox)
    let best = 0
    let bestId = ''
    for (const [id, r] of roomEntries) {
      const ix = Math.max(0, Math.min(e.bbox[2], r.bbox[2]) - Math.max(e.bbox[0], r.bbox[0]))
      const iy = Math.max(0, Math.min(e.bbox[3], r.bbox[3]) - Math.max(e.bbox[1], r.bbox[1]))
      const f = (ix * iy) / ea
      if (f > best) { best = f; bestId = id }
    }
    if (best > 0.6) {
      overlaps++
      console.log(`  ${fl}: extra "${e.id}" (${e.label}) overlaps room ${bestId} by ${Math.round(best * 100)}%`)
    }
  }
}
if (!overlaps) console.log('  none')
console.log(`\nSummary: dupQuestions=${dupQs.length} sharedDestinationGroups=${shared} dupLabels=${labelDups} doubleDrawnExtras=${overlaps}`)
