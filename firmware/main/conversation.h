#pragma once

#include "esp_err.h"

typedef enum {
    CONVERSATION_LISTEN_AGAIN,
    CONVERSATION_ASK_AGAIN,
} conversation_action_t;

void conversation_choose_action(conversation_action_t action);

// Wires the audio worker to the backend round-trip. Requires audio_init() and
// ui_start() to have succeeded first.
esp_err_t conversation_start(void);
