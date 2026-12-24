// Floor-map navigation data + routing for the TV screen.
//
// Base maps are the real Main Building floor plans (public/floors/*.svg,
// viewBox 9934x7017). Room paths/bounding boxes were extracted from those
// SVGs into floorRooms.json. Routes follow a simple corridor skeleton per
// floor (south/north corridor lines joined by west/east verticals); the
// destination door is the room-side midpoint nearest to a corridor, and
// the path from the start anchor ("You Are Here") is found with Dijkstra.
//
// NOTE on 3F/4F: those SVG files internally reuse the 2F room path IDs
// (M201...), so a displayed room like M335 on the 3rd floor maps to path
// M235 on 3f.svg. Aliases below cover the rooms whose paths are missing
// or unnumbered in the source drawings (large named spaces). Staff can
// correct/extend NAMED without touching the map component.
import floorRooms from './floorRooms.json'

export type FloorKey = 'grd' | '2f' | '3f' | '4f'
export type Pt = [number, number]
export type BBox = [number, number, number, number]

type FloorMeta = {
  label: string
  file: string
  start: Pt
  startLabel: string
  southY: number
  northY: number
  /** East segment of the north corridor (upper floors step down here). */
  northYEast?: number
  jogX?: number
  westX: number
  eastX: number
  /** Digit used in this file's room path IDs (3F/4F reuse the 2F IDs). */
  idDigit: string
  /** [x, y, w, h] crop of the drawing area inside the 9934x7017 sheet
   *  (the source SVGs have large empty margins around the plan). */
  crop: BBox
}

// Every floor's route starts at the Main Lobby entrance (the school's
// main building entrance, GRD lobby point projected onto each floor
// plate) — never at the elevator. On upper floors the route enters the
// floor plate from the lobby side and follows the corridor skeleton.
// westX/eastX sit exactly in snapped column gaps (see floorLayout), so
// the vertical corridor runs never cross a room box.
export const FLOOR_META: Record<FloorKey, FloorMeta> = {
  grd: {
    label: 'Ground Floor',
    file: 'grd',
    start: [5150, 4700],
    startLabel: 'You Are Here • Main Lobby',
    southY: 3800,
    northY: 2685,
    westX: 910,
    eastX: 7630,
    idDigit: '1',
    crop: [200, 1850, 9550, 3950],
  },
  '2f': {
    label: '2nd Floor',
    file: '2f',
    start: [5150, 4700],
    startLabel: 'You Are Here • Main Lobby',
    southY: 3800,
    northY: 2355,
    northYEast: 2455,
    jogX: 5450,
    westX: 910,
    eastX: 7630,
    idDigit: '2',
    crop: [200, 1550, 9550, 3200],
  },
  '3f': {
    label: '3rd Floor',
    file: '3f',
    start: [5150, 4700],
    startLabel: 'You Are Here • Main Lobby',
    southY: 4080,
    northY: 2646,
    northYEast: 2780,
    jogX: 5450,
    westX: 910,
    eastX: 7630,
    idDigit: '2',
    crop: [200, 1850, 9550, 3200],
  },
  '4f': {
    label: '4th Floor',
    file: '4f',
    start: [5150, 4700],
    startLabel: 'You Are Here • Main Lobby',
    southY: 4105,
    northY: 2674,
    northYEast: 2800,
    jogX: 5450,
    westX: 910,
    eastX: 7630,
    idDigit: '2',
    crop: [200, 1880, 9550, 3200],
  },
}

export type MapDestination = {
  floor: FloorKey
  /** Short display label, e.g. "Room M106" or the office name. */
  label: string
  roomCode?: string
  pathId?: string
  d?: string
  bbox?: BBox
  pin?: Pt
}

type RoomEntry = { bbox: BBox; d: string }
export const ROOMS = floorRooms as unknown as Record<FloorKey, Record<string, RoomEntry>>

/**
 * Staff room codes whose blocks carry a different path ID inside the
 * 3F/4F plan files (those SVGs reuse the 2F IDs). The schematic shows
 * the staff/FAQ code so every room number in the FAQs literally exists
 * as a label on the map (e.g. the CAS block is path M226 but Room M325).
 */
export const DISPLAY_CODES: Partial<Record<FloorKey, Record<string, string>>> = {
  '3f': { M226: 'M325', M203: 'M303' },
  '4f': { M230: 'M430', M213: 'M415', M216: 'M418' },
}

/**
 * Schematic display layout: EVERY room/extra block renders as the same
 * 760x480 box, snapped to a regular floor-wide grid (equal column pitch,
 * equal row pitch, equal gaps). Each block keeps its real plan position
 * (nearest grid cell to its true centre, collisions pushed to the
 * nearest free cell), so rows and columns line up perfectly, nothing
 * overlaps, and nothing sticks out of the plan crop. Row pitch is
 * derived from the corridor skeleton so the gaps between grid rows fall
 * exactly on the north/south corridor lines — routes then travel in the
 * gaps and never cross a block. True plan geometry stays in ROOMS /
 * FLOOR_EXTRAS (audits, pins); rendering + routing targets use this
 * layout so they always agree.
 */
