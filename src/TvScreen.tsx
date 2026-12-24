import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import FloorMap from './FloorMapView'
import { FLOOR_META, findMapDestination } from './floorMap'
import './tv.css'

type TvState = 'idle' | 'thinking' | 'answer' | 'referral'

type TvMessage = {
  id: number
  state: TvState
  question: string | null
  answer: string | null
  office: { name: string; room: string; hours: string } | null
  audioUrl: string | null
  createdAt: string
}

type DisplayOverride = {
  type?: string
  title?: string
  text?: string
  steps?: string[]
  icon?: string
  /** Room/office lookup for the floor-map navigation view, e.g. "M106". */
  room?: string
}

declare global {
  interface Window {
    AskNEUDisplay?: {
      showAnswer: (data?: DisplayOverride) => void
      setListening: () => void
    }
  }
}

// The TV should reflect a finished voice request quickly. Half-second
// polling keeps the display responsive without creating a tight request loop.
const POLL_MS = 500

const STATE_TTL_MS = 45_000
const SOUND_KEY = 'askneu.tv.sound'

const NO_CATCH_TEXT =
  "I didn't catch that. Please tap the devkit and speak clearly, then try again."

const PROCESSING_TIMEOUT_MS = 12_000

const FALLBACK_RESET_MS = 12_000

function SvgIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

const HelpIcon = () => (
  <SvgIcon>
    <circle cx="12" cy="12" r="10" />
    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
    <path d="M12 17h.01" />
  </SvgIcon>
)

const BuildingIcon = () => (
  <SvgIcon>
    <rect x="4" y="3" width="16" height="18" rx="1" />
    <path d="M9 7h2" />
    <path d="M13 7h2" />
    <path d="M9 11h2" />
    <path d="M13 11h2" />
    <path d="M10 21v-3h4v3" />
  </SvgIcon>
)

const PinIcon = () => (
  <SvgIcon>
    <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z" />
    <circle cx="12" cy="10" r="3" />
  </SvgIcon>
)

const InfoIcon = () => (
  <SvgIcon>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </SvgIcon>
)

const VolumeIcon = () => (
  <SvgIcon>
    <path d="M11 5 6 9H3v6h3l5 4V5z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M18.6 5.4a9 9 0 0 1 0 13.2" />
  </SvgIcon>
)

const VolumeOffIcon = () => (
  <SvgIcon>
    <path d="M11 5 6 9H3v6h3l5 4V5z" />
    <path d="m16 9 5 5" />
    <path d="m21 9-5 5" />
  </SvgIcon>
)

const WarningIcon = () => (
  <SvgIcon>
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.7 3.86a2 2 0 0 0-3.41 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </SvgIcon>
)

const MicIcon = () => (
  <SvgIcon>
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" x2="12" y1="19" y2="22" />
  </SvgIcon>
)

const AudioLinesIcon = () => (
  <SvgIcon>
    <path d="M4 10v4" />
    <path d="M8 7v10" />
    <path d="M12 4v16" />
    <path d="M16 7v10" />
    <path d="M20 10v4" />
  </SvgIcon>
)

function AnswerGlyph({ icon, referral }: { icon?: string; referral?: boolean }) {
  if (icon === '📍' || icon === 'pin') return <PinIcon />
  if (icon === '🏢' || icon === 'building' || referral) return <BuildingIcon />
  return <InfoIcon />
}

function LogoSvg() {
  return (
    <svg className="tv-logo-svg" viewBox="0 0 100 100" fill="none" role="img" aria-label="AskNEU Logo">
      <rect x="26" y="10" width="64" height="40" rx="8" fill="#0a8a44" stroke="#ffffff" strokeWidth="3" />
      <path d="M74 50 L88 62 L88 46 Z" fill="#0a8a44" />
      <text x="58" y="37" textAnchor="middle" fill="#ffffff" fontFamily="sans-serif" fontSize="22" fontWeight="700">
        Ask
      </text>
      <rect x="8" y="38" width="66" height="42" rx="8" fill="#c8102e" stroke="#ffffff" strokeWidth="3" />
      <path d="M22 80 L8 92 L8 74 Z" fill="#c8102e" />
      <text x="34" y="66" textAnchor="middle" fill="#ffffff" fontFamily="sans-serif" fontSize="21" fontWeight="700">
        NEU
      </text>
      <text x="61" y="65" textAnchor="middle" fill="#ffffff" fontFamily="sans-serif" fontSize="22" fontWeight="700">
        ?
      </text>
    </svg>
  )
}

