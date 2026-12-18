import {
  CELL_H,
  CELL_W,
  FLOOR_EXTRAS,
  FLOOR_META,
  ROOMS,
  floorLayout,
  type BBox,
  type FloorKey,
} from '../src/floorMap.js'

// Audit: the schematic grid layout must give every room/extra block the
// same CELL_W x CELL_H size, perfectly aligned on the grid pitch, with
// no overlaps, a clear minimum gap between neighbours, and every box
// fully inside its floor crop (nothing sticking out of the layout).

let failures = 0
for (const fl of Object.keys(FLOOR_META) as FloorKey[]) {
  const meta = FLOOR_META[fl]
  const [fx, fy, fw, fh] = meta.crop
  const layout = floorLayout(fl)
  const entries = [...layout.entries()]
  const expected = Object.keys(ROOMS[fl]).length + FLOOR_EXTRAS[fl].length
  console.log(`\n== ${fl.toUpperCase()} boxes=${entries.length} (rooms+extras=${expected})`)
  if (entries.length !== expected) {
    failures++
    console.log(`  FAIL count ${entries.length} != ${expected}`)
  }
  let minGapX = Infinity
  let minGapY = Infinity
  for (const [key, b] of entries) {
    const w = b[2] - b[0]
    const h = b[3] - b[1]
    if (w !== CELL_W || h !== CELL_H) {
      failures++
      console.log(`  SIZE FAIL ${key} ${w}x${h}`)
    }
    if (b[0] < fx || b[2] > fx + fw || b[1] < fy || b[3] > fy + fh) {
      failures++
      console.log(`  OUTSIDE-CROP FAIL ${key} [${b.join(',')}] crop=[${fx},${fy},${fw},${fh}]`)
    }
  }
  // Pairwise overlap + neighbour gaps.
  const boxes: { key: string; b: BBox }[] = entries.map(([key, b]) => ({ key, b }))
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].b
      const c = boxes[j].b
      const ox = Math.min(a[2], c[2]) - Math.max(a[0], c[0])
      const oy = Math.min(a[3], c[3]) - Math.max(a[1], c[1])
      if (ox > 0 && oy > 0) {
        failures++
        console.log(`  OVERLAP FAIL ${boxes[i].key} x ${boxes[j].key} (${ox}x${oy})`)
      }
      // Neighbour gaps: same row band (y-overlap) -> horizontal gap.
      if (oy > 0 && ox <= 0) minGapX = Math.min(minGapX, -ox)
      if (ox > 0 && oy <= 0) minGapY = Math.min(minGapY, -oy)
    }
  }
  console.log(`  min neighbour gap X=${minGapX === Infinity ? '-' : minGapX} Y=${minGapY === Infinity ? '-' : minGapY}`)
  if (minGapX !== Infinity && minGapX < 40) { failures++; console.log('  FAIL gapX < 40') }
  if (minGapY !== Infinity && minGapY < 40) { failures++; console.log('  FAIL gapY < 40') }
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL LAYOUT CHECKS PASS')