// The source plans contain long office/facility names. Keep the schematic
// blocks deliberately generous so those names can remain inside the room and
// stay readable on the TV instead of collapsing into tiny text.
export const CELL_W = 760
export const CELL_H = 480
const PITCH_X = 820

const layoutCache = new Map<FloorKey, Map<string, BBox>>()

export function floorLayout(floor: FloorKey): Map<string, BBox> {
  const cached = layoutCache.get(floor)
  if (cached) return cached
  const meta = FLOOR_META[floor]
  const [fx, fy, fw, fh] = meta.crop
  const k = Math.max(2, Math.round((meta.southY - meta.northY) / 560))
  const pitchY = (meta.southY - meta.northY) / k
  const row0 = meta.northY - pitchY / 2
  const col0 = fx + 430
  const minCx = fx + CELL_W / 2 + 8
  const maxCx = fx + fw - CELL_W / 2 - 8
  const minCy = fy + CELL_H / 2 + 8
  const maxCy = fy + fh - CELL_H / 2 - 8
  const maxCol = Math.max(0, Math.floor((maxCx - col0) / PITCH_X))
  const minRow = Math.ceil((minCy - row0) / pitchY)
  const maxRow = Math.floor((maxCy - row0) / pitchY)
  const clampNum = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

  type Item = { key: string; cx: number; cy: number }
  const items: Item[] = []
  for (const [id, r] of Object.entries(ROOMS[floor])) {
    items.push({ key: `room:${id}`, cx: (r.bbox[0] + r.bbox[2]) / 2, cy: (r.bbox[1] + r.bbox[3]) / 2 })
  }
  for (const e of FLOOR_EXTRAS[floor]) {
    items.push({ key: `extra:${e.id}`, cx: (e.bbox[0] + e.bbox[2]) / 2, cy: (e.bbox[1] + e.bbox[3]) / 2 })
  }
  const targetOf = (it: Item) => ({
    col: clampNum(Math.round((it.cx - col0) / PITCH_X), 0, maxCol),
    row: clampNum(Math.round((it.cy - row0) / pitchY), minRow, maxRow),
  })
  items.sort((a, b) => {
    const ca = targetOf(a)
    const cb = targetOf(b)
    return ca.row - cb.row || ca.col - cb.col || a.cy - b.cy || a.cx - b.cx || (a.key < b.key ? -1 : 1)
  })

  const occupied = new Set<string>()
  const cellKey = (c: number, r: number) => `${c},${r}`
  const out = new Map<string, BBox>()
  for (const it of items) {
    const t = targetOf(it)
    let placed: { col: number; row: number } | undefined
    for (let rad = 0; rad < 80 && !placed; rad++) {
      const cands: { col: number; row: number }[] = []
      for (let r = t.row - rad; r <= t.row + rad; r++) {
        for (let c = t.col - rad; c <= t.col + rad; c++) {
          if (Math.max(Math.abs(r - t.row), Math.abs(c - t.col)) !== rad) continue
          if (c < 0 || c > maxCol || r < minRow || r > maxRow) continue
          if (occupied.has(cellKey(c, r))) continue
          cands.push({ col: c, row: r })
        }
      }
      cands.sort(
        (x, y) =>
          Math.abs(x.row - t.row) * 2 + Math.abs(x.col - t.col) - (Math.abs(y.row - t.row) * 2 + Math.abs(y.col - t.col)) ||
          x.row - y.row ||
          x.col - y.col,
      )
      if (cands.length) placed = cands[0]
    }
    if (!placed) placed = t
    occupied.add(cellKey(placed.col, placed.row))
    const cx = col0 + placed.col * PITCH_X
    const cy = row0 + placed.row * pitchY
    out.set(it.key, [cx - CELL_W / 2, cy - CELL_H / 2, cx + CELL_W / 2, cy + CELL_H / 2])
  }
  layoutCache.set(floor, out)
  return out
}

/** Snapped schematic box for a room (`room:<pathId>`) or extra block. */
export function schematicBBox(floor: FloorKey, id: string, isExtra: boolean, fallback: BBox): BBox {
  return floorLayout(floor).get(`${isExtra ? 'extra' : 'room'}:${id}`) ?? fallback
}

/**
 * Teardrop location-pin path (reference style): round head centred at
 * (cx, cy) with radius r, sides sweeping down to a point at cy+1.55r.
 * Draw with a white centre circle (r*0.52) and a soft ground ellipse
 * under the tip for the classic navigation-pin look.
 */
export function pinPathD(cx: number, cy: number, r: number): string {
  return [
    `M ${cx - r} ${cy}`,
    `A ${r} ${r} 0 1 1 ${cx + r} ${cy}`,
    `C ${cx + r} ${cy + r * 0.85} ${cx + r * 0.45} ${cy + r * 1.25} ${cx} ${cy + r * 1.55}`,
    `C ${cx - r * 0.45} ${cy + r * 1.25} ${cx - r} ${cy + r * 0.85} ${cx - r} ${cy}`,
    'Z',
  ].join(' ')
}