function readSoundPreference() {
  try {
    return window.localStorage.getItem(SOUND_KEY) === 'on'
  } catch {
    return false
  }
}

function turnClass(answer: string | null | undefined) {
  const length = answer?.length ?? 0

  if (length > 240) return 'tv-card dense'
  if (length > 140) return 'tv-card cozy'

  return 'tv-card'
}

function formatTime(date: Date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export default function TvScreen() {
  const [message, setMessage] = useState<TvMessage | null>(null)
  const [online, setOnline] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const [soundOn, setSoundOn] = useState(readSoundPreference)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const [override, setOverride] = useState<DisplayOverride | null>(null)

  const lastId = useRef<number | null>(null)

  const shownAt = useRef<{ id: number; at: number } | null>(null)
  const wasWelcome = useRef(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const answerScrollRef = useRef<HTMLDivElement | null>(null)
  const soundOnRef = useRef(soundOn)
  const audioLeaderRef = useRef(false)
  const lastPlayedIdRef = useRef<number | null>(null)
  const tabIdRef = useRef(`tv-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`)

  useEffect(() => {
    soundOnRef.current = soundOn
  }, [soundOn])

  // One speaker per browser: tabs of this page elect a single audio
  // leader via a localStorage lease, so the same answer can never
  // sound twice from two windows (e.g. laptop tab plus a mirrored or
  // duplicated TV tab). The lease heartbeats every second and expires
  // after 3 s, so another tab takes over if the leader closes.
  useEffect(() => {
    const LEASE_KEY = 'askneu-tv-audio-leader'
    const STALE_MS = 3000

    const claim = () => {
      const now = Date.now()
      let lease: { id?: string; ts?: number } | null = null
      try {
        lease = JSON.parse(window.localStorage.getItem(LEASE_KEY) || 'null')
      } catch {
        lease = null
      }
      if (!lease || lease.id === tabIdRef.current || now - (lease.ts ?? 0) > STALE_MS) {
        try {
          window.localStorage.setItem(LEASE_KEY, JSON.stringify({ id: tabIdRef.current, ts: now }))
        } catch {
        }
        audioLeaderRef.current = true
      } else {
        audioLeaderRef.current = false
      }
    }

    claim()
    const timer = window.setInterval(claim, 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const previous = document.title
    document.title = 'AskNEU · TV'
    return () => {
      document.title = previous
    }
  }, [])

  useEffect(() => {
    window.AskNEUDisplay = {
      showAnswer: (data = {}) => setOverride(data),
      setListening: () => setOverride(null),
    }
    return () => {
      delete window.AskNEUDisplay
    }
  }, [])

  // The TV speaks only the published MP3 voice. Browser speechSynthesis
  // is never used: it sounded like a second speaker next to the clips,
  // and could even keep talking underneath a clip. A turn without audio
  // shows its text silently rather than switching voices.
  const playMessage = useCallback((turn: TvMessage) => {
    window.speechSynthesis?.cancel()

    const audio = audioRef.current
    if (!audio) return

    audio.pause()

    if (!soundOnRef.current || !turn.audioUrl) return
    if (!audioLeaderRef.current) return
    if (lastPlayedIdRef.current === turn.id) return

    lastPlayedIdRef.current = turn.id

    audio.volume = 1
    if (audio.src !== turn.audioUrl) {
      audio.src = turn.audioUrl
    }
    audio.currentTime = 0
    void audio
      .play()
      .then(() => setSoundBlocked(false))
      .catch(() => setSoundBlocked(true))
  }, [])

  useEffect(() => {
    let active = true

    async function fetchLatest() {
      try {
        return await fetch('/api/tv/latest', { cache: 'no-store' })
      } catch {
        return fetch('/api/tv/latest')
      }
    }

    async function poll() {
      try {
        const response = await fetchLatest()

        if (!response.ok) {
          throw new Error(`TV feed responded ${response.status}`)
        }

        const data = (await response.json()) as { message: TvMessage | null }

        if (!active) {
          return
        }

        setOnline(true)

        if (data.message && data.message.id !== lastId.current) {
          const firstPoll = lastId.current === null
          lastId.current = data.message.id
          setMessage(data.message)
          setOverride(null)
          shownAt.current = { id: data.message.id, at: Date.now() }

          if (firstPoll) {
            return
          }

          if (data.message.state === 'thinking' || data.message.state === 'idle') {
            audioRef.current?.pause()
            window.speechSynthesis?.cancel()
            return
          }

          if (data.message.state === 'answer' || data.message.state === 'referral') {
            playMessage(data.message)
          }
        }
      } catch {
        if (active) {
          setOnline(false)
        }
      }
    }

    void poll()
    const timer = window.setInterval(() => void poll(), POLL_MS)
    const clock = window.setInterval(() => setNow(Date.now()), 1000)

    const repoll = () => void poll()
    const repollIfVisible = () => {
      if (!document.hidden) {
        void poll()
      }
    }
    window.addEventListener('online', repoll)
    document.addEventListener('visibilitychange', repollIfVisible)

    return () => {
      active = false
      window.clearInterval(timer)
      window.clearInterval(clock)
      window.removeEventListener('online', repoll)
      document.removeEventListener('visibilitychange', repollIfVisible)
    }
  }, [playMessage])

  function toggleSound() {

    if (soundOn && soundBlocked) {
      setSoundBlocked(false)
      if (message) playMessage(message)
      return
    }

    const next = !soundOn

    setSoundOn(next)
    soundOnRef.current = next
    setSoundBlocked(false)
    try {
      window.localStorage.setItem(SOUND_KEY, next ? 'on' : 'off')
    } catch {

    }

    if (!next) {
      audioRef.current?.pause()
      window.speechSynthesis?.cancel()
      return
    }

    if (message) {
      if (message.audioUrl && audioRef.current && audioLeaderRef.current) {
        audioRef.current.src = message.audioUrl
        audioRef.current.currentTime = 0
        void audioRef.current
          .play()
          .then(() => setSoundBlocked(false))
          .catch(() => setSoundBlocked(true))
      }
    }
  }

  const age = message ? now - Date.parse(message.createdAt) : 0
  const expired =
    message !== null && message.state === 'thinking' && age > STATE_TTL_MS
  const polledState: TvState | 'none' = !message || expired ? 'none' : message.state
  const state: TvState | 'none' = override ? 'answer' : polledState
  const soundLabel = !soundOn ? 'Enable sound' : soundBlocked ? 'Tap for sound' : 'Sound on'

  const shownMs =
    message && shownAt.current?.id === message.id ? now - shownAt.current.at : 0
  const isNoCatch =
    !override && polledState === 'referral' && message?.answer === NO_CATCH_TEXT
  const isGenericFallback =
    !override && polledState === 'referral' && message !== null && !message.office
  const fallbackExpired = isGenericFallback && shownMs > FALLBACK_RESET_MS
  const thinkingTimedOut =
    !override && polledState === 'thinking' && shownMs > PROCESSING_TIMEOUT_MS
  const thinkingExpired =
    !override &&
    polledState === 'thinking' &&
    shownMs > PROCESSING_TIMEOUT_MS + FALLBACK_RESET_MS

  const showWelcome =
    state === 'none' || state === 'idle' || fallbackExpired || thinkingExpired
  const showProcessing = state === 'thinking' && !thinkingTimedOut && !thinkingExpired
  const showTimeoutFallback =
    !override && polledState === 'thinking' && thinkingTimedOut && !thinkingExpired
  const showFallback = isNoCatch && !fallbackExpired
  const showNoMatch = isGenericFallback && !isNoCatch && !fallbackExpired
  const fallbackKind = showTimeoutFallback
    ? 'timeout'
    : showFallback
      ? 'nocatch'
      : showNoMatch
        ? 'nomatch'
        : null
  const accentPill =
    online &&
    !override &&
    ((state === 'thinking' && !thinkingExpired) || showFallback || showNoMatch)

  useEffect(() => {
    if (showWelcome && !wasWelcome.current) {
      audioRef.current?.pause()
      window.speechSynthesis?.cancel()
    }
    wasWelcome.current = showWelcome
  }, [showWelcome])

  const statusText = !online
    ? 'RECONNECTING…'
    : override
      ? (override.type || 'AskNEU Response').toUpperCase()
      : fallbackKind === 'timeout'
        ? 'TIMED OUT'
        : fallbackKind === 'nocatch'
          ? "DIDN'T CATCH THAT"
          : showNoMatch
            ? 'NO MATCH FOUND'
            : fallbackExpired || thinkingExpired
              ? 'READY'
              : state === 'thinking'
                ? 'PROCESSING...'
                : state === 'answer'
                  ? 'ANSWER DISPLAY'
                  : state === 'referral'
                    ? 'OFFICE INFORMATION'
                    : 'READY'

  const answerIcon = override?.icon
  const answerType = override
    ? override.type || 'AskNEU Response'
    : state === 'referral'
      ? 'Office Referral'
      : 'Collected Information'
  const answerTitle = override
    ? override.title || 'Here is the information you requested.'
    : message?.question || 'Here is the information you requested.'
  const answerText = (
    override
      ? override.text || ''
      : showNoMatch
        ? "Sorry, I couldn't find an answer. Please try asking the Information Desk on the 2nd Floor."
        : message?.answer || ''
  ).replace(/\s*\(\s*not specified\s*\)/gi, '')
  // Floor-map navigation: when the finished turn is about a room/office,
  // show the highlighted floor plan with the route from "You Are Here".
  const mapDest =
    (state === 'answer' || state === 'referral') && !showNoMatch
      ? findMapDestination({
          officeName: override ? undefined : message?.office?.name,
          officeRoom: override?.room ?? message?.office?.room,
          question: answerTitle,
          answerText,
        })
      : undefined
  const routeStep = mapDest
    ? `Follow the orange route from “You Are Here” to ${mapDest.label}.`
    : ''
  const officePlaceholders = (value: string) =>
    !value.trim() || value.trim() === '—' || /not specified/i.test(value)
  const stepOfficeName = mapDest?.label || message?.office?.name || ''
  const officeRoom = message?.office
    ? mapDest?.roomCode || message.office.room
    : ''
  const officeRoomStep = officeRoom.replace(/^room\s*/i, '').trim()
  const officeSteps = message?.office
    ? [
        `Go to the ${stepOfficeName}.`,
        ...(!officePlaceholders(officeRoom)
          ? [`Room: ${officeRoomStep}.`]
          : []),
        ...(!officePlaceholders(message.office.hours)
          ? [`Open hours: ${message.office.hours}.`]
          : []),
      ]
    : []
  const answerSteps = override
    ? override.steps || (mapDest ? [routeStep] : [])
    : mapDest
      ? [routeStep, ...officeSteps]
      : officeSteps
  const answerScrollKey = [answerTitle, answerText, ...answerSteps].join('\u0000')

  // Long answers are shown on a TV with no mouse or scrollbar. Scroll only
  // the answer panel, slowly enough to follow the spoken response, while
  // keeping the header, footer and (when present) floor map fixed in place.
  // The cycle deliberately pauses at both ends so the first and final steps
  // are readable, then repeats without any user interaction.
  useEffect(() => {
    const panel = answerScrollRef.current
    if (!panel || showWelcome || showProcessing || fallbackKind) return

    const maxScroll = panel.scrollHeight - panel.clientHeight
    panel.scrollTop = 0
    if (maxScroll <= 4) return

    const TOP_PAUSE_MS = 1400
    const BOTTOM_PAUSE_MS = 3000
    const audio = audioRef.current
    const audioSeconds = audio && Number.isFinite(audio.duration) ? audio.duration : 0
    const scrollSeconds = audioSeconds > 0 ? Math.max(18, audioSeconds - 1) : 30
    const pixelsPerSecond = Math.max(12, Math.min(26, maxScroll / scrollSeconds))

    let phase: 'top' | 'scrolling' | 'bottom' = 'top'
    let phaseStartedAt = performance.now()
    let position = 0
    let previousAt = phaseStartedAt
    let frame = 0

    const tick = (now: number) => {
      const elapsed = now - phaseStartedAt

      if (phase === 'top' && elapsed >= TOP_PAUSE_MS) {
        phase = 'scrolling'
        phaseStartedAt = now
        previousAt = now
      } else if (phase === 'scrolling') {
        // Keep fractional progress so slow TV scrolling does not stall from
        // repeatedly rounding a sub-pixel scrollTop back to the same value.
        position = Math.min(maxScroll, position + (now - previousAt) * pixelsPerSecond / 1000)
        panel.scrollTop = Math.round(position)
        previousAt = now

        if (position >= maxScroll) {
          panel.scrollTop = maxScroll
          phase = 'bottom'
          phaseStartedAt = now
        }
      } else if (phase === 'bottom' && elapsed >= BOTTOM_PAUSE_MS) {
        position = 0
        panel.scrollTop = 0
        phase = 'top'
        phaseStartedAt = now
        previousAt = now
      }

      frame = window.requestAnimationFrame(tick)
    }

    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [answerScrollKey, fallbackKind, showProcessing, showWelcome])

  return (
    <div className="tv">
      <audio ref={audioRef} preload="auto" hidden />

      <header className="tv-head">
        <div className="tv-brand">
          <LogoSvg />
          <div className="tv-university">
            NEW ERA UNIVERSITY
            <span className="tv-university-sub">Campus Information Assistant</span>
          </div>
        </div>

        <div className="tv-head-right">
          <button
            type="button"
            className={soundBlocked ? 'tv-sound blocked' : 'tv-sound'}
            onClick={toggleSound}
            aria-pressed={soundOn}
            title={soundOn ? 'Mute the TV voice' : 'Allow the TV to speak answers'}
          >
            <span className="tv-sound-ico" aria-hidden="true">{soundOn ? <VolumeIcon /> : <VolumeOffIcon />}</span>
            {soundLabel}
          </button>
          <div className={accentPill ? 'tv-pill processing' : 'tv-pill'} role="status">
            <span
              className={!online ? 'tv-dot offline' : accentPill ? 'tv-dot processing' : 'tv-dot'}
              aria-hidden="true"
            />
            <span>{statusText}</span>
          </div>
        </div>
      </header>

      <main className="tv-stage" aria-live="polite">
        {/* Standby is a plain welcome billboard: the "Listening..." state
            belongs to the devkit (the microphone), never to the TV. The TV
            only knows Processing answer... -> the finished information. */}
        {showWelcome && (
          <>
            <p className="tv-eyebrow">New Era University · Campus Information Assistant</p>
            <h1 className="tv-title">
              Welcome to <span>AskNEU</span>
            </h1>
            <p className="tv-subtitle">Your Smart Campus Assistant</p>
            <p className="tv-hero-hint">
              <span className="tv-hero-hint-ico" aria-hidden="true"><MicIcon /></span>
              Tap the mic on the kiosk, then ask your question out loud
            </p>
            <ol className="tv-hero-steps">
              <li><b>1</b><span className="tv-hero-step-ico" aria-hidden="true"><MicIcon /></span> Tap the microphone</li>
              <li><b>2</b><span className="tv-hero-step-ico" aria-hidden="true"><HelpIcon /></span> Ask your question</li>
              <li><b>3</b><span className="tv-hero-step-ico" aria-hidden="true"><AudioLinesIcon /></span> Read &amp; listen to the answer here</li>
            </ol>
          </>
        )}

        {showProcessing && (
          <>
            <p className="tv-eyebrow">New Era University · Campus Information Assistant</p>
            <h1 className="tv-title">
              Welcome to <span>AskNEU</span>
            </h1>
            <p className="tv-subtitle">Your Smart Campus Assistant</p>

            <div className="tv-dots-loader" role="status" aria-label="Processing answer">
              <i />
              <i />
              <i />
            </div>

            <h2 className="tv-processing-title">Processing answer...</h2>
            <p className="tv-processing-sub">Please wait a moment.</p>
          </>
        )}

        {fallbackKind && (
          <article className="tv-card tv-card--fallback">
            <div className="tv-card-head tv-card-head--fallback">
              <span className="tv-card-symbol" aria-hidden="true">
                <WarningIcon />
              </span>
              <h2>
                {fallbackKind === 'nocatch'
                  ? "Didn't Catch That"
                  : fallbackKind === 'nomatch'
                    ? 'No Answer Found'
                    : 'Taking Too Long'}
              </h2>
              {message && (
                <time className="tv-card-time" dateTime={message.createdAt}>
                  {formatTime(new Date(message.createdAt))}
                </time>
              )}
            </div>
            <div className="tv-card-body">
              <div className="tv-card-icon tv-card-icon--fallback" aria-hidden="true">
                <WarningIcon />
              </div>
              <div className="tv-card-content">
                <h3>
                  {fallbackKind === 'nocatch'
                    ? "Didn't catch that."
                    : fallbackKind === 'nomatch'
                      ? 'No match found.'
                      : 'Sorry, this is taking too long.'}
                </h3>
                <p className="tv-card-text">
                  {fallbackKind === 'nocatch'
                    ? 'Please tap the devkit and speak clearly, then try again.'
                    : fallbackKind === 'nomatch'
                      ? "Sorry, I couldn't find an answer. Please try asking the Information Desk on the 2nd Floor."
                      : 'Please try again in a moment.'}
                </p>
                <p className="tv-fallback-reset">Returning to the welcome screen in a few seconds…</p>
              </div>
            </div>
          </article>
        )}

        {(state === 'answer' || state === 'referral') && !showFallback && !showNoMatch && !fallbackExpired && (
          <article className={`${turnClass(answerText)}${mapDest ? ' tv-card--with-map' : ''}`}>
            <div className="tv-card-head">
              <span className="tv-card-symbol" aria-hidden="true">
                <AnswerGlyph icon={answerIcon} referral={state === 'referral'} />
              </span>
              <h2>{answerType}</h2>
              {mapDest && <span className="tv-map-floor">{FLOOR_META[mapDest.floor].label}</span>}
              {message && !override && (
                <time className="tv-card-time" dateTime={message.createdAt}>
                  {formatTime(new Date(message.createdAt))}
                </time>
              )}
            </div>
            <div className="tv-card-body" ref={answerScrollRef}>
              <div className="tv-card-icon" aria-hidden="true">
                <AnswerGlyph icon={answerIcon} referral={state === 'referral'} />
              </div>
              <div className="tv-card-content">
                <h3>{answerTitle}</h3>
                {answerText && <p className="tv-card-text">{answerText}</p>}
                {answerSteps.length > 0 && (
                  <ol className="tv-steps">
                    {answerSteps.map((step, index) => (
                      <li key={index}>
                        <b aria-hidden="true">{index + 1}</b>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
            {mapDest && (
              <div className="tv-map-wrap">
                <FloorMap dest={mapDest} />
              </div>
            )}
          </article>
        )}
      </main>

      <footer className="tv-foot">
        <div className="tv-foot-row">
          <span className="tv-foot-brand">NEW ERA UNIVERSITY</span>
          <span className="tv-foot-meta">
            <span>
              {soundOn
                ? 'Answers come from published university FAQs'
                : 'Tap “Enable sound” once so the TV can speak each answer'}
            </span>
            <span className="tv-clock">{formatTime(new Date(now))}</span>
          </span>
        </div>
      </footer>
    </div>
  )
}
