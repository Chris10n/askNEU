#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#define ASK_URL_MAX 192

typedef struct {
    char *text;
    char audio_url[ASK_URL_MAX];
} ask_answer_t;

esp_err_t ask_send(const uint8_t *pcm, size_t pcm_bytes, uint32_t duration_ms, ask_answer_t *out);

esp_err_t ask_notify_state(const char *state);

void ask_request_cancel(void);

bool ask_is_cancelled(void);
