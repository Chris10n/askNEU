import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import './tv.css'
import logo from './assets/askneu-logo.png'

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
// A kiosk that dies mid-question must not leave the TV on "Finding your
// answer…" forever.
const STATE_TTL_MS = 45_000
const SOUND_KEY = 'askneu.tv.sound'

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
    <path d="M22 9 12 4 2 9l10 5 10-5z" />
    <path d="M6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5" />
    <path d="M22 9v5" />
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
function AnswerGlyph({ icon, referral }: { icon?: string; referral?: boolean }) {
  if (icon === '📍' || icon === 'pin') return <PinIcon />
  if (icon === '🏢' || icon === 'building' || referral) return <BuildingIcon />
  return <InfoIcon />
}

// Dotted ring with a thick maroon arc chasing a fading dot trail — the
// "processing" spinner shown before any answer information is released.
function SpinnerRing() {
  const dots = Array.from({ length: 30 }, (_, i) => {
    const frac = i / 29
    // Start at the top and travel counter-clockwise (the long way around to
    // the arc's tail) so the dots grow darker toward the solid arc.
    const angle = ((-90 - frac * 220) * Math.PI) / 180
    return {
      cx: 60 + Math.cos(angle) * 44,
      cy: 60 + Math.sin(angle) * 44,
      r: 2 + frac * 1.5,
      opacity: 0.14 + frac * 0.74,
    }
  })

  return (
    <svg className="tv-spinner" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <g className="tv-spinner-rotor">
        {dots.map((dot, i) => (
          <circle key={i} cx={dot.cx} cy={dot.cy} r={dot.r} fill="#a52d32" opacity={dot.opacity} />
        ))}
        <circle
          cx="60"
          cy="60"
          r="44"
          fill="none"
          stroke="#781b2b"
          strokeWidth="10"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="38 62"
          transform="rotate(-90 60 60)"
        />
      </g>
    </svg>
  )
}

const TOPICS: Array<{ icon: ReactNode; label: string }> = [
  { icon: <HelpIcon />, label: 'FAQs' },
  { icon: <BuildingIcon />, label: 'Office Directory' },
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
  const lastId = useRef<number | null>(null)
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

  const speak = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return

    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'en-US'
    utterance.rate = 0.95
    window.speechSynthesis.speak(utterance)
  }, [])

  const playMessage = useCallback((turn: TvMessage) => {
    if (!soundOnRef.current) return

    const audio = audioRef.current

    if (turn.audioUrl && audio) {
      audio.pause()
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
    const controller = new AbortController()

    async function poll() {
      try {
        const response = await fetch('/api/tv/latest', {
          signal: controller.signal,
          cache: 'no-store',
        })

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
      } catch (error) {
        if (active && !(error instanceof DOMException && error.name === 'AbortError')) {
          setOnline(false)
        }
      }
    }

    void poll()
    const timer = window.setInterval(() => void poll(), POLL_MS)
    const clock = window.setInterval(() => setNow(Date.now()), 5000)

    return () => {
      active = false
      window.clearInterval(timer)
      window.clearInterval(clock)
      controller.abort()
    }
  }, [playMessage])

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

  const statusText = !online
    ? 'RECONNECTING…'
    : override
      ? (override.type || 'AskNEU Response').toUpperCase()
      : state === 'thinking'
        ? 'PROCESSING ANSWER...'
        : state === 'answer'
          ? 'ANSWER DISPLAY'
          : state === 'referral'
            ? 'OFFICE INFORMATION'
            : 'LISTENING FOR YOUR QUESTION'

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
      : 'Approved Answer'
  const answerTitle = override
    ? override.title || 'Here is the information you requested.'
    : message?.question || 'Here is the information you requested.'
  const answerText = override ? override.text || '' : message?.answer || ''
  const answerSteps = override ? override.steps || [] : officeSteps

  return (
    <div className="tv">
      <audio ref={audioRef} preload="auto" hidden />

      <header className="tv-head">
        <div className="tv-brand">
          <span className="tv-logo-badge">
            <img className="tv-logo" src={logo} alt="AskNEU Logo" />
          </span>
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
          <div
            className={online && !override && state === 'thinking' ? 'tv-pill processing' : 'tv-pill'}
            role="status"
          >
            <span
              className={
                !online
                  ? 'tv-dot offline'
                  : !override && state === 'thinking'
                    ? 'tv-dot processing'
                    : 'tv-dot'
              }
              aria-hidden="true"
            />
            <span>{statusText}</span>
          </div>
        </div>
      </header>

      <main className="tv-stage" aria-live="polite">
        {(state === 'none' || state === 'idle') && (
          <>
            <p className="tv-eyebrow">Welcome to New Era University</p>
            <h1 className="tv-title">
              Welcome to <span>AskNEU</span>
            </h1>
            <p className="tv-subtitle">Your Smart Campus Assistant</p>

            <div className="tv-listening">
              <div className="tv-orb" aria-hidden="true">
                <svg className="tv-mic-icon" viewBox="0 0 64 88" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <rect x="21" y="3" width="22" height="49" rx="11" stroke="currentColor" strokeWidth="5" />
                  <path
                    d="M10 39V43C10 59 20 69 32 69C44 69 54 59 54 43V39M32 69V83M20 83H44"
                    stroke="currentColor"
                    strokeWidth="5"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
              <div className="tv-bars" aria-hidden="true">
                {Array.from({ length: 7 }, (_, i) => (
                  <i key={i} />
                ))}
              </div>
              <p className="tv-listen-label">Listening…</p>
              <p className="tv-listen-help">
                Tap the mic on the AskNEU device and ask your question — your answer will appear here.
              </p>
            </div>

            <ul className="tv-topics">
              {TOPICS.map((topic) => (
                <li className="tv-topic" key={topic.label}>
                  <span className="tv-topic-ico" aria-hidden="true">{topic.icon}</span>
                  {topic.label}
                </li>
              ))}
            </ul>
          </>
        )}

        {state === 'thinking' && (
          <div className="tv-processing" role="status" aria-label="Processing your question">
            <SpinnerRing />
            <h1>Processing Answer...</h1>
            <p className="tv-processing-sub">Searching the university database for your question</p>
            <div className="tv-progress" aria-hidden="true">
              <i />
            </div>
            <p className="tv-processing-caption">Please hold on while we retrieve the information.</p>
            {message?.question && <p className="tv-processing-question">&ldquo;{message.question}&rdquo;</p>}
          </div>
        )}

        {(state === 'answer' || state === 'referral') && (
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
        <span className="tv-foot-brand">
          NEW ERA UNIVERSITY &nbsp;•&nbsp; LEARN &nbsp;•&nbsp; GROW &nbsp;•&nbsp; ACHIEVE
        </span>
        <span className="tv-foot-meta">
          <span>
            {soundOn
              ? 'Answers come from published university FAQs'
              : 'Tap “Enable sound” once so the TV can speak each answer'}
          </span>
          <span className="tv-clock">{formatTime(new Date(now))}</span>
        </span>
      </footer>
    </div>
  )
}