/** Short occupant names shown under the room code in the schematic map. */
export const ROOM_NAMES: Record<FloorKey, Record<string, string>> = {
  grd: {
    M112: 'NEU Bookstore',
    M113: 'Building Admin Office',
    M114: 'Property Office',
    M118: 'CE Faculty Office',
    M122: 'Student Discipline Office',
    M123: 'CE Coordinators’ Room',
    M125: 'Safety Officers’ Office',
    M128: 'COC Dean’s Office',
    Canteen: 'Canteen',
    DISD: 'Digital Infrastructure & Service Department',
    Comms: 'Comms Office',
  },
  '2f': {
    M201: 'NSTP Office',
    M202: 'Cashier',
    M213: 'Guidance Director’s Office',
    M214: 'Guidance Center (GCC)',
    M216: 'Record Section',
    M228: 'Accounting Office',
    M231: 'Auditing Office',
  },
  '3f': {
    M214: 'University Minister’s Office',
    M215: 'VP Administration Office',
    M203: 'Academic Inquiries',
    M226: 'CAS Dean’s Office',
    M227: 'CAS Coordinator’s Office',
    M220: 'Photo Studio',
    M230: 'University Secretary',
  },
  '4f': {
    M210: 'CCEL Office',
    M213: 'CICS Dean’s Office',
    M216: 'CCR Dean’s Office',
    M217: 'Criminology Office',
    M230: 'OSD Office',
  },
}

export type RoomTint = 'grey' | 'bluegrey' | 'mint' | 'pink'

/** Schematic fill category per room (destination is handled separately). */
export function roomTint(id: string): RoomTint {
  if (/^CR\b/i.test(id)) return 'bluegrey'
  if (/elevator/i.test(id)) return 'grey'
  if (id === 'Canteen' || id === 'DISD' || id === 'Comms') return 'bluegrey'
  let h = 0
  for (const ch of id) h += ch.charCodeAt(0)
  return h % 2 ? 'mint' : 'pink'
}

export type ExtraBlock = {
  id: string
  label: string
  bbox: BBox
  tint: RoomTint
}

/**
 * Large named spaces that have no numbered room path in the source SVGs
 * (courtyards, halls, admin blocks). Rectangles are estimated from the
 * floor plans so the schematic map still provides orientation context;
 * correct them here if the plans change.
 */
export const FLOOR_EXTRAS: Record<FloorKey, ExtraBlock[]> = {
  // Block rectangles below are the actual tan-face fragments from the
  // architects' SVGs (audited floor by floor), not estimates. Where the
  // plan itself carries no occupant label, the block keeps its plan
  // affinity code (e.g. the east-far M226 complex).
  grd: [
    { id: 'quadrangle', label: 'Quadrangle', bbox: [2150, 2820, 4380, 3720], tint: 'grey' },
    // Far-west comfort rooms: fragments of the M112 path in the source
    // SVG (Male Restroom NW by Building Admin, Female Restroom SW by the
    // Bookstore) — they have no room IDs of their own in the plan file.
    { id: 'CR M NW', label: 'CR', bbox: [1606, 2044, 1826, 2333], tint: 'bluegrey' },
    { id: 'CR F W', label: 'CR', bbox: [1420, 4024, 1652, 4334], tint: 'bluegrey' },
    // NOTE: Canteen's north annex strip (Canteen4 fragment) is NOT drawn
    // as a separate block — it read as a duplicate "CANTEEN" box. The
    // single main Canteen room block represents the whole canteen.
    // Second fragments of split rooms (M131 south, M124 west+south, M125 east).
    // Labels carry a position suffix so no room code repeats on a floor.
    { id: 'M131S', label: 'M131 S', bbox: [1259, 3278, 2039, 3730], tint: 'pink' },
    { id: 'M124W', label: 'M124 W', bbox: [5749, 2785, 6313, 3694], tint: 'pink' },
    // Bottom fragment of the M124 stack. CEA is M123 above this block;
    // keeping the fragment as M124 S prevents a duplicate/misleading CEA
    // destination label on the schematic.
    { id: 'M124S', label: 'M124 S', bbox: [6400, 3541, 6783, 3726], tint: 'pink' },
    { id: 'M125E', label: 'M125 E', bbox: [5272, 4871, 5691, 5453], tint: 'pink' },
  ],
  '2f': [
    { id: 'multipurpose', label: 'NEU Multi-purpose\nHall', bbox: [350, 2450, 1400, 3900], tint: 'grey' },
    { id: 'clinic', label: 'Clinic\nM235', bbox: [4443, 2397, 4878, 3058], tint: 'pink' },
    // Admission/ASFAO block directly below the Clinic (plan label).
    { id: 'admission-2f', label: 'Admission/\nASFAO', bbox: [4440, 3058, 4879, 3371], tint: 'pink' },
    // Registrar's Office: top + bottom fragments form one tall block.
    { id: 'registrar', label: 'Registrar’s\nOffice', bbox: [5122, 2559, 5570, 3371], tint: 'pink' },
    { id: 'nursing', label: 'College of Nursing\nFaculty', bbox: [8201, 2561, 9629, 3652], tint: 'mint' },
    // Unlabeled inner-court wing blocks on the plan (east court): the
    // staff FAQ places the science/academic laboratory rooms "along the
    // inner court wings" on the 2nd Floor, so this estimates that area.
    { id: 'science-labs', label: 'Science &\nAcademic Laboratories', bbox: [6296, 2549, 7386, 3665], tint: 'mint' },
    { id: 'M221SW', label: 'M221 SW', bbox: [1079, 3998, 1310, 4343], tint: 'grey' },
  ],
  '3f': [
    { id: 'multimedia', label: 'Multimedia Office', bbox: [6281, 2854, 7315, 3398], tint: 'mint' },
    { id: 'east-inner-3f', label: 'M230 E', bbox: [6307, 3398, 7371, 3966], tint: 'grey' },
    { id: 'president', label: 'University\nPresident’s Office', bbox: [5108, 2863, 5557, 3674], tint: 'grey' },
    { id: 'hr', label: 'Human Resources\nDepartment', bbox: [4431, 2701, 4866, 3361], tint: 'grey' },
    { id: 'center-south-3f', label: 'M230 C', bbox: [4428, 3361, 4867, 3674], tint: 'grey' },
    { id: 'east-far-3f', label: 'M226 E', bbox: [8183, 2701, 9634, 4116], tint: 'grey' },
    { id: 'west-hall-3f', label: 'West Hall', bbox: [367, 2567, 1520, 4115], tint: 'grey' },
    { id: 'pe-dept-3f', label: 'PE Department', bbox: [763, 2567, 1302, 2722], tint: 'pink' },
    // Sports Department strip: bottom fragment of the same west hall
    // complex (plan glyphs verified).
    { id: 'sports-dept-3f', label: 'Sports Department', bbox: [592, 3951, 1178, 4115], tint: 'pink' },
    { id: 'M221SW3', label: 'M221 SW', bbox: [1071, 4300, 1304, 4640], tint: 'grey' },
  ],
  '4f': [
    { id: 'gymnasium', label: 'Basketball Court\nNEU Gymnasium', bbox: [364, 2593, 1518, 4143], tint: 'grey' },
    // VP Student Affairs and Services block (plan label) — OSAS/CSC home.
    { id: 'osas', label: 'OSAS/CSC\n434', bbox: [4431, 2728, 4866, 3388], tint: 'pink' },
    { id: 'vpaa', label: 'VP Academic\nAffairs', bbox: [4426, 3388, 4868, 3921], tint: 'grey' },
    { id: 'center-east-4f', label: 'M230 C', bbox: [5109, 2890, 5563, 3921], tint: 'grey' },
    { id: 'east-inner-4f', label: 'M230 E', bbox: [6282, 2880, 7373, 3994], tint: 'grey' },
    { id: 'east-far-4f', label: 'University Hall', bbox: [8186, 2728, 9639, 4160], tint: 'grey' },
    { id: 'M221SW4', label: 'M221 SW', bbox: [1069, 4328, 1301, 4671], tint: 'grey' },
  ],
}

