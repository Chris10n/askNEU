// One kiosk turn: short clips are rejected, everything else goes to the
// backend, the answer text goes on screen and the answer clip is played.
// Runs on the audio worker task, so it may block on the network.

#include "conversation.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include "ask.h"
#include "audio.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "player.h"
#include "ui.h"

static const char *TAG = "askneu_talk";

// A stray tap records one 32 ms chunk; that is not a question.
#define MIN_CLIP_MS 300

static QueueHandle_t s_actions;

void conversation_choose_action(conversation_action_t action)
{
    if (s_actions != NULL) {
        xQueueSend(s_actions, &action, 0);
    }
}

// Reach the last lines shortly before the clip ends.
static void on_audio_started(uint32_t duration_ms, void *ctx)
{
    (void)ctx;
    ui_answer_scroll_start(duration_ms - duration_ms / 6);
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

    // The orb stops listening the moment the clip is complete. The descending
    // cue is the tap's acknowledgement, and it also gives the speaker time to
    // settle before the next start cue or answer.
    ui_set_status(UI_STATUS_THINKING);
    audio_play_stop_cue();
    ask_notify_state("thinking");

    if (ask_send(pcm, bytes, duration_ms, &answer) != ESP_OK) {
        ui_set_status(UI_STATUS_ERROR);
        ask_notify_state("idle");
        return;
    }

    if (answer.text == NULL || answer.text[0] == '\0') {
        free(answer.text);
        ui_set_status(UI_STATUS_ERROR);
        ask_notify_state("idle");
        return;
    }

    bool has_audio = answer.audio_url[0] != '\0';
    ui_show_answer(answer.text, has_audio);
    free(answer.text);

    for (;;) {
        bool playback_failed = false;
        if (has_audio) {
            ui_answer_loading_audio();
            playback_failed = player_play_url(answer.audio_url, on_audio_started, NULL) != ESP_OK;
            if (playback_failed) {
                ESP_LOGW(TAG, "answer audio failed to play");
            }
        }

        ui_answer_review(playback_failed);
        conversation_action_t action;
        if (xQueueReceive(s_actions, &action, portMAX_DELAY) == pdTRUE &&
            action == CONVERSATION_ASK_AGAIN) {
            ui_set_status(UI_STATUS_IDLE);
            return;
        }
    }
}

esp_err_t conversation_start(void)
{
    s_actions = xQueueCreate(1, sizeof(conversation_action_t));
    if (s_actions == NULL) {
        return ESP_ERR_NO_MEM;
    }
    audio_set_clip_handler(on_clip);

    return ESP_OK;
}
