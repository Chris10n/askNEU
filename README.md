# AskNEU

> A university information kiosk. A student taps the mic on the ESP32-S3-BOX-3, asks a
> question out loud, and AskNEU answers with a staff-written FAQ answer — shown big and read
> aloud on the connected TV.

The rule that shapes the whole system:

**Staff write the answers. AskNEU only finds and reads them.**

A model picks an FAQ ID from a closed list. It never writes the answer text, and the server
rejects any ID that is not in the published list.

## The kiosk loop

```mermaid
flowchart LR
    Student["Student taps the mic and asks"] --> ESP32["ESP32-S3-BOX-3<br/>records 16 kHz WAV"]
    ESP32 -->|"POST /api/tv/state<br/>thinking / idle"| TV["TV display<br/>/tv"]
    ESP32 -->|"POST /api/ask<br/>X-Device-Token"| API["Hono API on Vercel"]
    API --> STT["Whisper<br/>speech to text"]
    STT --> Pick["Model picks a published FAQ<br/>or returns nothing"]
    Pick --> DB[("Neon PostgreSQL")]
    DB --> Answer["Staff-written answer<br/>+ pre-generated MP3"]
    Answer -->|"JSON status"| ESP32
    Answer -->|"tv_messages row + MP3 URL"| TV
    ESP32 --> Cue["Devkit speaker:<br/>listening cues only"]
    TV --> Screen["Answer on the TV"]
    TV --> Speaker["Answer through the TV speaker"]
    TV -->|"GET /api/tv/latest<br/>polls every 1.2 s"| API
```

Three outcomes come back from `/api/ask`: `answer` (high confidence), `hedged` (lower
confidence, answered anyway) and `route` (nothing fits — the student is sent to an office).
A technical failure shows BUSY on the kiosk instead of guessing.

## The TV display

The ESP32 is the microphone and the TV is the display and the voice. Open
`https://<domain>/tv` in the TV browser (or a stick) and leave it there.

