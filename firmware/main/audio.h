#pragma once

#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#define AUDIO_SAMPLE_RATE 16000
#define AUDIO_MAX_SECONDS 8
#define AUDIO_MAX_BYTES (AUDIO_SAMPLE_RATE * 2 * AUDIO_MAX_SECONDS)

typedef void (*audio_clip_handler_t)(const uint8_t *pcm, size_t bytes);

typedef void (*audio_begin_handler_t)(void);

esp_err_t audio_init(void);

void audio_set_clip_handler(audio_clip_handler_t handler);

void audio_set_begin_handler(audio_begin_handler_t handler);

esp_err_t audio_clip_begin(void);

void audio_clip_end(void);
