# AskNEU kiosk firmware

Firmware for the ESP32-S3-BOX-3 kiosk. The devkit is the microphone: a student
taps the screen, asks a question, and the clip goes to the backend. The connected
TV shows the staff-approved answer and speaks it through its own speaker (see
`/tv` in the root README).

```
tap to talk ──► record 16 kHz mono WAV (up to 8 s)
             ──► POST /api/ask  (X-Device-Token)
             ──► backend publishes answer + MP3 to the TV
             ──► devkit plays only its short listening cues
             ──► back to the idle screen
```

Hardware reference: <https://github.com/espressif/esp-box/blob/master/docs/getting_started.md>

The BOX-3 is **2.4 GHz Wi-Fi only**, has a 320x240 touch screen, a dual-mic
array (ES7210), a speaker codec (ES8311), 16 MB flash and 16 MB PSRAM. The BSP
owns all pin mapping; this project never touches GPIOs directly except through
`bsp_iot_button_create()`.

## Files

| File | Responsibility |
|---|---|
| `main.c` | boot order and nothing else |
| `wifi.c` / `wifi.h` | join the saved network, retry forever, fall back to setup mode |
| `wifi_creds.c` / `.h` | read/write the saved network in NVS, seed-once and reset markers |
| `wifi_setup.c` / `.h` | `PROV_AskNEU` access point + phone provisioning |
| `prov.h` | setup network name and code, the source the QR is generated from |
| `prov_qr.c` / `.h` | generated QR bitmap + payload (see `tools/make_prov_qr.py`) |
| `button.c` / `.h` | hardware buttons: 5 s on CONFIG forgets the network |
| `time_sync.c` / `.h` | SNTP clock, required before any HTTPS request |
| `ui.c` / `.h` | LVGL screens: idle, status card, setup card, hints |
| `audio.c` / `.h` | codec setup, capture worker, listening cues |
| `ask.c` / `.h` | the one HTTP request per question |
| `wav.c` / `.h` | RIFF header write/parse (host-testable, no ESP-IDF) |
| `conversation.c` / `.h` | one turn: reject short clips, ask, return to idle |

The audio worker task is the only place that blocks on the network. The LVGL
task stays free, and every `ui_*` function takes the LVGL lock itself.

## Configuration

`idf.py menuconfig` → **AskNEU**:

| Option | Meaning |
|---|---|
| `ASKNEU_WIFI_SSID` / `ASKNEU_WIFI_PASSWORD` | Seed network, used once on a fresh board |
| `ASKNEU_API_BASE_URL` | Origin only, no trailing slash. `http://` on the LAN, `https://` in production |
| `ASKNEU_DEVICE_TOKEN` | Sent as `X-Device-Token`, must match the server's `DEVICE_TOKEN` |
| `ASKNEU_NTP_SERVERS` | Comma-separated SNTP servers, tried in order. A regional pool (`ph.pool.ntp.org`) is first |
| `ASKNEU_CUE_*` | Start-of-recording cue: chime + spoken "Listening." (default), chime only, or voice only |

The real values live in `firmware/sdkconfig`, which is gitignored. Never put
the token or the Wi-Fi password in `sdkconfig.defaults`.

To set the token without opening menuconfig (the file is written as UTF-8, no
BOM, and the value is never echoed back):

```powershell
.\tools\set-device-token.ps1 -Token "<paste the token>"
```

The same value must be set as `DEVICE_TOKEN` on the server. If the two differ,
`/api/ask` answers `401` and the screen says `No answer right now`.

### Start cue

`audio.c` synthesises a premium two-note crystal chime (medium-high,
overlapping bell partials with a fading echo tail, ting-ting at even 300 ms
spacing, ~950 ms, soft peak) into prebuilt buffers at boot. On tap, the
rising **E5 -> A5** bell plays from its own task while the microphones are
already recording, so it never delays capture. As soon as a real clip ends
(a stray tap gets no processing chime), the **same bell in a falling
A5 -> E5 pattern** plays as the processing cue; the countdown rail covers
the full 8 s window from the tap. The speaker stays open from init, so both
sounds start instantly.

The spoken "Listening." lives in `main/listening.wav` (16 kHz, mono, 16-bit
PCM, embedded at link time) and plays after the chime by default
(`ASKNEU_CUE_CHIME_VOICE`). Choose `ASKNEU_CUE_CHIME` for the fastest response
(no spoken cue) or `ASKNEU_CUE_VOICE` to drop the chime. A spoken cue is slower:
the microphones only open after it finishes.

The bundled file is spoken by the same Jenny narrator as the TV answers.
Replace it and rebuild to change the wording; keep it 16 kHz mono 16-bit
PCM, otherwise the firmware logs a warning and skips it.

## Build and flash

```powershell
$env:IDF_TOOLS_PATH = "D:\development\esp"
$env:PYTHONNOUSERSITE = "True"
. D:\development\esp\frameworks\esp-idf-v5.4.4\export.ps1

Set-Location D:\development\askNEU\firmware
idf.py build
idf.py -p COM3 -b 460800 flash
```

