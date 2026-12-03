// One kiosk turn: short clips are rejected, everything else goes to the
// backend, the answer text goes on screen and the answer clip is played.
// Runs on the audio worker task, so it may block on the network.

#include "conversation.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "ask.h"
#include "audio.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "player.h"
#include "ui.h"

static const char *TAG = "askneu_talk";

// A stray tap records one 32 ms chunk; that is not a question.
#define MIN_CLIP_MS 300

// Fired by the player as the clip starts, with its real length: the answer text
// slides from top to bottom over the same time, so reading follows the speech.
static void on_audio_started(uint32_t duration_ms, void *ctx)
{
    *(uint32_t *)ctx = ui_answer_scroll_start(duration_ms);
}

// Runs on the audio worker task, after capture and before the next press.
static void on_clip(const uint8_t *pcm, size_t bytes)
{
    uint32_t duration_ms = (uint32_t)((uint64_t)bytes * 1000 / (AUDIO_SAMPLE_RATE * 2));
    ask_answer_t answer;

    if (bytes == 0 || duration_ms < MIN_CLIP_MS) {
        ESP_LOGI(TAG, "clip is %.0f ms, ignoring it", (double)duration_ms);
        ui_set_status(UI_STATUS_TOO_SHORT);
        return;
    }

    ui_set_status(UI_STATUS_THINKING);

    if (ask_send(pcm, bytes, duration_ms, &answer) != ESP_OK) {
        ui_set_status(UI_STATUS_ERROR);
        return;
    }

    ESP_LOGI(TAG, "answer \"%s\" (audio %.1f s, %s)",
             answer.text, (double)bytes / (AUDIO_SAMPLE_RATE * 2), answer.audio_url);

    if (answer.text[0] == '\0') {
        ui_set_status(UI_STATUS_ERROR);
        return;
    }

    ui_show_card(answer.text);

    // The text stays on screen while the clip plays; then the kiosk goes back
    // to inviting the next student. A referral has no clip, so it gets longer
    // than the 3 s an already-spoken answer needs to be reread.
    bool played = false;
    uint32_t scroll_ms = 0;

    if (answer.audio_url[0] != '\0') {
        played = player_play_url(answer.audio_url, on_audio_started, &scroll_ms) == ESP_OK;

        if (!played) {
            ESP_LOGW(TAG, "answer audio failed to play");
        }
    }

    // No clip means no narration to follow, so the slide uses a reading pace.
    if (!played) {
        scroll_ms = ui_answer_scroll_start(0);
    }

    // A played clip gets 3 s of quiet after it. Without a clip the old 7 s floor
    // still applies, and a long silent answer gets the time its slide needs.
    uint32_t dwell_ms = 3000;

    if (!played) {
        dwell_ms = scroll_ms > 4000 ? scroll_ms + 3000 : 7000;
    }

    vTaskDelay(pdMS_TO_TICKS(dwell_ms));
    ui_set_status(UI_STATUS_IDLE);
}

esp_err_t conversation_start(void)
{
    audio_set_clip_handler(on_clip);

    return ESP_OK;
}