function normId(id: string) {
  return id.replace(/&amp;/g, '&').replace(/\s+/g, '').toUpperCase()
}

const ROOM_INDEX: Record<FloorKey, Map<string, RoomEntry>> = {
  grd: new Map(),
  '2f': new Map(),
  '3f': new Map(),
  '4f': new Map(),
}
for (const fl of Object.keys(ROOMS) as FloorKey[]) {
  for (const [id, entry] of Object.entries(ROOMS[fl] ?? {})) {
    ROOM_INDEX[fl].set(normId(id), entry)
  }
}

function roomEntry(floor: FloorKey, pathId: string) {
  return ROOM_INDEX[floor].get(normId(pathId))
}

/** Resolve a displayed room code ("M106", "335", "M207A") on a floor to
 *  the path ID used inside that floor's SVG file. */
function resolvePathId(floor: FloorKey, code: string) {
  const clean = normId(code.replace(/^ROOM/, ''))
  if (roomEntry(floor, clean)) return clean
  const digits = clean.replace(/\D/g, '')
  const letter = clean.match(/[A-Z]$/u) ? clean.slice(-1) : ''
  if (digits.length < 2) return undefined
  const last2 = digits.slice(-2)
  const base = `M${FLOOR_META[floor].idDigit}${last2}`
  if (letter && roomEntry(floor, base + letter)) return base + letter
  if (roomEntry(floor, base)) return base
  if (letter === 'B' && roomEntry(floor, `${base}A&B`)) return `${base}A&B`
  return undefined
}

type NamedDest = {
  keys: string[]
  floor: FloorKey
  label: string
  pathId?: string
  pin?: Pt
  code?: string
}

