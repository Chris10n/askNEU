import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  DISPLAY_CODES,
  FLOOR_EXTRAS,
  FLOOR_META,
  ROOMS,
  ROOM_NAMES,
  VIEW_H,
  VIEW_W,
  computeRoute,
  floorLayout,
  roomTint,
  schematicBBox,
  type BBox,
  type ExtraBlock,
  type MapDestination,
  type Pt,
  type RoomTint,
} from './floorMap'

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

// Pseudo-3D shading per tint: light top face, darker south/east sides
// (extruded toward the viewer), like the isometric reference rendering.
const TINTS: Record<RoomTint | 'dest', { top: string; south: string; east: string; stroke: string }> = {
  dest: { top: '#ffce8a', south: '#f5a94b', east: '#e8930c', stroke: '#e85d04' },
  mint: { top: '#cdeedb', south: '#a9d3bc', east: '#93c3a6', stroke: '#8fb89e' },
  pink: { top: '#fad9e2', south: '#efb4c6', east: '#e09fb2', stroke: '#d89fb2' },
  grey: { top: '#e3eaf0', south: '#c2cfda', east: '#afc2d1', stroke: '#a9bccb' },
  bluegrey: { top: '#dce7ef', south: '#b9ccdb', east: '#a8bcd0', stroke: '#9fb4c8' },
}

// Fit a label inside its box: the longest line (labels may carry \n
// breaks) must never exceed the box width — uppercase glyphs plus the
// .06em letter-spacing average ~0.68em, with a safety margin. No
// minimum-size override: a label that cannot fit shrinks instead of
// spilling over neighbouring blocks.
function fitFont(text: string, w: number, h: number) {
  const lines = text.split('\n')
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 1)
  let font = clamp(Math.min(w * 0.36, (h / lines.length) * 0.42), 28, 260)
  // 0.84 (not 0.94): words keep visible padding from the box border.
  const maxByLen = (w * 0.84) / (longest * 0.68)
  if (font > maxByLen) font = maxByLen
  return Math.max(20, Math.round(font))
}

/**
 * Schematic floor-map navigation for the TV, in the team's sample style:
 * pastel room blocks with labels inside and a door dot per room, the
 * destination in orange with a pulsing door marker, corridor captions,
 * and an animated dashed route from "You Are Here" (Lobby on the ground
 * floor, Elevator on upper floors) to the destination door.
 *
 * Geometry comes from the real floor plans (room bounding boxes extracted
 * into floorRooms.json; large unnumbered spaces in FLOOR_EXTRAS), and the
 * view auto-zooms to frame the route so it stays readable on small TVs.
 */
