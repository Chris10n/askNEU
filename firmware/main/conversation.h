#pragma once

#include "esp_err.h"

// Answer controls moved to the TV, so these actions are only kept for the
// touch UI's event handler. The devkit returns to listening as soon as the
// backend has accepted the clip.
typedef enum {
    CONVERSATION_LISTEN_AGAIN,
    CONVERSATION_ASK_AGAIN,
} conversation_action_t;

void conversation_choose_action(conversation_action_t action);

// Wires the audio worker to the backend round-trip. Requires audio_init() and
// ui_start() to have succeeded first.
esp_err_t conversation_start(void);
