#pragma once

#include <stdint.h>

#include "esp_err.h"

// Called when the clip is about to make sound, with its real length, so the
// screen can be timed to the speech. Runs on the playback task.
typedef void (*player_started_cb_t)(uint32_t duration_ms, void *ctx);

// Downloads an MP3 clip and plays it through the speaker. Blocks for the length
// of the clip, so call it from a worker task, never from the LVGL task.
// `on_started` is optional.
esp_err_t player_play_url(const char *url, player_started_cb_t on_started, void *ctx);