export default function FloorMapView({ dest }: { dest: MapDestination }) {
  const meta = FLOOR_META[dest.floor]

  // Destination rectangle: the numbered room, or the named-space block
  // whose rectangle contains the pin.
  // Smallest containing extra wins, so strip overlays (PE / Sports
  // Department strips inside the 3F west hall) highlight the strip
  // itself instead of the whole complex.
  const extraHit: ExtraBlock | undefined = dest.pin
    ? FLOOR_EXTRAS[dest.floor]
        .filter(
          (e) =>
            dest.pin![0] >= e.bbox[0] &&
            dest.pin![0] <= e.bbox[2] &&
            dest.pin![1] >= e.bbox[1] &&
            dest.pin![1] <= e.bbox[3],
        )
        .sort(
          (a, b) =>
            (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]) -
            (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]),
        )[0]
    : undefined
  const rawDestBBox: BBox | undefined = dest.bbox ?? extraHit?.bbox
  const destBBox: BBox | undefined = rawDestBBox
    ? schematicBBox(dest.floor, dest.pathId ?? extraHit?.id ?? '', !dest.pathId && !!extraHit, rawDestBBox)
    : rawDestBBox
  const target = destBBox ? { bbox: destBBox } : { pin: dest.pin ?? meta.start }
  const { points, door } = computeRoute(dest.floor, target)
  const polyline = points.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ')

  const shortLabel = dest.roomCode ? `Room ${dest.roomCode}` : dest.label

  // Aspect of the offered panel (measured by the sizer below). The crop
  // is framed to this aspect so the plan fills the side-by-side map
  // cell instead of letterboxing inside it. Default suits the ~35/65
  // TV split until the first measurement lands.
  const [boxAspect, setBoxAspect] = useState(1.7)

  // Zoom crop ("malapitan"): frame just the route (start → corridors →
  // destination) with padding, clamped to the plan's drawing area.
  const [cropX, cropY, cropW, cropH] = (() => {
    const [fx, fy, fw, fh] = meta.crop
    const pts: [number, number][] = [meta.start, door, ...points]
    if (destBBox) {
      pts.push([destBBox[0], destBBox[1]], [destBBox[2], destBBox[3]])
    }
    let zx0 = Math.min(...pts.map((p) => p[0]))
    let zx1 = Math.max(...pts.map((p) => p[0]))
    let zy0 = Math.min(...pts.map((p) => p[1]))
    let zy1 = Math.max(...pts.map((p) => p[1]))
    const routeCx = (zx0 + zx1) / 2
    const routeCy = (zy0 + zy1) / 2
    const routeSpanW = zx1 - zx0
    const routeSpanH = zy1 - zy0
    const padX = Math.max(1000, (zx1 - zx0) * 0.3)
    const padY = Math.max(800, (zy1 - zy0) * 0.32)
    zx0 -= padX
    zx1 += padX
    zy0 -= padY
    zy1 += padY
    const minW = 4200
    const minH = 2600
    if (zx1 - zx0 < minW) {
      const c = (zx0 + zx1) / 2
      zx0 = c - minW / 2
      zx1 = c + minW / 2
    }
    if (zy1 - zy0 < minH) {
      const c = (zy0 + zy1) / 2
      zy0 = c - minH / 2
      zy1 = c + minH / 2
    }
    let w = Math.min(zx1 - zx0, fw)
    let h = Math.min(zy1 - zy0, fh)
    zx0 = clamp(zx0, fx, fx + fw - w)
    zy0 = clamp(zy0, fy, fy + fh - h)
    zx1 = zx0 + w
    zy1 = zy0 + h
    // Polish: never slice through a room block at the crop edge — grow
    // the frame to fully include any rect it partially cuts (bounded
    // passes to avoid cascading across the whole floor, then re-clamp).
    const allRects: BBox[] = [...floorLayout(dest.floor).values()]
    for (let pass = 0; pass < 2; pass++) {
      for (const [rx0, ry0, rx1, ry1] of allRects) {
        if (rx0 < zx1 && rx1 > zx0 && ry0 < zy1 && ry1 > zy0) {
          zx0 = Math.min(zx0, rx0)
          zy0 = Math.min(zy0, ry0)
          zx1 = Math.max(zx1, rx1)
          zy1 = Math.max(zy1, ry1)
        }
      }
      w = Math.min(zx1 - zx0, fw)
      h = Math.min(zy1 - zy0, fh)
      zx0 = clamp(zx0, fx, fx + fw - w)
      zy0 = clamp(zy0, fy, fy + fh - h)
      zx1 = zx0 + w
      zy1 = zy0 + h
    }
    // Frame the crop to the panel's aspect AFTER the no-slice
    // expansion (which otherwise re-widens the frame to the whole
    // floor). The plan area itself is much wider than tall, so
    // growing the frame can never fill a taller side-by-side cell —
    // instead zoom-crop to the exact panel aspect around the route
    // centre (never narrower than the route span itself). Rooms
    // outside the tighter frame are simply not drawn (the visibility
    // filter only renders fully-inside blocks), so nothing is sliced.
    const targetAspect = clamp(boxAspect || 1.7, 1.25, 3.2)
    if (w / h > targetAspect) {
      const nw = Math.min(Math.max(h * targetAspect, routeSpanW), fw)
      zx0 = clamp(routeCx - nw / 2, fx, fx + fw - nw)
      w = nw
      zx1 = zx0 + w
    } else if (w / h < targetAspect) {
      const nh = Math.min(Math.max(w / targetAspect, routeSpanH), fh)
      zy0 = clamp(routeCy - nh / 2, fy, fy + fh - nh)
      h = nh
      zy1 = zy0 + h
    }
    // Safety pad so nothing (markers, pill, labels) touches the frame.
    zx0 = Math.max(fx, zx0 - 220)
    zy0 = Math.max(fy, zy0 - 220)
    zx1 = Math.min(fx + fw, zx1 + 220)
    zy1 = Math.min(fy + fh, zy1 + 220)
    w = zx1 - zx0
    h = zy1 - zy0
    return [zx0, zy0, w, h] as const
  })()

  // Fit the cropped plan into the offered box, preserving aspect ratio.
  const sizerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = sizerRef.current
    if (!el) return
    const fit = () => {
      const r = el.getBoundingClientRect()
      if (r.width < 10 || r.height < 10) return
      const offered = r.width / r.height
      setBoxAspect((prev) => (Math.abs(prev - offered) > 0.02 ? offered : prev))
      const ar = cropW / cropH
      let w = r.width
      let h = w / ar
      if (h > r.height) {
        h = r.height
        w = h * ar
      }
      setSize({ w: Math.floor(w), h: Math.floor(h) })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [cropW, cropH])

  // Label/marker sizes are screen-based (target px at the measured box
  // width) so the pill/labels stay a consistent readable size at any
  // zoom — the old crop-relative sizing made the pill gigantic on
  // full-floor views while tiny-room labels shrank to illegibility.
  const u = cropW / 9550
  const boxW = size?.w ?? 1000
  const destFont = Math.round(clamp((26 * cropW) / boxW, 90, 340))
  const startFont = Math.round(clamp((22 * cropW) / boxW, 80, 300))
  const markerR = Math.round(clamp((13 * cropW) / boxW, 48, 150))
  const startDotR = Math.round(clamp((11 * cropW) / boxW, 42, 130))
  // Extrusion vector (screen-based, ~18px deep) for the 3D block faces.
  const ex = Math.round(clamp((18 * cropW) / boxW, 26, 130))
  const ey = Math.round(ex * 1.3)
  const doorTop: [number, number] = door
  const destHalfText = Math.round(shortLabel.length * destFont * 0.37)
  const destLabelY = clamp(
    doorTop[1] > 1400 ? doorTop[1] - destFont * 0.85 : doorTop[1] + destFont * 1.3,
    cropY + destFont * 1.25,
    cropY + cropH - destFont * 0.45,
  )
  const destLabelX = clamp(doorTop[0], cropX + destHalfText, cropX + cropW - destHalfText)

  const startText = meta.startLabel
  const corridorFont = Math.round(clamp((15 * cropW) / boxW, 60, 170))
  const corridorLabels: { text: string; x: number; y: number }[] = [
    { text: 'SOUTH WING CORRIDOR', x: 2900, y: meta.southY },
    { text: 'NORTH WING CORRIDOR', x: 3500, y: meta.northY },
    { text: 'FAR EAST END', x: meta.eastX, y: meta.southY + 640 },
  ]
  const pillRects: BBox[] = [...floorLayout(dest.floor).values()]
  const startPt: [number, number] = meta.start
  // Location pin for "You Are Here": teardrop head above the ground point.
  const pinHeadR = Math.round(startDotR * 1.5)
  const pinHeadCy = startPt[1] - pinHeadR * 1.7
  const pinCenter: [number, number] = [startPt[0], pinHeadCy]
  // Corridor caption rects (approximate) so the pill does not bury the
  // SOUTH/NORTH WING CORRIDOR labels either.
  const corridorRects: BBox[] = corridorLabels
    .filter((l) => l.x >= cropX && l.x <= cropX + cropW && l.y >= cropY && l.y <= cropY + cropH)
    .map((l) => {
      // Match the rendered (clamped) label position exactly.
      const cxr = clamp(l.x, cropX + l.text.length * corridorFont * 0.5, cropX + cropW - l.text.length * corridorFont * 0.5)
      const cyr = clamp(l.y, cropY + corridorFont * 1.2, cropY + cropH - corridorFont * 0.4)
      const w = l.text.length * corridorFont * 0.95
      const h = corridorFont * 1.3
      return [cxr - w / 2, cyr - h / 2, cxr + w / 2, cyr + h / 2]
    })
  // Adaptive pill placement: try the badge at full size first, then
  // progressively smaller, over cardinal + diagonal + corridor-aligned
  // + far-offset spots, and keep the first size/spot with ZERO overlap
  // against rooms, corridor captions and the destination (lexicographic:
  // room/destination overlap, then corridor overlap, then larger size,
  // then nearest the pin). The badge must NEVER sit on a room box: if
  // no near-pin spot is clean, a frame-wide sweep finds the nearest
  // empty pocket anywhere in view.
  const pillSizeFor = (scale: number) => {
    let fontS = Math.round(startFont * scale)
    let wS = Math.round(startText.length * fontS * 0.58 + fontS * 1.1)
    let hS = Math.round(fontS * 1.45)
    // Cap width at 45% of the frame: at full-floor zoom the screen-based
    // font would otherwise make the badge half the floor wide and force
    // it into the room rows.
    const maxW = cropW * 0.45
    if (wS > maxW) {
      fontS = Math.max(36, Math.round((fontS * maxW) / wS))
      wS = Math.round(startText.length * fontS * 0.58 + fontS * 1.1)
      hS = Math.round(fontS * 1.45)
    }
    return { fontS, wS, hS }
  }
  const pillKeyAt = (x: number, y: number, wS: number, hS: number, scale: number): [number, number, number, number] => {
    let roomOv = 0
    let corridorOv = 0
    let destOv = 0
    for (const [rx0, ry0, rx1, ry1] of pillRects) {
      const ox = Math.min(x + wS, rx1) - Math.max(x, rx0)
      const oy = Math.min(y + hS, ry1) - Math.max(y, ry0)
      if (ox > 0 && oy > 0) roomOv += ox * oy
    }
    for (const [rx0, ry0, rx1, ry1] of corridorRects) {
      const ox = Math.min(x + wS, rx1) - Math.max(x, rx0)
      const oy = Math.min(y + hS, ry1) - Math.max(y, ry0)
      if (ox > 0 && oy > 0) corridorOv += ox * oy
    }
    if (destBBox) {
      const [rx0, ry0, rx1, ry1] = destBBox
      const ox = Math.min(x + wS, rx1) - Math.max(x, rx0)
      const oy = Math.min(y + hS, ry1) - Math.max(y, ry0)
      if (ox > 0 && oy > 0) destOv = ox * oy
    }
    const dist = Math.hypot(x + wS / 2 - pinCenter[0], y + hS / 2 - pinCenter[1])
    return [roomOv + destOv * 10, corridorOv, -scale, dist]
  }
  const pillKeyBetter = (
    a: [number, number, number, number],
    b: [number, number, number, number] | null,
  ) =>
    !b ||
    a[0] < b[0] ||
    (a[0] === b[0] &&
      (a[1] < b[1] || (a[1] === b[1] && (a[2] < b[2] || (a[2] === b[2] && a[3] < b[3])))))
  let startPillX = 0
  let startPillY = 0
  let startPillW = 0
  let pillH = 0
  let pillFont = startFont
  let bestPillKey: [number, number, number, number] | null = null
  for (const scale of [1, 0.85, 0.7, 0.58]) {
    const { fontS, wS, hS } = pillSizeFor(scale)
    const aboveY = pinCenter[1] - pinHeadR - hS - 120 * u - 40
    const belowY = startPt[1] + startDotR + 180 * u + 40
    const midY = pinCenter[1] - hS / 2
    const leftX = pinCenter[0] - wS - 160 * u - 60
    const rightX = pinCenter[0] + 160 * u + 60
    const centerX = pinCenter[0] - wS / 2
    const farLeftX = pinCenter[0] - wS * 1.9 - 320 * u - 120
    const farRightX = pinCenter[0] + 320 * u + 120
    const candidates: [number, number][] = [
      [centerX, aboveY],
      [centerX, belowY],
      [leftX, midY],
      [rightX, midY],
      [leftX, aboveY],
      [rightX, aboveY],
      [leftX, belowY],
      [rightX, belowY],
      [rightX, meta.southY - hS / 2],
      [leftX, meta.southY - hS / 2],
      [rightX, (meta.northYEast ?? meta.northY) - hS / 2],
      [leftX, meta.northY - hS / 2],
      [farRightX, meta.southY - hS / 2],
      [farLeftX, meta.southY - hS / 2],
      [farRightX, midY],
      [farLeftX, midY],
    ]
    for (const [candX, candY] of candidates) {
      const x = clamp(candX, cropX + 60, cropX + cropW - wS - 60)
      const y = clamp(candY, cropY + 60, cropY + cropH - hS - 60)
      const key = pillKeyAt(x, y, wS, hS, scale)
      if (pillKeyBetter(key, bestPillKey)) {
        bestPillKey = key
        startPillX = x
        startPillY = y
        startPillW = wS
        pillH = hS
        pillFont = fontS
      }
    }
  }

  // Spacing guarantee: if every near-pin spot still touches a room or
  // the destination box, sweep the whole frame for the nearest
  // zero-overlap pocket so the badge never covers a room.
  if (bestPillKey && bestPillKey[0] > 0) {
    for (const scale of [0.58, 0.7, 0.85]) {
      const { fontS, wS, hS } = pillSizeFor(scale)
      const stepX = Math.max(80, Math.round(wS / 8))
      const stepY = Math.max(60, Math.round(hS / 4))
      for (let gy = cropY + 60; gy + hS <= cropY + cropH - 60; gy += stepY) {
        for (let gx = cropX + 60; gx + wS <= cropX + cropW - 60; gx += stepX) {
          const key = pillKeyAt(gx, gy, wS, hS, scale)
          if (pillKeyBetter(key, bestPillKey)) {
            bestPillKey = key
            startPillX = gx
            startPillY = gy
            startPillW = wS
            pillH = hS
            pillFont = fontS
          }
        }
      }
      if (bestPillKey[0] === 0) break
    }
  }

  const boxStyle: CSSProperties = {
    ...(size ? { width: size.w, height: size.h } : { aspectRatio: `${cropW} / ${cropH}`, width: '100%' }),
  }

  const renderBlock = (
    key: string,
    id: string,
    bbox: BBox,
    label: string,
    subtitle: string | undefined,
    tint: RoomTint | 'dest',
    mode: 'faces' | 'labels' | 'both' = 'both',
    isExtra = false,
  ) => {
    const [x0, y0, x1, y1] = schematicBBox(dest.floor, id, isExtra, bbox)
    const w = x1 - x0
    const h = y1 - y0
    // Inset the schematic block inside its bounding box by a FIXED
    // plan-unit margin (capped for tiny rooms) so every neighbouring
    // pair shows the same even gap — pantay rows instead of gaps that
    // grow/shrink with each room's size.
    const insetX = Math.min(58, w * 0.2)
    const insetY = Math.min(68, h * 0.2)
    const ix0 = x0 + insetX
    const iy0 = y0 + insetY
    const ix1 = x1 - insetX
    const iy1 = y1 - insetY
    const iw = ix1 - ix0
    const ih = iy1 - iy0
    const cx = (ix0 + ix1) / 2
    const cy = (iy0 + iy1) / 2
    const font = fitFont(label, iw, ih)
    const colors = TINTS[tint]
    const doorR = Math.round(clamp(iw * 0.055, 18, 34))
    // Tiny rooms (elevator, CRs): the code cannot fit inside, so put the
    // label above the block with a white halo instead of a scribble.
    // Threshold kept low so borderline rooms (e.g. M215) label inside.
    const tiny = iw < 240
    // Comfort rooms get a short, clear label on every floor:
    // "CR" big, with Female/Male + wing as the subtitle.
    const isCR = /^CR\b/i.test(id)
    const displayLabel = isCR ? 'CR' : label
    const displaySub = isCR
      ? `${id.includes(' F ') ? 'Female' : 'Male'}${id.includes('NE') ? ' • NE' : id.includes('NW') ? ' • NW' : id.includes('SE') ? ' • SE' : id.includes(' W') ? ' • W' : ''}`
      : subtitle
    // Subtitles only when they can actually be read at this size.
    const subFont = displaySub
      ? Math.min(font * 0.55, (iw * 0.84) / (displaySub.length * 0.68))
      : 0
    const showSub =
      !!displaySub && iw >= 330 && subFont >= 34 && subFont * ((size?.w ?? 1000) / cropW) >= 10
    const tinyFont = Math.round(clamp((11 * cropW) / boxW, 72, 210))
    const rotFont = fitFont(displayLabel, ih, iw)
    const sw = tint === 'dest' ? 26 : 14
    const labelCx = cx
    const labelCy = cy
    return (
      <g key={key}>
        {mode !== 'labels' && (
          <g>
        {/* Soft ground shadow so the slab reads as raised (reference look). */}
        <rect
          x={ix0 + ex * 0.35}
          y={iy0 + ey * 0.5}
          width={iw}
          height={ih}
          rx={Math.min(90, ih * 0.18)}
          fill="rgba(6,40,28,0.10)"
          stroke="none"
        />
        {/* Flat box (simple schematic style): one soft shadow + filled rect. */}
        <rect
          x={ix0}
          y={iy0}
          width={iw}
          height={ih}
          rx={Math.min(90, ih * 0.18)}
          fill={colors.top}
          stroke={colors.stroke}
          strokeWidth={sw}
        />
            <title>
              {id}
            </title>
          </g>
        )}
        {mode !== 'faces' && (
          <g>
        {tiny ? (
          <text
            x={clamp(
              cx + ex,
              cropX + (displayLabel.length * tinyFont * 0.62) / 2 + 40,
              cropX + cropW - (displayLabel.length * tinyFont * 0.62) / 2 - 40,
            )}
            y={iy0 - cropY > tinyFont * 1.15 ? iy0 - tinyFont * 0.55 : iy1 + tinyFont * 1.05}
            textAnchor="middle"
            className="tv-map-room-label tv-map-room-label--tiny"
            style={{ fontSize: tinyFont, strokeWidth: Math.round(tinyFont * 0.18) }}
          >
            {displayLabel}
          </text>
        ) : (
          <>
            {ih > iw * 1.3 && iw < 420 ? (
              // Tall narrow block: rotate the label 90° so it reads along
              // the long axis at a readable size instead of being
              // squeezed illegibly across the narrow width.
              <g transform={`rotate(-90 ${labelCx} ${labelCy})`}>
                {displayLabel.split('\n').map((line, i, arr) => (
                  <text
                    key={i}
                    x={labelCx}
                    y={labelCy + rotFont * 0.36 + (i - (arr.length - 1) / 2) * rotFont * 1.18}
                    textAnchor="middle"
                    className="tv-map-room-label"
                    style={{ fontSize: rotFont }}
                  >
                    {line}
                  </text>
                ))}
                {showSub && (
                  <text
                    x={labelCx}
                    y={labelCy + rotFont * 1.55}
                    textAnchor="middle"
                    className="tv-map-room-sub"
                    style={{ fontSize: Math.round(subFont) }}
                  >
                    {displaySub}
                  </text>
                )}
              </g>
            ) : (
              <>
                {showSub && (
                  <text
                    x={labelCx}
                    y={labelCy + font * 0.62}
                    textAnchor="middle"
                    className="tv-map-room-sub"
                    style={{ fontSize: Math.round(subFont) }}
                  >
                    {displaySub}
                  </text>
                )}
                {displayLabel.split('\n').map((line, i, arr) => (
                  <text
                    key={i}
                    x={labelCx}
                    y={
                      (showSub ? labelCy - font * 0.18 : labelCy + font * 0.36) +
                      (i - (arr.length - 1) / 2) * font * 1.18
                    }
                    textAnchor="middle"
                    className="tv-map-room-label"
                    style={{ fontSize: font }}
                  >
                    {line}
                  </text>
                ))}
              </>
            )}
          </>
        )}
        <circle cx={cx} cy={iy1 + 2} r={doorR} className="tv-map-door-dot" />
          </g>
        )}
      </g>
    )
  }

  // Show a block only when at least 70% of it lies inside the frame:
  // no sliced slivers at the edges, but widened blocks near the edge
  // (e.g. HR beside the zoom crop) are not dropped entirely.
  const mostlyInside = (sb: BBox) => {
    const ox = Math.min(sb[2], cropX + cropW) - Math.max(sb[0], cropX)
    const oy = Math.min(sb[3], cropY + cropH) - Math.max(sb[1], cropY)
    if (ox <= 0 || oy <= 0) return false
    return (ox * oy) / ((sb[2] - sb[0]) * (sb[3] - sb[1])) >= 0.7
  }
  const visibleExtras = FLOOR_EXTRAS[dest.floor].filter((e) =>
    mostlyInside(schematicBBox(dest.floor, e.id, true, e.bbox)),
  )
  const visibleRooms = Object.entries(ROOMS[dest.floor]).filter(([id, room]) =>
    mostlyInside(schematicBBox(dest.floor, id, false, room.bbox)),
  )
  const isDestRoom = (id: string) =>
    !!dest.pathId && id.toUpperCase() === dest.pathId.toUpperCase()
  const subFor = (id: string) =>
    ROOM_NAMES[dest.floor][id]?.toLowerCase() === id.toLowerCase()
      ? undefined
      : ROOM_NAMES[dest.floor][id]
  const destRoomEntry = visibleRooms.find(([id]) => isDestRoom(id))
  const destExtraVisible = extraHit && visibleExtras.includes(extraHit) ? extraHit : undefined
  // When the destination is a named-space block without a room code
  // (e.g. University Hall in the 4F west hall block), label the
  // highlighted block with the destination name, not the block's
  // generic label. Coded destinations (Clinic M235, OSAS/CSC 434) keep
  // the block label so the number stays visible.
  const destExtraLabel =
    destExtraVisible && !dest.roomCode && dest.label.length <= 22 ? dest.label : destExtraVisible?.label

  // Corridor geometry (shared by shadow / surface / centreline passes).
  const corridorPaths: string[] = [
    `${meta.westX},${meta.southY} ${meta.eastX},${meta.southY}`,
    meta.jogX && meta.northYEast
      ? `${meta.westX},${meta.northY} ${meta.jogX},${meta.northY} ${meta.jogX},${meta.northYEast} ${meta.eastX},${meta.northYEast}`
      : `${meta.westX},${meta.northY} ${meta.eastX},${meta.northY}`,
    `${meta.westX},${meta.northY} ${meta.westX},${meta.southY}`,
    `${meta.eastX},${meta.northY} ${meta.eastX},${meta.southY}`,
  ]
  const shiftPts = (pts: string, dx: number, dy: number) =>
    pts
      .split(' ')
      .map((p) => {
        const [x, y] = p.split(',').map(Number)
        return `${x + dx},${y + dy}`
      })
      .join(' ')
  // Route stroke widths are screen-based (units per displayed px) so the
  // walking line looks the same thin, consistent weight at any zoom —
  // plain orange line like the reference design. (No offset shadow copy:
  // its shifted start left a stray tick below the start pin.)
  const routeScale = cropW / boxW
  const routeCoreW = clamp(5 * routeScale, 16, 90)
  const routeGlowW = clamp(9 * routeScale, 26, 140)
  const routeFlowW = clamp(2 * routeScale, 6, 30)

  // Direction is shown by ONE moving cue only: a bright segment that
  // continuously travels along the route from start to destination
  // (the `tv-map-route-flow` polyline below). No static arrowheads or
  // chevrons — the plain orange line simply ends at the destination
  // marker, like the reference design.

  // DESTINATION caption under the highlighted block (when it fits and
  // would not sit on top of another room block).
  const destCaptionY = destBBox ? destBBox[3] + destFont * 1.05 : 0
  const destCaptionX = destBBox
    ? clamp((destBBox[0] + destBBox[2]) / 2, cropX + destFont * 2.4, cropX + cropW - destFont * 2.4)
    : 0
  const destCaptionFit = (() => {
    if (!destBBox) return false
    const capFont = destFont * 0.62
    const capW = 11 * capFont * 0.8
    const rect: BBox = [destCaptionX - capW / 2, destCaptionY - capFont * 1.3, destCaptionX + capW / 2, destCaptionY]
    const allBlocks: BBox[] = [...floorLayout(dest.floor).values()]
    const corridors: BBox[] = [
      [meta.westX, meta.southY - 110, meta.eastX, meta.southY + 110],
      [meta.westX, meta.northY - 110, meta.eastX, (meta.northYEast ?? meta.northY) + 110],
      [meta.westX - 110, meta.northY, meta.westX + 110, meta.southY],
      [meta.eastX - 110, meta.northY, meta.eastX + 110, meta.southY],
    ]
    const pillBlocker: BBox[] = [
      [startPillX, startPillY, startPillX + startPillW, startPillY + pillH],
      [pinCenter[0] - pinHeadR, pinCenter[1] - pinHeadR, pinCenter[0] + pinHeadR, pinCenter[1] + pinHeadR],
    ]
    const blocked = [...allBlocks, ...corridors, ...pillBlocker].some(([rx0, ry0, rx1, ry1]) => {
      const ox = Math.min(rect[2], rx1) - Math.max(rect[0], rx0)
      const oy = Math.min(rect[3], ry1) - Math.max(rect[1], ry0)
      return ox > 0 && oy > 0
    })
    return !blocked
  })()

  // Turns are marked only by the small waypoint ring dots (rendered
  // with the markers below) — no arrowheads, matching the reference.

  // Destination map-pin icon: teardrop head floating just off the door
  // (behind it along the approach direction, with a small gap from the
  // block border — never stuck onto the box edge), tip pointing at the
  // door. Matches the green start pin style, in orange.
  const destPinHeadR = Math.round(markerR * 1.05)
  const destPinDir = (() => {
    const a = points[points.length - 2] ?? doorTop
    const dx = doorTop[0] - a[0]
    const dy = doorTop[1] - a[1]
    const len = Math.hypot(dx, dy) || 1
    return { cos: dx / len, sin: dy / len }
  })()
  const destPinHead: Pt = [
    doorTop[0] - destPinDir.cos * destPinHeadR * 1.9,
    doorTop[1] - destPinDir.sin * destPinHeadR * 1.9,
  ]
  const destPinTip: Pt = [
    doorTop[0] - destPinDir.cos * destPinHeadR * 0.12,
    doorTop[1] - destPinDir.sin * destPinHeadR * 0.12,
  ]
  const destPinBaseC: Pt = [
    destPinHead[0] + destPinDir.cos * destPinHeadR * 0.55,
    destPinHead[1] + destPinDir.sin * destPinHeadR * 0.55,
  ]
  const destPinPerp = { cos: -destPinDir.sin, sin: destPinDir.cos }
  const destPinPoints = [
    [destPinBaseC[0] + destPinPerp.cos * destPinHeadR * 0.72, destPinBaseC[1] + destPinPerp.sin * destPinHeadR * 0.72],
    destPinTip,
    [destPinBaseC[0] - destPinPerp.cos * destPinHeadR * 0.72, destPinBaseC[1] - destPinPerp.sin * destPinHeadR * 0.72],
  ]
    .map(([x, y]) => `${Math.round(x)},${Math.round(y)}`)
    .join(' ')

  // Pointer line from the pin head to the nearest edge of the pill.
  const pillCx = startPillX + startPillW / 2
  const pillCy = startPillY + pillH / 2
  const linkAngle = Math.atan2(pillCy - pinCenter[1], pillCx - pinCenter[0])
  const linkFrom: Pt = [
    pinCenter[0] + Math.cos(linkAngle) * pinHeadR * 1.02,
    pinCenter[1] + Math.sin(linkAngle) * pinHeadR * 1.02,
  ]
  const linkTo: Pt = [
    clamp(pinCenter[0], startPillX, startPillX + startPillW),
    clamp(pinCenter[1], startPillY, startPillY + pillH),
  ]
  // Speech-bubble tail: triangle from the pill edge nearest the pin,
  // apex on the pin head — the badge reads as attached to the pin even
  // when it sits in open space a little way off.
  const onSideEdge = linkTo[0] <= startPillX || linkTo[0] >= startPillX + startPillW
  const tailBase1: Pt = onSideEdge
    ? [linkTo[0], linkTo[1] - pillH * 0.28]
    : [linkTo[0] - pillH * 0.5, linkTo[1]]
  const tailBase2: Pt = onSideEdge
    ? [linkTo[0], linkTo[1] + pillH * 0.28]
    : [linkTo[0] + pillH * 0.5, linkTo[1]]
  const tailPoints = `${tailBase1[0]},${tailBase1[1]} ${linkFrom[0]},${linkFrom[1]} ${tailBase2[0]},${tailBase2[1]}`

  const elevEntry = Object.entries(ROOMS[dest.floor]).find(([id]) => /elevator/i.test(id))
  const elevFont = Math.round(clamp((13 * cropW) / boxW, 58, 150))
  const elevIconW = Math.round(clamp((16 * cropW) / boxW, 90, 190))
  const elevIconH = Math.round(elevIconW * 1.28)

  return (
    <div className="tv-map-sizer" ref={sizerRef}>
      <div
        className="tv-map tv-map--schematic"
        style={boxStyle}
        role="img"
        aria-label={`Floor map — route to ${shortLabel} on the ${meta.label}`}
      >
        <svg viewBox={`${cropX} ${cropY} ${cropW} ${cropH}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <rect x={cropX} y={cropY} width={cropW} height={cropH} fill="none" />
          {/* Corridors in three architectural passes: soft shadow band,
              white walking surface, dashed centreline. */}
          {corridorPaths.map((pts, i) => (
            <polyline key={`cs-${i}`} points={shiftPts(pts, 10, 14)} className="tv-map-corridor-shadow" />
          ))}
          {corridorPaths.map((pts, i) => (
            <polyline key={`c-${i}`} points={pts} className="tv-map-corridor" />
          ))}
          {corridorPaths.map((pts, i) => (
            <polyline key={`cc-${i}`} points={pts} className="tv-map-corridor-center" />
          ))}

          {/* Walking route on the ground plane, drawn before the raised
              blocks so it realistically passes behind them at corners:
              soft glow, solid core, and ONE bright segment
              continuously travelling from start to destination — the
              moving cue that shows which way to walk. The plain line
              ends at the destination marker (no static arrowhead). */}
          <polyline points={polyline} className="tv-map-route" style={{ strokeWidth: routeGlowW }} />
          <polyline points={polyline} className="tv-map-route-core" style={{ strokeWidth: routeCoreW }} />
          <polyline points={polyline} className="tv-map-route-flow" pathLength={100} style={{ strokeWidth: routeFlowW }} />
          {/* Faces pass: extras, then rooms, destination LAST so nothing
              can draw over it. Labels are a separate pass on top. */}
          {visibleExtras
            .filter((e) => extraHit?.id !== e.id)
            .map((e) => renderBlock(`x-${e.id}`, e.id, e.bbox, e.label, undefined, e.tint, 'faces', true))}
          {visibleRooms
            .filter(([id]) => !isDestRoom(id))
            .map(([id, room]) => renderBlock(id, id, room.bbox, id, subFor(id), roomTint(id), 'faces'))}
          {destExtraVisible &&
            renderBlock(`x-${destExtraVisible.id}`, destExtraVisible.id, destExtraVisible.bbox, destExtraLabel ?? destExtraVisible.label, undefined, 'dest', 'faces', true)}
          {destRoomEntry &&
            renderBlock(destRoomEntry[0], destRoomEntry[0], destRoomEntry[1].bbox, destRoomEntry[0], subFor(destRoomEntry[0]), 'dest', 'faces')}
          {/* Elevator pictogram + label next to the elevator block. */}
          {elevEntry &&
            (() => {
              const bb = schematicBBox(dest.floor, elevEntry[0], false, elevEntry[1].bbox)
              const ix = bb[0] + ((bb[2] - bb[0]) - elevIconW) / 2
              const iy = bb[3] + elevIconW * 0.35
              if (ix < cropX || ix + elevIconW + elevFont * 4.4 > cropX + cropW) return null
              if (iy + elevIconH > cropY + cropH) return null
              if (bb[0] < cropX - 40 || bb[2] > cropX + cropW + 40) return null
              return (
                <g>
                  <rect x={ix} y={iy} width={elevIconW} height={elevIconH} rx={elevIconW * 0.16} fill="#ffffff" stroke="#7fa88f" strokeWidth={Math.max(8, elevIconW * 0.07)} />
                  <polygon
                    points={`${ix + elevIconW * 0.5},${iy + elevIconH * 0.16} ${ix + elevIconW * 0.78},${iy + elevIconH * 0.42} ${ix + elevIconW * 0.22},${iy + elevIconH * 0.42}`}
                    fill="#4a6741"
                  />
                  <polygon
                    points={`${ix + elevIconW * 0.5},${iy + elevIconH * 0.84} ${ix + elevIconW * 0.78},${iy + elevIconH * 0.58} ${ix + elevIconW * 0.22},${iy + elevIconH * 0.58}`}
                    fill="#4a6741"
                  />
                  <text x={ix + elevIconW + elevFont * 0.45} y={iy + elevIconH * 0.62} className="tv-map-elev-label" style={{ fontSize: elevFont }}>
                    ELEVATOR
                  </text>
                </g>
              )
            })()}
          {/* Labels whose anchor falls outside the zoomed frame are
              skipped rather than clamped into visibly wrong spots. */}
          {corridorLabels
            .filter((l) => l.x >= cropX && l.x <= cropX + cropW && l.y >= cropY && l.y <= cropY + cropH)
            .map((l) => (
            <text
              key={l.text}
              x={clamp(
                l.x,
                cropX + l.text.length * corridorFont * 0.5,
                cropX + cropW - l.text.length * corridorFont * 0.5,
              )}
              y={clamp(l.y, cropY + corridorFont * 1.2, cropY + cropH - corridorFont * 0.4)}
              textAnchor="middle"
              className="tv-map-corridor-label"
              strokeWidth={Math.round(corridorFont * 0.16)}
              style={{ fontSize: corridorFont, letterSpacing: '0.32em' }}
            >
              {l.text}
            </text>
          ))}
          {/* Labels pass: every label/door dot on top of all faces. */}
          {visibleExtras.map((e) =>
            renderBlock(`lx-${e.id}`, e.id, e.bbox, extraHit?.id === e.id ? (destExtraLabel ?? e.label) : e.label, undefined, extraHit?.id === e.id ? 'dest' : e.tint, 'labels', true),
          )}
          {visibleRooms.map(([id, room]) =>
            // The source plan has one room keyed "M208 ?" (uncertain
            // number) — show the clean code on the schematic. Rooms whose
            // 3F/4F path ID differs from the staff code (M226→M325 etc.)
            // show the FAQ/staff code so that number exists on the map.
            renderBlock(
              `l-${id}`,
              id,
              room.bbox,
              DISPLAY_CODES[dest.floor]?.[id] ?? (id === 'M208 ?' ? 'M208 N' : id.replace(/\s*\?$/, '')),
              subFor(id),
              isDestRoom(id) ? 'dest' : roomTint(id),
              'labels',
            ),
          )}
          {/* Waypoint dots at every route turn. */}
          {points.slice(1, -1).map(([x, y], i) => (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={Math.round(markerR * 0.42)}
              className="tv-map-waypoint"
              strokeWidth={Math.round(markerR * 0.22)}
            />
          ))}
          {/* Destination teardrop pin icon (head floating off the door
              with a gap from the block border) + soft pulse at the tip. */}
          <circle cx={doorTop[0]} cy={doorTop[1]} r={Math.round(markerR * 0.65)} className="tv-map-pulse" />
          <polygon
            points={destPinPoints}
            className="tv-map-dest-pin"
            strokeWidth={Math.round(destPinHeadR * 0.16)}
            strokeLinejoin="round"
          />
          <circle cx={destPinHead[0]} cy={destPinHead[1]} r={destPinHeadR} className="tv-map-dest-pin" strokeWidth={Math.round(destPinHeadR * 0.16)} />
          <circle cx={destPinHead[0]} cy={destPinHead[1]} r={Math.round(destPinHeadR * 0.42)} className="tv-map-pin-dot" />
          {destBBox && destCaptionFit && destCaptionY < cropY + cropH - 8 && (
            <text
              x={destCaptionX}
              y={destCaptionY}
              textAnchor="middle"
              className="tv-map-dest-caption"
              strokeWidth={Math.round(destFont * 0.18)}
              style={{ fontSize: Math.round(destFont * 0.62), letterSpacing: '0.18em' }}
            >
              DESTINATION
            </text>
          )}
          {!destBBox && (
            <text x={destLabelX} y={destLabelY} textAnchor="middle" className="tv-map-label-dest" style={{ fontSize: destFont }}>
              {shortLabel}
            </text>
          )}
          {/* You-Are-Here location pin + pill. The solid disc under the
              pin covers the route line's round start cap so no stray
              orange tick peeks out below the marker. */}
          <circle cx={startPt[0]} cy={startPt[1]} r={startDotR} fill="#ffffff" stroke="#0a8a44" strokeWidth={Math.round(startDotR * 0.22)} />
          <circle cx={startPt[0]} cy={startPt[1]} r={Math.round(startDotR * 1.55)} className="tv-map-pulse-start" strokeWidth={Math.round(startDotR * 0.22)} />
          <polygon
            points={`${startPt[0] - pinHeadR * 0.72},${pinHeadCy + pinHeadR * 0.55} ${startPt[0] + pinHeadR * 0.72},${pinHeadCy + pinHeadR * 0.55} ${startPt[0]},${startPt[1]}`}
            className="tv-map-pin"
            strokeWidth={Math.round(pinHeadR * 0.16)}
            strokeLinejoin="round"
          />
          <circle cx={startPt[0]} cy={pinHeadCy} r={pinHeadR} className="tv-map-pin" strokeWidth={Math.round(pinHeadR * 0.16)} />
          <circle cx={startPt[0]} cy={pinHeadCy} r={Math.round(pinHeadR * 0.42)} className="tv-map-pin-dot" />
          {/* Speech-bubble tail from the pill edge to the pin head, so
              the callout reads as attached to the elevator/lobby point
              even when it sits in open space a little way off. */}
          <polygon points={tailPoints} className="tv-map-pill-tail" strokeWidth={Math.round(pillFont * 0.14)} strokeLinejoin="round" />
          <rect x={startPillX} y={startPillY} width={startPillW} height={pillH} rx={pillH * 0.32} className="tv-map-start-pill" />
          <text
            x={startPillX + startPillW / 2}
            y={startPillY + pillH * 0.72}
            textAnchor="middle"
            className="tv-map-start-text"
            style={{ fontSize: pillFont }}
          >
            {startText}
          </text>
        </svg>
      </div>
    </div>
  )
}
