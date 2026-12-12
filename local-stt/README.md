# AskNEU local STT (offline fallback)

Free offline speech-to-text for AskNEU kiosks. Runs on any PC on the
same Wi-Fi as the ESP32-S3 devkit and transcribes questions locally
(multilingual whisper-tiny via transformers.js, so Tagalog and English
both work) — no cloud quota, no API key, and no internet needed after
the one-time model download.

## When it is used

The firmware first asks the cloud (`/api/ask`). Only if that fails
(quota spent, network error) does it fall back to this service:

1. devkit → `POST /transcribe` (WAV body) → `{ "text": "..." }`
2. devkit → cloud `POST /api/ask-text` with that text

Matching, the TV answer, and published audio then flow exactly as for a
cloud-transcribed question.

## Run it (on the kiosk PC)

```powershell
cd local-stt
npm install     # once, needs internet (downloads packages + model on first start)
npm start       # keep this terminal open during kiosk operation
```

It prints the devkit URL, e.g. `http://192.168.8.10:8787`. Put that
exact URL in the firmware config `CONFIG_ASKNEU_LOCAL_STT_URL`
(`firmware/sdkconfig`, then rebuild/flash). Leave the config empty to
disable the fallback.

## Notes

- The model (~40 MB, quantized multilingual whisper-tiny) is cached in
  `local-stt/.cache/` after the first run; transcription is fully
  offline afterwards.
- Tiny models are less accurate than the cloud Whisper large model:
  in a quiet room with short, clear questions they work well; noisy
  lobbies may need repeats. The cloud path is still tried first.
- This covers transcription only. Matching and TV display still use
  the cloud endpoints (which cost no neurons and have no daily cap).
