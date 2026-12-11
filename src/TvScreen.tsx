import { useCallback, useEffect, useRef, useState } from 'react'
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

const POLL_MS = 1200
// A kiosk that dies mid-question must not leave the TV on "Finding your
// answer…" forever.
const STATE_TTL_MS = 45_000
const SOUND_KEY = 'askneu.tv.sound'

function readSoundPreference() {
  try {
    return window.localStorage.getItem(SOUND_KEY) === 'on'
  } catch {
    return false
  }
}

// Staff answers vary from one line to a paragraph. Scaling the headline to the
// text keeps a short answer dramatic and a long one fully on screen, with no
// scrollbar on a TV nobody can reach.
function turnClass(answer: string | null) {
  const length = answer?.length ?? 0

  if (length > 240) return 'tv-turn dense'
  if (length > 140) return 'tv-turn cozy'

  return 'tv-turn'
}

export default function TvScreen() {
  const [message, setMessage] = useState<TvMessage | null>(null)
  const [online, setOnline] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const [soundOn, setSoundOn] = useState(readSoundPreference)
  const [soundBlocked, setSoundBlocked] = useState(false)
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
  const state: TvState | 'none' = !message || expired ? 'none' : message.state
  const soundLabel = !soundOn ? 'Enable sound' : soundBlocked ? 'Tap for sound' : 'Sound on'

  return (
    <div className="tv">
      <audio ref={audioRef} preload="auto" hidden />

      <header className="tv-head">
        <div className="tv-brand">
          <span className="tv-name">AskNEU</span>
          <span className="tv-tagline">New Era University · Campus guide</span>
        </div>
        <div className="tv-status">
          <button
            type="button"
            className={soundBlocked ? 'tv-sound blocked' : 'tv-sound'}
            onClick={toggleSound}
            aria-pressed={soundOn}
            title={soundOn ? 'Mute the TV voice' : 'Allow the TV to speak answers'}
          >
            {soundLabel}
          </button>
          <span className={online ? 'tv-live' : 'tv-live offline'} role="status">
            <span className="tv-signal" aria-hidden="true" />
            {online ? 'Live' : 'Reconnecting…'}
          </span>
        </div>
      </header>

      <main className="tv-stage" aria-live="polite">
        {(state === 'none' || state === 'idle') && (
          <div className="tv-idle">
            <span className="tv-mic" aria-hidden="true" />
            <h1>Tap the mic and ask</h1>
            <p>Your answer will appear here.</p>
          </div>
        )}

        {state === 'thinking' && (
          <div className="tv-waiting">
            <span className="tv-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <h1>Finding your answer…</h1>
            <p>Checking the university&rsquo;s published information.</p>
          </div>
        )}

        {(state === 'answer' || state === 'referral') && message && (
          <article className={turnClass(message.answer)}>
            <p className="tv-eyebrow">
              {state === 'answer' ? 'Approved answer' : 'Office referral'}
            </p>
            {message.question && (
              <p className="tv-question">
                <span>You asked</span>
                {message.question}
              </p>
            )}
            <p className="tv-answer">{message.answer}</p>
            {message.office && (
              <div className="tv-office">
                <h2>{message.office.name}</h2>
                <dl>
                  <div>
                    <dt>Room</dt>
                    <dd>{message.office.room || '—'}</dd>
                  </div>
                  <div>
                    <dt>Hours</dt>
                    <dd>{message.office.hours || '—'}</dd>
                  </div>
                </dl>
              </div>
            )}
          </article>
        )}
      </main>

      <footer className="tv-foot">
        <span>
          {soundOn
            ? 'Answers come from published university FAQs'
            : 'Tap “Enable sound” once so the TV can speak each answer'}
        </span>
        {message && !expired && state !== 'idle' && (
          <time dateTime={message.createdAt}>
            Updated{' '}
            {new Date(message.createdAt).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </time>
        )}
      </footer>
    </div>
  )
}
