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
  const [cropX, cropY, cropW, cropH] = meta.crop
  const destLabelY = clamp(
    door[1] > 1400 ? door[1] - 280 : door[1] + 430,
    cropY + 360,
    cropY + cropH - 120,
  )
  const destLabelX = clamp(door[0], cropX + 750, cropX + cropW - 750)

  const startText = meta.startLabel
  const startPillW = startText.length * 168 + 300
  const startPillX = clamp(meta.start[0] - startPillW / 2, cropX + 60, cropX + cropW - startPillW - 60)
  const startPillY = Math.max(cropY + 80, meta.start[1] - 520)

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
          <circle cx={door[0]} cy={door[1]} r={115} className="tv-map-pulse" />
          <circle cx={door[0]} cy={door[1]} r={115} className="tv-map-marker" />
          <text x={destLabelX} y={destLabelY} textAnchor="middle" className="tv-map-label-dest">
            {shortLabel}
          </text>
          {/* You-Are-Here marker + pill */}
          <circle cx={meta.start[0]} cy={meta.start[1]} r={105} className="tv-map-start-dot" />
          <rect x={startPillX} y={startPillY} width={startPillW} height={340} rx={170} className="tv-map-start-pill" />
          <text
            x={startPillX + startPillW / 2}
            y={startPillY + 235}
            textAnchor="middle"
            className="tv-map-start-text"
          >
            {startText}
          </text>
        </svg>
      </div>
    </div>
  )
}