The TV screen (`src/TvScreen.tsx`, `src/tv.css`) uses a simple green/white/red
design on a plain near-white surface (no decorative waves or topic bar):
AskNEU logo and New Era University wordmark with a "Campus Information
Assistant" subtitle in dark green in the header, white sound/status pills,
a welcome screen with a mic prompt pill and 3 dashed-linked step cards, a
hairline footer rule with the brand, hint and live clock, and a large answer
card (green header; red for fallbacks) for finished turns.
When a finished turn names a room/office that exists on the Main Building
floor plans, the card becomes a full-screen floor-map navigation view (the
plan fills the whole screen; the answer is a compact caption strip at the
bottom) using the real floor
SVG (`public/floors/`, from the architects' GF/2F/3F/4F drawings) with the
destination room highlighted and an animated dashed route from “You Are
Here” (the Lobby on the ground floor, the Elevator on upper floors) along the
corridors to the room door. Matching lives in `src/floorMap.ts` (room paths
extracted into `src/floorRooms.json`) and uses the referred office, its room
string, and room codes/names mentioned in the question or answer; the
named-place alias table at the top of that file is the place to correct or
extend destinations. The TV never shows a listening state — that belongs to the
devkit, which is the microphone. From the moment capture starts the TV shows
pulsing dots with "Processing answer..." (before any information is
released), then the finished answer. It scales with the viewport, so the
same page works on a lobby panel and a 1080p/4K TV. A standalone copy of the
design for quick preview lives at `tv-ui/tv-display.html` (open it directly,
then call `AskNEUDisplay.showAnswer({...})` / `AskNEUDisplay.setListening()`
— the live `/tv` route exposes the same API).

1. The student taps the mic on the devkit — it alone shows **Listening...**
   while the microphones are open. The firmware posts `thinking` as soon as
   capture starts, so the TV switches from the last answer (or the welcome
   screen) to **Processing answer...** for the whole turn.
2. The ask route stores the finished turn in `tv_messages`. The TV polls
   `GET /api/tv/latest` every 1.2 s and renders the answer, the office details and the time.
3. The TV plays the pre-generated MP3 through its own speaker. Referrals without a clip fall
   back to the browser's speech synthesis. The devkit never plays the answer; its speaker is
   used only for the short listening cues. Every spoken answer uses one consistent young
   female voice persona: published clips are generated with the single server voice
   (`ASKNEU_VOICE` in `server/ai/cloudflare.ts`), and the synthesis fallback prefers a
   Filipina/female device voice over any male default, so the kiosk sounds the same on the
   devkit cues and on the TV.
4. If the turn fails before reaching the backend, the kiosk posts `idle` so the TV does not
   keep waiting on a question that was never sent.

Browsers block autoplay until the page has seen a click, so tap **Enable sound** once on the
TV (or press it with the remote). The choice is remembered in `localStorage`; the page still
shows every answer even when the TV is muted.

The page needs no login and holds no state, so reloading it always shows the last turn. If the
kiosk loses power mid-question, the TV returns to its welcome screen after 45 s instead of sitting
on "Processing answer..." forever. Because the answer is written by the server, the TV can only
ever show text the kiosk was actually given — never a second, model-written answer.

## Stack

| Layer | Choice |
| --- | --- |
| Kiosk | ESP32-S3-BOX-3, ESP-IDF v5.4, LVGL 9, `esp_codec_dev`, Helix MP3 |
| API | Hono (TypeScript) on Vercel serverless |
| Database | Neon PostgreSQL + Drizzle ORM |
| Auth | Better Auth, email + password, public sign-up disabled |
| Speech to text | Cloudflare Workers AI — `@cf/openai/whisper-large-v3-turbo` |
| Answer picker | Cloudflare Workers AI — `@cf/openai/gpt-oss-20b` |
| Speech output | Cloudflare Workers AI — `@cf/deepgram/aura-2-en`, generated at publish time |
| Audio storage | Vercel Blob |
| Staff console | React + Vite |

## Repository layout

```text
askNEU/
├── api/           Vercel serverless entrypoint (one Hono function)
├── server/        Hono app, auth, routes, database access, Cloudflare helpers
├── packages/core/ FAQ picker prompt, parsing and validation + tests
├── src/           React staff console (FAQ and office management)
├── drizzle/       PostgreSQL migrations
├── scripts/       local dev server and staff seed script
└── firmware/      ESP32-S3-BOX-3 kiosk firmware (separate ESP-IDF project)
```

`firmware/` has its own [README](./firmware/README.md) with the hardware, flashing and
Wi-Fi setup details.

## Local development

Requirements: Node.js 20+, npm, and a PostgreSQL database (Neon or local).

```powershell
npm install
Copy-Item .env.example .env    # then fill in the values
npx drizzle-kit migrate        # apply migrations
npm run dev                    # API on http://localhost:3000
npm run dev:frontend           # staff console (Vite)
npm test                       # picker, office routing and limit tests
```

Create the first staff account:

```powershell
$env:STAFF_NAME = "Your Name"
$env:STAFF_EMAIL = "you@example.com"
$env:STAFF_PASSWORD = "at-least-8-chars"
npm run seed:staff
```

### Environment variables

All of these belong in `.env` locally and in the Vercel project settings in production.
Values are never committed.

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `BETTER_AUTH_SECRET` | Session signing secret |
| `BETTER_AUTH_URL` | Public origin of the app, e.g. `https://ask-neu.vercel.app` |
| `CF_ACCOUNT_ID`, `CF_API_TOKEN` | Cloudflare Workers AI access |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob store used for FAQ audio |
| `DEVICE_TOKEN` | Shared secret the kiosk sends as `X-Device-Token` |
| `DISABLE_SIGNUP` | `true` in production: staff sign in, they do not register |
| `RESEND_API_KEY`, `STAFF_EMAIL_FROM` | Send staff invitations and password reset links using a verified sender domain |

Adding staff is a controlled action, not a public form:

```powershell
$env:STAFF_NAME = "New Staff"
$env:STAFF_EMAIL = "staff@example.com"
$env:STAFF_PASSWORD = "at-least-8-chars"
npm run seed:staff
```

Load the standard Main Building FAQs (students + visitors) and their offices
into the staff console:

```powershell
npm run seed:faqs              # insert missing offices/FAQs as drafts
npm run seed:faqs -- --dry-run # preview only, touch nothing
npm run seed:faqs -- --publish # also generate audio and publish
```

The seed is idempotent (offices matched by name, FAQs by question; existing
rows are never overwritten). Questions shared by students and visitors are
seeded once under "For Students and Visitors". Seeded offices carry
"Not specified" hours — fill in the real hours in **Offices**; the TV screen
skips that placeholder. Publishing (in the console, or with `--publish`)
generates the spoken MP3, so it needs the Cloudflare and Vercel Blob env
vars set and counts against the daily Cloudflare speech quota.

### School account handover

Apply the database migrations to the intended environment before deploying this version. Set the two email variables and use that environment's public URL for `BETTER_AUTH_URL` so staff links open the right console.

```powershell
npx drizzle-kit migrate
npm run staff:grant-admin -- school-admin@example.edu
```

Use an existing school-owned staff account for the admin grant, or create it with `seed:staff` first. Have the school admin sign in and change the temporary password in **Account settings**. Once the school has confirmed access, it can permanently delete the previous account from **Staff accounts**.

### Locked out of a staff account

There is no default or stored plaintext password. If **Forgot password?** cannot send mail
(for example `RESEND_API_KEY` is not configured), reset the password directly with the same
hasher Better Auth uses. The new password comes from the environment, never the command line:

```powershell
$env:DATABASE_URL = "postgresql://..."   # the environment that serves the console
$env:STAFF_PASSWORD = "new-password-at-least-8-chars"
npm run staff:reset-password -- staff@example.edu
```

The script updates the `credential` account for that email and signs out every existing
session. It refuses to run if the account or its email/password credential does not exist.

- **School admins** can create a one-time link to share privately, or email invitations once email is configured. They can cancel or replace pending invitations, grant admin access, and permanently delete other accounts. They can invite a replacement administrator as staff and promote them after registration.
- **Staff** can change their password and use the console to manage kiosk content. **Forgot password?** on the sign-in screen emails a reset link to an active staff account.
- Invitations expire after 48 hours and password reset links after 30 minutes. Each link can be used once.

## API

Kiosk routes require `X-Device-Token`. Admin routes require a staff session cookie.

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/ask` | Kiosk question: WAV body → answer JSON, also mirrored to the TV |
| `GET` | `/api/faq` | Published FAQ list for the kiosk browse screen |
| `POST` | `/api/tv/state` | Kiosk announces `thinking` or `idle` to the TV |
| `GET` | `/api/tv/latest` | Last turn for the TV display (public, read-only) |
| `GET` | `/api/health` | API health |
| `GET` | `/api/health/db` | Database connectivity |
| `POST` | `/api/auth/sign-in/email` | Staff sign in |
| `GET`, `POST` | `/api/admin/faqs` | List or create FAQs |
| `PATCH`, `DELETE` | `/api/admin/faqs/:id` | Edit or delete an FAQ |
| `POST` | `/api/admin/faqs/:id/publish` | Generate MP3, upload to Blob, publish |
| `POST` | `/api/admin/faqs/:id/audio` | Regenerate one FAQ's audio |
| `GET`, `POST` | `/api/admin/offices` | List or create offices |
| `PATCH`, `DELETE` | `/api/admin/offices/:id` | Edit or delete an office |

Publishing, or editing the answer of a published FAQ, generates its MP3 before the row
is saved. New clips use `faq/<id>/<sha256(answer)>-<voice>.mp3`, so an unchanged answer reuses
its clip and a changed answer can never be heard with the old audio.

`POST /api/ask` accepts 300 ms to 8 s of 16 kHz mono WAV (256,044 bytes with the header)
and rejects anything outside that with 400 or 413. A question the FAQ cannot answer
returns `outcome: "route"` with the office that most likely owns the topic, or a generic
referral when the picker declines to choose one.

`POST /api/ask` response shape:

```json
{
  "outcome": "answer",
  "text": "Enrollment runs June 1 to 15 at the Registrar, room 204.",
  "question": "When is enrollment?",
  "office": { "name": "Registrar", "room": "204", "hours": "8:00-17:00" },
  "audio_urls": ["https://.../faq/1/clip.mp3"],
  "faq_id": 1,
  "updated_at": "2026-11-08",
  "latency_ms": { "stt": 1100, "model": 900, "total": 2200 }
}
```


## Security notes

- `.env`, `firmware/sdkconfig` and the internal docs folder are gitignored. Only
  `.env.example` (names, no values) is committed.
- Public sign-up is disabled in production. The maintainer seeds the first account, and school admins invite additional staff.
- The kiosk token is a shared secret baked into the firmware. Rotating it means reflashing
  the device. Treat the firmware binary as public.
- `/api/ask` enforces the kiosk limits: 300 ms minimum, 8 s / 256 KB maximum, checked
  before any AI call.

## Contributing

`master` is production, `dev` is integration. Branch from `dev`, open a PR into `dev`.

```powershell
git checkout dev
git pull origin dev
git checkout -b feat/your-short-name

npm run typecheck
npm run build
npm run test:core
```

Do not commit `.env`, `firmware/sdkconfig`, generated credentials or production secrets.
