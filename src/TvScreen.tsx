import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import './tv.css'

// The TV half of the kiosk. The ESP32 is the microphone: it sends the question
// and nothing else. This screen polls the last turn, renders the answer large
// enough to read across a lobby, and speaks the answer through the TV speaker.
// It holds no state worth losing, so a reload is always safe.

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

// The standalone TV page (tv-ui/tv-display.html) exposes this same API so a
// page can be driven by hand for a demo: AskNEUDisplay.showAnswer({...}) /
// AskNEUDisplay.setListening(). On the live screen it renders an override
// card until the next real turn arrives from the backend.
type DisplayOverride = {
  type?: string
  title?: string
  text?: string
  steps?: string[]
  icon?: string
}

declare global {
  interface Window {
    AskNEUDisplay?: {
      showAnswer: (data?: DisplayOverride) => void
      setListening: () => void
    }
  }
}

const POLL_MS = 1200
// A kiosk that dies mid-question must not leave the TV on "Processing
// answer..." forever.
const STATE_TTL_MS = 45_000
const SOUND_KEY = 'askneu.tv.sound'

// Must match NO_CATCH_TEXT in packages/core/src/answer.ts (that module pulls
// in node:crypto, so the TV cannot import it into the browser bundle).
const NO_CATCH_TEXT =
  "I didn't catch that. Please tap the devkit and speak clearly, then try again."
// No answer within this long while processing -> timed-out fallback.
const PROCESSING_TIMEOUT_MS = 12_000
// Fallback cards return to the welcome screen after this long on screen.
const FALLBACK_RESET_MS = 12_000
// Always offered on fallback cards, even when no FAQ matched. Tapping one
// opens its detail view; places are only stated where the published FAQs
// state them — never invented.
const OFFICE_DIRECTORY = [
  {
    name: 'Registrar',
    place: null,
    detail:
      'Student records and enrollment verification. See the enrollment steps, or ask at the Information Desk.',
  },
  {
    name: 'Admissions Office',
    place: 'Room M106, 1st Floor, Main Building',
    detail: 'New applicants and transferees submit and validate admission requirements here.',
  },
  {
    name: 'Cashier',
    place: 'Room 202 (M201–M202), 2nd Floor, Main Building',
    detail: 'Payments for tuition and miscellaneous fees; issuance of your Certificate of Matriculation.',
  },
  {
    name: 'University Clinic',
    place: 'Room M235, 2nd Floor, Main Building',
    detail: 'Medical consultations and clearance.',
  },
  {
    name: 'Student Affairs (OSA)',
    place: null,
    detail: 'Student concerns and campus conduct. For visitor dress code, see the visitor guidelines.',
  },
]

// Inline stroke icons (24px grid), drawn here so the TV screen has no icon
// font or emoji to depend on — they stay crisp at any TV size.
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

const GraduationCapIcon = () => (
  <SvgIcon>
    <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
    <path d="M6 12v5c3 3 9 3 12 0v-5" />
  </SvgIcon>
)