Serial log:

```powershell
idf.py -p COM3 monitor
```

To start over with no saved Wi-Fi without touching the app partition:

```powershell
python -m esptool -p COM3 erase_region 0x9000 0x6000
```

## Operating the kiosk

* **Talk**: tap the orb once, wait for **Get ready...** to become
  **Listening...** (the microphones open after the start cue — chime, then
  the spoken "Listening."), speak, then tap again to send. The second tap
  closes the microphones, plays the falling cue, and flips the orb to the
  thinking state. The thin rail under the caption shows how much of the 8 s
  cap is left.

## Devkit screen & audio routing

The devkit screen has **one locked layout** in every state — idle,
listening, processing, and alert all use the same dark maroon stage, white
card, header (logo, wordmark, status pill), and footer. Only the orb
contents (microphone glyph, side sound-wave bars, spinner), the pill
word/colour, and the caption/hint text change; nothing moves or resizes.

* **Single microphone control**: the orb is the only talk trigger on the
  whole screen. It shows a microphone glyph at idle and while listening.
* **Audio routing**: the devkit is input-only and its speaker stays silent —
  no cues and no answer audio. It records, posts the clip, and lets the TV
  do all the talking: published answers play their pre-generated MP3
  (`audio_urls[0]`, one consistent server voice) through the TV speaker,
  and referrals fall back to the TV's locked-out device voice (Filipina/
  female preferred, the same voice for the whole session). The devkit
  returns to the idle screen as soon as the backend accepts the clip.
* **Push-to-interrupt (barge-in)**: pressing the orb while the TV is
  speaking posts `idle` (interrupt) then `thinking` from the capture-begin
  handler. The TV cancels its speech/audio the moment either lands, shows
  Processing, and the devkit captures the next question straight away —
  no waiting for the previous answer to finish.
* **Too short**: a tap that records under 300 ms records nothing and shows
  "that was too quick - ask again" instead of asking the backend.
* **Answer**: the devkit returns to the idle screen as soon as the backend
  accepts the clip. The answer text and the spoken reply appear on the TV, not
  on the devkit.
* **Change Wi-Fi**: hold the CONFIG (Boot) button for 5 s. The board forgets the
  network and restarts into setup mode.
* **Setup mode**: the screen shows a QR code. Open the **ESP SoftAP
  Provisioning** app, scan it, pick the target network. The app joins
  `PROV_AskNEU` by itself, so there is nothing to type.
  Without the app, join `PROV_AskNEU` by hand and use the code `askneu`.
  The board saves the credentials only after they work, joins, and returns to
  the idle screen.

Setup mode starts by itself when the saved network cannot be joined within 30 s.

## Backend contract

`POST {ASKNEU_API_BASE_URL}/api/ask` with a WAV body, `X-Device-Token` and
`X-Duration-Ms`. The kiosk only needs `text` to confirm the turn succeeded; the
answer text and `audio_urls[0]` are published to the TV by the same request.

```json
{
  "text": "Enrollment runs June 1 to 15 ...",
  "office": { "name": "Registrar", "room": "204", "hours": "8:00-17:00" },
  "audio_urls": ["https://.../clip.mp3"],
  "outcome": "answer"
}
```

## Troubleshooting

| Symptom | Look at |
|---|---|
| Blank screen | BSP display init; the log should say `screen ready (320x240)` |
| No listening cue | speaker volume, `audio_stream_begin` sample rate, cue log |
| TV has no voice | tap **Enable sound** once on `/tv`; check the TV browser's volume |
| Mic hears nothing | `MIC_GAIN_DB` (42 dB) and `captured ... rms=` in the log |
| No Wi-Fi | setup mode card; `joining "..."` and retry logs |
| HTTPS fails (`certificate verify failed`) | clock: look for `clock starts at the firmware build time` and the first `clock set to ... UTC` |
| NTP never answers | UDP 123 is often blocked on campus/hotspot networks; change `ASKNEU_NTP_SERVERS` to `time.google.com` or the campus NTP server |
| Setup AP not visible | `setup mode: join "PROV_AskNEU"` in the log, phone on 2.4 GHz |
| QR scans but the app fails | `QR is stale` in the log: re-run `tools/make_prov_qr.py` |

## Notes

* `main/CMakeLists.txt` must keep **no** `REQUIRES` list. With none, `main`
  implicitly depends on every component in the build; a manual list broke
  `nvs_flash.h` / `esp_netif.h` resolution.
* `PROV_AskNEU` / `askneu` live in `main/prov.h`. The QR bitmap is generated,
  so after changing either one run `python tools/make_prov_qr.py` from
  `firmware/` and rebuild. `wifi_setup_run()` logs `QR is stale` when the
  bitmap and the defines disagree.
* Do not call `bsp_audio_init(NULL)` before the codec helpers: they only bring
  up I2C when I2S is not running yet.
* `sdkconfig.defaults` must stay UTF-8 **without BOM**; a BOM makes kconfgen
  ignore the first line.
