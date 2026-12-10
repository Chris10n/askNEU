import { useEffect, useRef, useState } from 'react'
import './tv.css'

// The TV half of the kiosk. The ESP32 is the only thing that talks; this screen
// just polls the last turn and renders it big enough to read from across a
// lobby. It holds no state worth losing, so a reload is always safe.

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
  const lastId = useRef<number | null>(null)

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
        // waiting animation or scroll the answer back to the top.
        if (data.message && data.message.id !== lastId.current) {
          lastId.current = data.message.id
          setMessage(data.message)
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
  }, [])

  const age = message ? now - Date.parse(message.createdAt) : 0
  const expired =
    message !== null && message.state === 'thinking' && age > STATE_TTL_MS
  const state: TvState | 'none' = !message || expired ? 'none' : message.state

  return (
    <div className="tv">
      <header className="tv-head">
        <div className="tv-brand">
          <span className="tv-name">AskNEU</span>
          <span className="tv-tagline">New Era University · Campus guide</span>
        </div>
        <span className={online ? 'tv-live' : 'tv-live offline'} role="status">
          <span className="tv-signal" aria-hidden="true" />
          {online ? 'Live' : 'Reconnecting…'}
        </span>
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
        <span>Answers come from published university FAQs</span>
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