const DocumentIcon = () => (
  <SvgIcon>
    <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
    <line x1="9" y1="6" x2="15" y2="6" />
    <line x1="9" y1="10" x2="15" y2="10" />
    <line x1="9" y1="14" x2="15" y2="14" />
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

// Legacy standalone-page demos pass an emoji in `icon` ("📍"); map the known
// ones to the matching SVG so nothing renders as a colour emoji on the TV.
const WarningIcon = () => (
  <SvgIcon>
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.7 3.86a2 2 0 0 0-3.41 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </SvgIcon>
)

function AnswerGlyph({ icon, referral }: { icon?: string; referral?: boolean }) {
  if (icon === '📍' || icon === 'pin') return <PinIcon />
  if (icon === '🏢' || icon === 'building' || referral) return <BuildingIcon />
  return <InfoIcon />
}

// AskNEU speech-bubble logo as inline SVG, so it stays crisp on a 4K TV.
function LogoSvg() {
  return (
    <svg className="tv-logo-svg" viewBox="0 0 100 100" fill="none" role="img" aria-label="AskNEU Logo">
      <rect x="26" y="10" width="64" height="40" rx="8" fill="#187a2e" stroke="#ffffff" strokeWidth="3" />
      <path d="M74 50 L88 62 L88 46 Z" fill="#187a2e" />
      <text x="58" y="37" textAnchor="middle" fill="#ffffff" fontFamily="sans-serif" fontSize="22" fontWeight="700">
        Ask
      </text>
      <rect x="8" y="38" width="66" height="42" rx="8" fill="#7d190c" stroke="#ffffff" strokeWidth="3" />
      <path d="M22 80 L8 92 L8 74 Z" fill="#7d190c" />
      <text x="34" y="66" textAnchor="middle" fill="#ffffff" fontFamily="sans-serif" fontSize="21" fontWeight="700">
        NEU
      </text>
      <text x="61" y="65" textAnchor="middle" fill="#ffffff" fontFamily="sans-serif" fontSize="22" fontWeight="700">
        ?
      </text>
    </svg>
  )
}

const TOPICS: Array<{ icon: ReactNode; label: string }> = [
  { icon: <HelpIcon />, label: 'FAQs' },
  { icon: <DocumentIcon />, label: 'Office Directory' },
  { icon: <GraduationCapIcon />, label: 'Enrollment' },
  { icon: <PinIcon />, label: 'Campus Information' },
]

function readSoundPreference() {
  try {
    return window.localStorage.getItem(SOUND_KEY) === 'on'
  } catch {
    return false
  }
}

// Staff answers vary from one line to a paragraph. Scaling the card text to
// the length keeps a short answer dramatic and a long one fully on screen,
// with no page-level scrollbar on a TV nobody can reach.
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
  // Office picked from a fallback card's directory; its own 12 s window
  // replaces the message timer while it is open.
  const [selectedOffice, setSelectedOffice] = useState<string | null>(null)
  const [selectedAt, setSelectedAt] = useState<number | null>(null)
  const lastId = useRef<number | null>(null)
  // When the current turn first appeared on screen; drives the processing
  // timeout and the fallback auto-reset below.
  const shownAt = useRef<{ id: number; at: number } | null>(null)
  const wasWelcome = useRef(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const soundOnRef = useRef(soundOn)

  useEffect(() => {
    soundOnRef.current = soundOn
  }, [soundOn])

  // A TV tab should be identifiable in a sea of staff console tabs.
  useEffect(() => {
    const previous = document.title
    document.title = 'AskNEU · TV'
    return () => {
      document.title = previous
    }
  }, [])

  // Bridge for the standalone page's API (see DisplayOverride above). The
  // override only lasts until the next real poll result replaces it.
  useEffect(() => {
    window.AskNEUDisplay = {
      showAnswer: (data = {}) => setOverride(data),
      setListening: () => setOverride(null),
    }
    return () => {
      delete window.AskNEUDisplay
    }
  }, [])

  // The TV is the only speaker for answers: devkit audio is input + short
  // cues. Prefer the server-generated MP3 (playMessage below); this is the
  // fallback voice for referrals/lists that have no clip. Browsers require a
  // prior user gesture (the Enable sound tap) before either may sound —
  // blocked attempts surface as the pulsing "Tap for sound" button.
  const speak = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return

    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'en-US'
    utterance.rate = 0.95
    utterance.pitch = 1
    utterance.volume = 1
    // Some TV engines stay silent on the implicit default voice; pick an
    // explicit English voice when the engine offers one.
    const voices = window.speechSynthesis.getVoices()
    const voice =
      voices.find((candidate) => candidate.lang?.toLowerCase() === 'en-us') ??
      voices.find((candidate) => candidate.lang?.toLowerCase().startsWith('en')) ??
      voices.find((candidate) => candidate.default)
    if (voice) {
      utterance.voice = voice
    }
    utterance.onerror = (event) => {
      console.warn('AskNEU TV speech failed:', event.error)
    }
    window.speechSynthesis.speak(utterance)
  }, [])

  const playMessage = useCallback((turn: TvMessage) => {
    if (!soundOnRef.current) return

    const audio = audioRef.current

    if (turn.audioUrl && audio) {
      audio.pause()
      audio.volume = 1
      if (audio.src !== turn.audioUrl) {
        audio.src = turn.audioUrl
      }
      audio.currentTime = 0
      void audio
        .play()
        .then(() => setSoundBlocked(false))
        .catch(() => setSoundBlocked(true))
      return
    }

    // Referrals have no pre-generated clip, so the TV's own voice reads them.
    if (turn.answer) speak(turn.answer)
  }, [speak])

  useEffect(() => {
    let active = true

    // Deliberately no AbortSignal/cache options on the first attempt's
    // options alone: several smart-TV browsers throw on fetch options they
    // do not recognise (signal, cache modes), which would leave the TV on
    // RECONNECTING forever even though the API is healthy. The `active`
    // flag already prevents setState after unmount, so an abort is not
    // needed for correctness here.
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

        // Only repaint on a new turn: identical polls must not restart the
        // waiting animation or replay the answer.
        if (data.message && data.message.id !== lastId.current) {
          const firstPoll = lastId.current === null
          lastId.current = data.message.id
          setMessage(data.message)
          setOverride(null)
          shownAt.current = { id: data.message.id, at: Date.now() }
          setSelectedOffice(null)
          setSelectedAt(null)

          if (firstPoll) {
            return
          }

          if (data.message.state === 'thinking') {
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

    // TV browsers throttle timers in the background and drop the network on
    // sleep; poll immediately when the connection or visibility comes back
    // instead of waiting for the next tick.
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

  function selectOffice(office: (typeof OFFICE_DIRECTORY)[number]) {
    setSelectedOffice(office.name)
    setSelectedAt(Date.now())
    if (soundOn) {
      speak(`${office.name}. ${office.place ? `${office.place}. ` : ''}${office.detail}`)
    }
  }

  function toggleSound() {
    // A blocked autoplay is retried with this click instead of muting: the
    // button says "Tap for sound", so it must do exactly that.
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
      // Private browsing can refuse storage; the button still works this visit.
    }

    if (!next) {
      audioRef.current?.pause()
      window.speechSynthesis?.cancel()
      return
    }

    // The click itself is the gesture browsers require before audio may play.
    if (message) {
      if (message.audioUrl && audioRef.current) {
        audioRef.current.src = message.audioUrl
        audioRef.current.currentTime = 0
        void audioRef.current
          .play()
          .then(() => setSoundBlocked(false))
          .catch(() => setSoundBlocked(true))
      } else if (message.answer) {
        speak(message.answer)
      }
    }
  }

  const age = message ? now - Date.parse(message.createdAt) : 0
  const expired =
    message !== null && message.state === 'thinking' && age > STATE_TTL_MS
  const polledState: TvState | 'none' = !message || expired ? 'none' : message.state
  const state: TvState | 'none' = override ? 'answer' : polledState
  const soundLabel = !soundOn ? 'Enable sound' : soundBlocked ? 'Tap for sound' : 'Sound on'

  // Fallback variants: a generic referral (no office) is either "didn't catch
  // that" (empty transcript) or "no match" (nothing published fits), and a
  // processing turn that produces nothing for PROCESSING_TIMEOUT_MS becomes
  // the timed-out fallback. Both fallbacks auto-reset to welcome after
  // FALLBACK_RESET_MS on screen so the TV never sits on an error.
  const shownMs =
    message && shownAt.current?.id === message.id ? now - shownAt.current.at : 0
  const isNoCatch =
    !override && polledState === 'referral' && message?.answer === NO_CATCH_TEXT
  const isGenericFallback =
    !override && polledState === 'referral' && message !== null && !message.office
  const fallbackShownMs =
    selectedOffice && selectedAt ? now - selectedAt : shownMs
  const fallbackExpired = isGenericFallback && fallbackShownMs > FALLBACK_RESET_MS
  const selectedOfficeInfo =
    OFFICE_DIRECTORY.find((office) => office.name === selectedOffice) ?? null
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
  const showFallback = isGenericFallback && !fallbackExpired
  const fallbackKind = showTimeoutFallback
    ? 'timeout'
    : showFallback
      ? isNoCatch
        ? 'nocatch'
        : 'nomatch'
      : null
  const amberPill =
    online &&
    !override &&
    ((state === 'thinking' && !thinkingExpired) || showFallback)

  // Returning to the welcome screen stops any TV voice still playing
  // (fallback auto-reset, thinking expiry, or clearing an override).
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
          : fallbackKind === 'nomatch'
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

  // Seeded offices carry "Not specified" hours until staff fill them in;
  // never read that placeholder out on the TV.
  const officePlaceholders = (value: string) =>
    !value.trim() || value.trim() === '—' || /not specified/i.test(value)
  const officeSteps = message?.office
    ? [
        `Go to the ${message.office.name}.`,
        ...(!officePlaceholders(message.office.room)
          ? [`Room: ${message.office.room}.`]
          : []),
        ...(!officePlaceholders(message.office.hours)
          ? [`Open hours: ${message.office.hours}.`]
          : []),
      ]
    : []

  const answerIcon = override?.icon
  const answerType = override
    ? override.type || 'AskNEU Response'
    : state === 'referral'
      ? 'Office Referral'
      : 'Collected Information'
  const answerTitle = override
    ? override.title || 'Here is the information you requested.'
    : message?.question || 'Here is the information you requested.'
  const answerText = override ? override.text || '' : message?.answer || ''
  const answerSteps = override ? override.steps || [] : officeSteps

  return (
    <div className="tv">
      <audio ref={audioRef} preload="auto" hidden />

      <svg className="tv-wave-top" viewBox="0 0 600 220" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="tvTopGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#6b0f1a" />
            <stop offset="100%" stopColor="#a8322d" />
          </linearGradient>
        </defs>
        <path d="M0,0 L600,0 C480,140 240,180 0,210 Z" fill="url(#tvTopGrad)" />
      </svg>

      <svg className="tv-wave-bottom" viewBox="0 0 450 150" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="tvBotGrad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#c95b2b" />
            <stop offset="100%" stopColor="#7a111d" />
          </linearGradient>
        </defs>
        <path d="M0,150 C140,120 260,30 450,0 L450,150 Z" fill="url(#tvBotGrad)" />
      </svg>

      <header className="tv-head">
        <div className="tv-brand">
          <LogoSvg />
          <div className="tv-university">
            NEW ERA
            <br />
            UNIVERSITY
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
          <div className={amberPill ? 'tv-pill processing' : 'tv-pill'} role="status">
            <span
              className={!online ? 'tv-dot offline' : amberPill ? 'tv-dot processing' : 'tv-dot'}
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
            <h1 className="tv-title">
              Welcome to <span>AskNEU</span>
            </h1>
            <p className="tv-subtitle">Your Smart Campus Assistant</p>
          </>
        )}

        {showProcessing && (
          <>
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
                  : fallbackKind === 'timeout'
                    ? 'Taking Too Long'
                    : 'No Match Found'}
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
                    : fallbackKind === 'timeout'
                      ? 'Sorry, this is taking too long.'
                      : "Sorry, I couldn't find an answer to that."}
                </h3>
                {fallbackKind === 'nomatch' && message?.question && (
                  <p className="tv-fallback-question">&ldquo;{message.question}&rdquo;</p>
                )}
                <p className="tv-card-text">
                  {fallbackKind === 'nocatch'
                    ? 'Please tap the devkit and speak clearly, then try again.'
                    : fallbackKind === 'timeout'
                      ? 'Please try again in a moment, or visit the Information Desk / Student Affairs Office for assistance.'
                      : 'Please try rephrasing your question, or visit the Information Desk / Student Affairs Office for assistance.'}
                </p>
                {selectedOfficeInfo ? (
                  <>
                    <p className="tv-fallback-office-name">{selectedOfficeInfo.name}</p>
                    {selectedOfficeInfo.place && (
                      <p className="tv-card-text">{selectedOfficeInfo.place}</p>
                    )}
                    <p className="tv-card-text">{selectedOfficeInfo.detail}</p>
                    <button
                      type="button"
                      className="tv-fallback-back"
                      onClick={() => {
                        setSelectedOffice(null)
                        setSelectedAt(null)
                      }}
                    >
                      Back to all offices
                    </button>
                  </>
                ) : (
                  <>
                    <p className="tv-fallback-offices-label">You can also visit — tap an office</p>
                    <ul className="tv-fallback-offices">
                      {OFFICE_DIRECTORY.map((office) => (
                        <li key={office.name}>
                          <button type="button" onClick={() => selectOffice(office)}>
                            {office.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <p className="tv-fallback-reset">Returning to the welcome screen in a few seconds…</p>
              </div>
            </div>
          </article>
        )}

        {(state === 'answer' || state === 'referral') && !showFallback && (
          <article className={turnClass(answerText)}>
            <div className="tv-card-head">
              <span className="tv-card-symbol" aria-hidden="true">
                <AnswerGlyph icon={answerIcon} referral={state === 'referral'} />
              </span>
              <h2>{answerType}</h2>
              {message && !override && (
                <time className="tv-card-time" dateTime={message.createdAt}>
                  {formatTime(new Date(message.createdAt))}
                </time>
              )}
            </div>
            <div className="tv-card-body">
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
          </article>
        )}
      </main>

      <footer className="tv-foot">
        {(showWelcome || showProcessing) && (
          <ul className="tv-topics">
            {TOPICS.map((topic) => (
              <li className="tv-topic" key={topic.label}>
                <span className="tv-topic-ico" aria-hidden="true">{topic.icon}</span>
                {topic.label}
              </li>
            ))}
          </ul>
        )}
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