// Named places whose room path is missing/unnumbered in the source SVG
// use a pin point estimated from the floor plan. Keep this table in sync
// with the staff FAQ office names/rooms (scripts/seed-faqs.ts).
const NAMED: NamedDest[] = [
  // Ground floor
  // The plan labels "Admission Office/ ASFAMO" on the 2F center-stack
  // block below the Clinic (GRD M106 carries no plan label), matching
  // the staff list's "2nd floor lobby" location.
  { keys: ['admission', 'admissions', 'asfao'], floor: '2f', label: 'Admission Office', pin: [4659, 3214] },
  // CE Faculty Office and Coordinators' Room must precede the CEA Dean
  // entry: their names also contain "college of engineering". Plan
  // glyphs: Faculty Office text in M118, Coordinators' Room in M123,
  // Dean's Office in the M124S fragment below the unlabeled M124 block.
  { keys: ['engineering faculty', 'ce faculty', 'college of engineering faculty'], floor: 'grd', label: 'CE Faculty Office', pathId: 'M118', code: 'M118' },
  { keys: ['coordinators', 'engineering coordinators'], floor: 'grd', label: 'CE Coordinators’ Room', pathId: 'M123', code: 'M123' },
  { keys: ['college of engineering', 'cea dean', 'engineering and architecture'], floor: 'grd', label: 'CEA Dean’s Office', pathId: 'M123', code: 'M123' },
  { keys: ['college of communication', 'coc dean'], floor: 'grd', label: 'COC Dean’s Office', pathId: 'M128', code: 'M128' },
  { keys: ['bookstore'], floor: 'grd', label: 'NEU Bookstore', pathId: 'M112', code: '112' },
  { keys: ['canteen'], floor: 'grd', label: 'Canteen', pathId: 'Canteen' },
  { keys: ['digital infrastructure', 'disd'], floor: 'grd', label: 'DISD', pathId: 'DISD', code: '120' },
  { keys: ['comms', 'communication office'], floor: 'grd', label: 'Comms Office', pathId: 'Comms' },
  { keys: ['quadrangle'], floor: 'grd', label: 'Quadrangle', pin: [3300, 3250] },
  // Ground-floor north row entrances (plan-labeled glyphs verified).
  { keys: ['building admin'], floor: 'grd', label: 'Building Admin Office', pathId: 'M113', code: 'M113' },
  { keys: ['property office'], floor: 'grd', label: 'Property Office', pathId: 'M114', code: 'M114' },
  { keys: ['safety officer'], floor: 'grd', label: 'Safety Officers’ Office', pathId: 'M125', code: 'M125' },
  // 2nd floor
  { keys: ['clinic'], floor: '2f', label: 'University Clinic', code: 'M235', pin: [4750, 2880] },
  { keys: ['record section'], floor: '2f', label: 'College Registrar Record Section', pathId: 'M216', code: 'M216' },
  { keys: ['accounting'], floor: '2f', label: 'Accounting Office', pathId: 'M228', code: 'M228' },
  { keys: ['registrar'], floor: '2f', label: 'Registrar’s Office', pin: [5200, 2980] },
  // The plan labels "Auditing Office" over the M231 block (the FAQ's
  // Rooms M230–M231 pair); route to the labeled block.
  { keys: ['auditing', 'internal audit'], floor: '2f', label: 'Auditing Office', pathId: 'M231', code: 'M230–M231' },
  { keys: ['cashier'], floor: '2f', label: 'Cashier', pathId: 'M202', code: '202' },
  { keys: ['nstp', 'national service training'], floor: '2f', label: 'NSTP Office', pathId: 'M201', code: '201' },
  { keys: ['guidance', 'counseling', 'gcc'], floor: '2f', label: 'Guidance and Counseling Center', pathId: 'M214', code: 'M214' },
  { keys: ['multi-purpose', 'multipurpose'], floor: '2f', label: 'NEU Multi-purpose Hall', pin: [1050, 3200] },
  { keys: ['nursing'], floor: '2f', label: 'College of Nursing Faculty', pin: [8400, 3300] },
  // 3rd floor
  { keys: ['physical education', 'pe department'], floor: '3f', label: 'PE Department', pin: [1032, 2644] },
  { keys: ['sports department'], floor: '3f', label: 'Sports Department', pin: [885, 4033] },
  { keys: ['photo studio'], floor: '3f', label: 'Photo Studio', pathId: 'M220', code: 'M220' },
  { keys: ['university secretary'], floor: '3f', label: 'University Secretary', pathId: 'M230', code: 'M230' },
  // The 3F plan reuses 2F path IDs: the CAS block is path M226 but its
  // displayed/staff room number is M325, not M227.
  { keys: ['cas coordinator'], floor: '3f', label: 'CAS Coordinator’s Office', pathId: 'M226', code: 'M325' },
  { keys: ['multimedia'], floor: '3f', label: 'Multimedia Office', code: '335', pin: [6600, 3125] },
  { keys: ['college of arts and sciences', 'cas dean'], floor: '3f', label: 'CAS Dean’s Office', pathId: 'M226', code: 'M325' },
  { keys: ['academic inquiries'], floor: '3f', label: 'Academic Inquiries', pathId: 'M203', code: 'M303' },
  { keys: ['president'], floor: '3f', label: 'University President’s Office', pin: [5265, 3300] },
  { keys: ['human resources', 'hr office', 'hr department'], floor: '3f', label: 'Human Resources Department', pin: [4620, 2950] },
  // 4th floor
  { keys: ['computer laboratories', 'computer labs'], floor: '4f', label: 'Computer Laboratories', pathId: 'M213', code: 'M415' },
  { keys: ['science & academic laboratories', 'laboratory rooms', 'physics lab', '232a'], floor: '2f', label: 'Science & Academic Laboratories', code: '232A', pin: [6841, 3107] },
  { keys: ['basketball court', 'basketball'], floor: '4f', label: 'Basketball Court', pin: [950, 3350] },
  { keys: ['gymnasium', 'badminton', 'sports facilities'], floor: '4f', label: 'NEU Gymnasium', pin: [950, 3350] },
  // The 4F plan itself labels the big east-far block "University Hall"
  // (verified against MB 4TH FLR.svg) — route there, not to the west
  // gymnasium block (that one is the plan's NEU Gymnasium).
  { keys: ['university hall', 'uhall', 'auditorium'], floor: '4f', label: 'University Hall', pin: [8912, 3444] },
  { keys: ['osd', 'student discipline'], floor: '4f', label: 'OSD Office', pathId: 'M230', code: '430' },
  { keys: ['osas', 'student affairs'], floor: '4f', label: 'OSAS Office', code: '434', pin: [4648, 3058] },
  { keys: ['central student council', 'csc'], floor: '4f', label: 'Central Student Council', code: 'M434', pin: [4648, 3058] },
  { keys: ['informatics and computing', 'cics'], floor: '4f', label: 'CICS Dean’s Office', pathId: 'M213', code: 'M415' },
  { keys: ['community extension', 'ccel', 'linkages'], floor: '4f', label: 'CCEL Office', pathId: 'M210', code: 'M210' },
  // The College of Criminology Office (plan-labeled M217 block) must
  // precede the CCR Dean entry, whose keys would otherwise swallow it.
  { keys: ['criminology office'], floor: '4f', label: 'College of Criminology Office', pathId: 'M217', code: 'M217' },
  { keys: ['criminology', 'ccr'], floor: '4f', label: 'CCR Dean’s Office', pathId: 'M216', code: 'M418' },
  // Restrooms are handled floor-generically in findMapDestination below
  // (every floor has CRs at its far ends, incl. the GRD far-west pair).
]

