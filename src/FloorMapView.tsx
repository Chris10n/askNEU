import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  FLOOR_META,
  VIEW_H,
  VIEW_W,
  computeRoute,
  type MapDestination,
} from './floorMap'

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * Floor-plan navigation view for the TV: the real Main Building floor SVG
 * with the destination room highlighted and an animated dashed route from
 * "You Are Here" (Lobby on the ground floor, Elevator on upper floors) to
 * the destination door — the interaction in the team's sample mockup.
 *
 * The map is sized to fill whatever space its container offers (the
 * answer card gives it all remaining stage height) while keeping the
 * plan's crop aspect ratio, so it stays big and fully visible on small
 * and large screens alike without scrolling.
 */
export default function FloorMap({ dest }: { dest: MapDestination }) {
  const meta = FLOOR_META[dest.floor]
  const target = dest.bbox ? { bbox: dest.bbox } : { pin: dest.pin ?? meta.start }
  const { points, door } = computeRoute(dest.floor, target)
  const polyline = points.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ')

  const shortLabel = dest.roomCode ? `Room ${dest.roomCode}` : dest.label

  // Zoom crop ("malapitan"): frame just the route (start → corridors →
  // destination) with padding, clamped to the plan's drawing area. On a
  // small TV this keeps rooms/labels readable instead of shrinking the
  // whole floor plan into a strip; far destinations naturally zoom out
  // to most of the floor.
  const [cropX, cropY, cropW, cropH] = (() => {
    const [fx, fy, fw, fh] = meta.crop
    const pts: [number, number][] = [meta.start, door, ...points]
    if (dest.bbox) {
      pts.push([dest.bbox[0], dest.bbox[1]], [dest.bbox[2], dest.bbox[3]])
    }
    let zx0 = Math.min(...pts.map((p) => p[0]))
    let zx1 = Math.max(...pts.map((p) => p[0]))
    let zy0 = Math.min(...pts.map((p) => p[1]))
    let zy1 = Math.max(...pts.map((p) => p[1]))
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
    const w = Math.min(zx1 - zx0, fw)
    const h = Math.min(zy1 - zy0, fh)
    zx0 = clamp(zx0, fx, fx + fw - w)
    zy0 = clamp(zy0, fy, fy + fh - h)
    return [zx0, zy0, w, h] as const
  })()
  // Label/marker sizes scale with the zoom crop (u = 1 at full-plan
  // zoom) so a tight close-up does not blow the pill/labels past the
  // crop edges, while a full-floor view keeps the original sizes.
  const u = cropW / 9550
  const destFont = Math.round(330 * u)
  const startFont = Math.round(290 * u)
  const markerR = Math.round(clamp(cropW * 0.013, 64, 120))
  const startDotR = Math.round(clamp(cropW * 0.011, 54, 105))
  const destHalfText = Math.round(shortLabel.length * destFont * 0.34)
  const destLabelY = clamp(
    door[1] > 1400 ? door[1] - destFont * 0.85 : door[1] + destFont * 1.3,
    cropY + destFont * 1.1,
    cropY + cropH - 120,
  )
  const destLabelX = clamp(door[0], cropX + destHalfText, cropX + cropW - destHalfText)

  const startText = meta.startLabel
  const pillH = Math.round(startFont * 1.45)
  const startPillW = Math.round(startText.length * startFont * 0.62 + startFont * 1.1)
  const startPillX = clamp(meta.start[0] - startPillW / 2, cropX + 60, cropX + cropW - startPillW - 60)
  const startPillY = Math.max(cropY + 80, meta.start[1] - pillH - 220 * u - 60)

  // Fit the cropped plan into the offered box, preserving aspect ratio.
  const sizerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = sizerRef.current
    if (!el) return
    const fit = () => {
      const r = el.getBoundingClientRect()
      if (r.width < 10 || r.height < 10) return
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

  // The source sheet is mostly empty margin around the plan; crop to the
  // drawing area (meta.crop) via a transformed <img> under a cropped
  // overlay viewBox so both layers stay registered.
  const imgStyle: CSSProperties = {
    width: `${(VIEW_W / cropW) * 100}%`,
    transform: `translate(${-((cropX / VIEW_W) * 100)}%, ${-((cropY / VIEW_H) * 100)}%)`,
  }
  const boxStyle: CSSProperties = {
    ...(size ? { width: size.w, height: size.h } : { aspectRatio: `${cropW} / ${cropH}`, width: '100%' }),
  }

  return (
    <div className="tv-map-sizer" ref={sizerRef}>
      <div
        className="tv-map"
        style={boxStyle}
        role="img"
        aria-label={`Floor map — route to ${shortLabel} on the ${meta.label}`}
      >
        <img src={`/floors/${meta.file}.svg`} alt="" draggable={false} style={imgStyle} />
        <svg viewBox={`${cropX} ${cropY} ${cropW} ${cropH}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          {dest.d && <path d={dest.d} className="tv-map-highlight" />}
          <polyline points={polyline} className="tv-map-route" />
          {/* Destination marker + pulsing ring */}
          <circle cx={door[0]} cy={door[1]} r={markerR} className="tv-map-pulse" />
          <circle cx={door[0]} cy={door[1]} r={markerR} className="tv-map-marker" />
          <text x={destLabelX} y={destLabelY} textAnchor="middle" className="tv-map-label-dest" style={{ fontSize: destFont }}>
            {shortLabel}
          </text>
          {/* You-Are-Here marker + pill */}
          <circle cx={meta.start[0]} cy={meta.start[1]} r={startDotR} className="tv-map-start-dot" />
          <rect x={startPillX} y={startPillY} width={startPillW} height={pillH} rx={pillH / 2} className="tv-map-start-pill" />
          <text
            x={startPillX + startPillW / 2}
            y={startPillY + pillH * 0.72}
            textAnchor="middle"
            className="tv-map-start-text"
            style={{ fontSize: startFont }}
          >
            {startText}
          </text>
        </svg>
      </div>
    </div>
  )
}
