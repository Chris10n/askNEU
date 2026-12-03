#pragma once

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

// Replaces the talk button with a wrapped text card: answers, setup details,
// or a short message before a restart.
void ui_show_card(const char *text);

// Slides a card that is taller than the screen from top to bottom over
// `duration_ms`, so the reading pace follows the spoken clip. Pass 0 to slide
// at a reading pace instead. Returns the time it will take, 0 when the text
// already fits. Safe to call from any task.
uint32_t ui_answer_scroll_start(uint32_t duration_ms);

// Setup mode card: which access point to join and which app code to enter.
void ui_show_setup(const char *ssid, const char *pop);

// Small line under the setup card, for progress and failures.
void ui_setup_note(const char *note);