function destFromNamed(n: NamedDest, officeName?: string): MapDestination {
  const entry = n.pathId ? roomEntry(n.floor, n.pathId) : undefined
  return {
    floor: n.floor,
    label: officeName?.trim() ? officeName.trim() : n.label,
    roomCode: n.code,
    pathId: entry ? n.pathId : undefined,
    d: entry?.d,
    bbox: entry?.bbox,
    pin: entry ? undefined : n.pin,
  }
}

function floorFromText(text: string, digits: string): FloorKey | undefined {
  const t = text.toLowerCase()
  if (/ground|1st floor|first floor/.test(t)) return 'grd'
  if (/2nd floor|second floor/.test(t)) return '2f'
  if (/3rd floor|third floor/.test(t)) return '3f'
  if (/4th floor|fourth floor/.test(t)) return '4f'
  const first = digits[0]
  if (first === '1') return 'grd'
  if (first === '2') return '2f'
  if (first === '3') return '3f'
  if (first === '4') return '4f'
  return undefined
}

export type MapQuery = {
  officeName?: string | null
  officeRoom?: string | null
  question?: string | null
  answerText?: string | null
}

/** Find the floor-map destination for a finished TV turn, if the turn is
 *  about a room/office that exists on the Main Building floor plans. */
export function findMapDestination(q: MapQuery): MapDestination | undefined {
  // Integrated School Building B rooms (CED/COM/SGS: B421/B437/B449…)
  // are not on the Main Building plans — never route them onto a Main
  // Building floor just because the last two digits collide with one.
  const buildingBText = [q.officeRoom, q.officeName, q.question, q.answerText]
    .filter(Boolean)
    .join(' ')
  if (/integrated school building b/i.test(buildingBText) || /\bB\d{3}\b/.test(q.officeRoom ?? '')) {
    return undefined
  }
  const officeName = q.officeName?.trim() || undefined
  const haystacks = [officeName, q.officeRoom, q.question, q.answerText]
    .filter(Boolean)
    .map((s) => (s as string).toLowerCase())

  // Referral metadata can be stale and point an auditing question to an
  // unrelated office (for example Multimedia/335). The question's explicit
  // audit intent is authoritative: route to the 2F M230–M231 block.
  const questionText = q.question?.toLowerCase() ?? ''
  if (/\bauditing?\b|\binternal audit\b/.test(questionText)) {
    const auditing = NAMED.find((n) => n.keys.includes('auditing'))
    if (auditing) return destFromNamed(auditing)
  }

  // Use the canonical map labels for abbreviated or generic office metadata.
  // The sports FAQ is stored under "Campus Sports Facilities", but its
  // basketball question must highlight the Basketball Court block itself.
  if (
    /basketball/.test(questionText) &&
    !/restroom|comfort room|\bcr\b/.test(questionText)
  ) {
    const basketball = NAMED.find((n) => n.keys.includes('basketball court'))
    if (basketball) return destFromNamed(basketball)
  }
  if (/\buhall\b|university hall/.test(questionText)) {
    const hall = NAMED.find((n) => n.keys.includes('uhall'))
    if (hall) return destFromNamed(hall)
  }

  // Enrollment guidance can list several offices and room codes (Clinic,
  // Dean's Office, Cashier, etc.) as steps. The destination for the overall
  // process is the Registrar, not the first room mentioned in the answer.
  if (
    !officeName &&
    /enroll|enrollment|registration|matriculation/.test(questionText) &&
    /step|process|procedure|general|how/.test(questionText)
  ) {
    const registrar = NAMED.find((n) => n.keys.includes('registrar'))
    if (registrar) return destFromNamed(registrar)
  }

  // The gymnasium's nearby restroom is the north-west CR on the 4F plan.
  // Prefer it when the question explicitly asks for the basketball-court
  // restroom instead of selecting the generic east-wing CR first.
  if (
    /basketball|gymnasium/.test(questionText) &&
    /restroom|comfort room|\bcr\b/.test(questionText)
  ) {
    const entry = roomEntry('4f', 'CR M NW')
    if (entry) {
      return {
        floor: '4f',
        label: 'Restroom near Basketball Court',
        pathId: 'CR M NW',
        d: entry.d,
        bbox: entry.bbox,
      }
    }
  }

  // 1) Named places (office name first, then the question/answer text).
  for (const hay of haystacks) {
    // Restrooms first (before NAMED): every floor has CRs at its far
    // ends, so a "restroom on the 2nd/3rd/4th floor" question must land
    // on that floor's CR, not always the ground floor. Generic asks
    // ("where is the restroom?") default to the ground floor.
    if (/restroom|comfort room/.test(hay) || /\bcr\b/.test(hay)) {
      const fl = floorFromText(hay, '1') ?? 'grd'
      // Gender-specific asks land on that gender's CR (plan glyphs:
      // NE = Female, SE + NW = Male on every floor).
      const female = /female|women|lady/.test(hay)
      const male = !female && /male|men\b/.test(hay)
      const crCandidates = female
        ? ['CR F NE', 'CR F W']
        : male
          ? ['CR M SE', 'CR M NW']
          : ['CR F NE', 'CR M SE', 'CR M NW']
      for (const crId of crCandidates) {
        const entry = roomEntry(fl, crId)
        if (entry) {
          return {
            floor: fl,
            label: officeName ?? 'Restrooms',
            pathId: crId,
            d: entry.d,
            bbox: entry.bbox,
          }
        }
      }
    }
    // Elevator: every floor has one at the center core; a floor-specific
    // ask ("elevator on the 3rd floor") lands on that floor's block.
    if (/elevator/.test(hay)) {
      const fl = floorFromText(hay, '1') ?? 'grd'
      const pid = fl === 'grd' ? 'Elevator' : 'Elevator 2nd'
      const entry = roomEntry(fl, pid)
      if (entry) {
        return {
          floor: fl,
          label: officeName ?? 'Elevator',
          pathId: pid,
          d: entry.d,
          bbox: entry.bbox,
        }
      }
    }
    const hit = NAMED.find((n) => n.keys.some((k) => hay.includes(k)))
    if (hit) return destFromNamed(hit, officeName)
  }

  // 2) Explicit room code, e.g. "Room M106", "M235, 2nd Floor", "335".
  const codeSource = [q.officeRoom, q.question, q.answerText].find(Boolean) ?? ''
  const m = codeSource.match(/\bM?\s?(\d{3})\b/i)
  if (m) {
    const digits = m[1]
    const floor = floorFromText(codeSource, digits)
    if (floor) {
      const byCode = NAMED.find((n) => n.code && normId(n.code).includes(digits) && n.floor === floor)
      if (byCode) return destFromNamed(byCode, officeName)
      const pathId = resolvePathId(floor, digits)
      if (pathId) {
        const entry = roomEntry(floor, pathId)
        if (entry) {
          return {
            floor,
            label: officeName ?? `Room ${digits}`,
            roomCode: digits,
            pathId,
            d: entry.d,
            bbox: entry.bbox,
          }
        }
      }
    }
  }
  return undefined
}

