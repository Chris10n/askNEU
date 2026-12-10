#pragma once

#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

// Longest audio URL the backend can hand back.
#define ASK_URL_MAX 192

typedef struct {
    char *text; // Caller frees the full answer after the UI copies it.
    char audio_url[ASK_URL_MAX];
} ask_answer_t;

// Sends one recorded question to POST /api/ask.
//
// `pcm` is 16-bit mono PCM at AUDIO_SAMPLE_RATE; the WAV container is built here
// so callers never handle raw RIFF bytes. Blocks until the backend answers, so
// call it from a worker task, never from the LVGL task.
esp_err_t ask_send(const uint8_t *pcm, size_t pcm_bytes, uint32_t duration_ms, ask_answer_t *out);

// Tells the connected TV what the kiosk is doing ("thinking", "idle").
//
// The final answer is published by the backend itself when /api/ask returns, so
// this only covers the two states the device owns. Best effort: a TV that
// cannot be reached must not interrupt the question. Blocks briefly, so call it
// from the audio worker task, never from the LVGL task.
esp_err_t ask_notify_state(const char *state);
