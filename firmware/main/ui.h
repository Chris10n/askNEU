#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"

typedef enum {
    UI_STATUS_IDLE,
    UI_STATUS_THINKING,
    UI_STATUS_TOO_SHORT,
    UI_STATUS_ERROR,
} ui_status_t;

esp_err_t ui_start(void);

// Safe to call from any task: the LVGL lock is taken internally.
void ui_set_status(ui_status_t status);

// The microphones are actually open (start cue finished). Switches the
// "Get ready..." waiting screen to "Listening..." and starts the countdown
// rail. Called from the audio worker via the conversation begin handler.
void ui_set_capturing(void);

// Replaces the talk button with a wrapped text card: answers, setup details,
// or a short message before a restart.
void ui_show_card(const char *text);

// Answer controls and narration. Safe to call from the audio worker.
void ui_show_answer(const char *text, bool has_audio);
void ui_answer_loading_audio(void);
void ui_answer_scroll_start(uint32_t duration_ms);
void ui_answer_review(bool playback_failed);

// Setup mode card: which access point to join and which app code to enter.
void ui_show_setup(const char *ssid, const char *pop);

// Small line under the setup card, for progress and failures.
void ui_setup_note(const char *note);