/* ------------------------------------------------------------------ */
/* Routing over the per-floor corridor skeleton                        */
/* ------------------------------------------------------------------ */

type Seg = { a: string; b: string; pa: Pt; pb: Pt }

function dist(a: Pt, b: Pt) {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}

function nearestOnSegment(pt: Pt, a: Pt, b: Pt): { proj: Pt; d: number } {
  const vx = b[0] - a[0]
  const vy = b[1] - a[1]
  const len2 = vx * vx + vy * vy || 1
  const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * vx + (pt[1] - a[1]) * vy) / len2))
  const proj: Pt = [a[0] + vx * t, a[1] + vy * t]
  return { proj, d: dist(pt, proj) }
}

export type RouteResult = { points: Pt[]; door: Pt }

export function computeRoute(
  floor: FloorKey,
  target: { bbox: BBox } | { pin: Pt },
): RouteResult {
  const meta = FLOOR_META[floor]
  const nodes: Record<string, Pt> = {
    S: meta.start,
    S1: [meta.start[0], meta.southY],
    SW: [meta.westX, meta.southY],
    SE: [meta.eastX, meta.southY],
    NW: [meta.westX, meta.northY],
    NE: [meta.eastX, meta.northYEast ?? meta.northY],
  }
  const edges: Seg[] = [
    { a: 'S', b: 'S1', pa: nodes.S, pb: nodes.S1 },
    { a: 'S1', b: 'SW', pa: nodes.S1, pb: nodes.SW },
    { a: 'S1', b: 'SE', pa: nodes.S1, pb: nodes.SE },
    { a: 'SW', b: 'NW', pa: nodes.SW, pb: nodes.NW },
    { a: 'SE', b: 'NE', pa: nodes.SE, pb: nodes.NE },
  ]
  if (meta.jogX && meta.northYEast) {
    // Upper floors: the north corridor steps down east of the jog so the
    // route stays in the corridor gap instead of crossing the east rooms.
    nodes.NJ = [meta.jogX, meta.northY]
    nodes.NJ2 = [meta.jogX, meta.northYEast]
    edges.push(
      { a: 'NW', b: 'NJ', pa: nodes.NW, pb: nodes.NJ },
      { a: 'NJ', b: 'NJ2', pa: nodes.NJ, pb: nodes.NJ2 },
      { a: 'NJ2', b: 'NE', pa: nodes.NJ2, pb: nodes.NE },
    )
  } else {
    edges.push({ a: 'NW', b: 'NE', pa: nodes.NW, pb: nodes.NE })
  }

  // Door point: TOP or BOTTOM midpoint only, whichever is closer to a
  // corridor. Side doors made the route approach along a row and cross
  // neighbouring boxes; top/bottom doors keep the final stub inside the
  // corridor gap next to the destination (route never crosses a room).
  let doorCandidates: Pt[]
  if ('bbox' in target) {
    const [x0, y0, x1, y1] = target.bbox
    const cx = (x0 + x1) / 2
    doorCandidates = [
      [cx, y0],
      [cx, y1],
    ]
  } else {
    doorCandidates = [target.pin]
  }

  let best: { door: Pt; seg: Seg; proj: Pt; d: number } | undefined
  for (const door of doorCandidates) {
    for (const seg of edges) {
      const { proj, d } = nearestOnSegment(door, seg.pa, seg.pb)
      if (!best || d < best.d) best = { door, seg, proj, d }
    }
  }
  const door = best!.door
  nodes.P = best!.proj
  const allEdges: Seg[] = [
    ...edges,
    { a: 'P', b: best!.seg.a, pa: best!.proj, pb: best!.seg.pa },
    { a: 'P', b: best!.seg.b, pa: best!.proj, pb: best!.seg.pb },
  ]

  // Dijkstra from S to D over the tiny skeleton graph.
  const adj = new Map<string, { to: string; w: number }[]>()
  for (const e of allEdges) {
    const w = dist(e.pa, e.pb)
    if (!adj.has(e.a)) adj.set(e.a, [])
    if (!adj.has(e.b)) adj.set(e.b, [])
    adj.get(e.a)!.push({ to: e.b, w })
    adj.get(e.b)!.push({ to: e.a, w })
  }
  const seen = new Set<string>()
  const prev = new Map<string, string>()
  const cost = new Map<string, number>([['S', 0]])
  const frontier: [number, string][] = [[0, 'S']]
  while (frontier.length) {
    frontier.sort((a, b) => a[0] - b[0])
    const [c, u] = frontier.shift()!
    if (seen.has(u)) continue
    seen.add(u)
    if (u === 'P') break
    for (const { to, w } of adj.get(u) ?? []) {
      const nc = c + w
      if (nc < (cost.get(to) ?? Infinity)) {
        cost.set(to, nc)
        prev.set(to, u)
        frontier.push([nc, to])
      }
    }
  }
  const pathIds: string[] = []
  for (let cur: string | undefined = 'P'; cur; cur = prev.get(cur)) {
    pathIds.unshift(cur)
    if (cur === 'S') break
  }
  const points: Pt[] = []
  for (const id of pathIds) {
    const pt = nodes[id]
    const last = points[points.length - 1]
    if (!last || dist(last, pt) > 1) points.push(pt)
  }

  // Door stub: Manhattan (axis-aligned) final approach so the route
  // never cuts diagonally through a room corner. Score both L-shapes by
  // sampled overlap with room rectangles and keep the cleaner one.
  const proj = best!.proj
  const stubA: Pt[] = [proj, [door[0], proj[1]], door]
  const stubB: Pt[] = [proj, [proj[0], door[1]], door]
  const destBox: BBox | undefined = 'bbox' in target ? target.bbox : undefined
  // Obstacles are the snapped schematic boxes the route is drawn over.
  const rects: BBox[] = [...floorLayout(floor).values()].filter((b) => b !== destBox)
  const stubScore = (pts: Pt[]) => {
    let score = 0
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1]
      const [bx, by] = pts[i]
      const steps = Math.max(1, Math.floor(dist(pts[i - 1], pts[i]) / 45))
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        const x = ax + (bx - ax) * t
        const y = ay + (by - ay) * t
        if (rects.some(([x0, y0, x1, y1]) => x >= x0 - 24 && x <= x1 + 24 && y >= y0 - 24 && y <= y1 + 24)) {
          score++
        }
      }
    }
    return score
  }
  const stub = stubScore(stubB) < stubScore(stubA) ? stubB : stubA
  for (const pt of stub.slice(1)) {
    const last = points[points.length - 1]
    if (!last || dist(last, pt) > 1) points.push(pt)
  }
  return { points, door }
}
