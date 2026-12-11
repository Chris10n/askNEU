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

void ui_set_status(ui_status_t status);

void ui_set_capturing(void);

void ui_show_card(const char *text);

void ui_show_setup(const char *ssid, const char *pop);

void ui_setup_note(const char *note);
