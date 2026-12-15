

#include "conversation.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include "ask.h"
#include "audio.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "ui.h"

static const char *TAG = "askneu_talk";

#define MIN_CLIP_MS 300

static void notify_worker(void *arg)
{
    ask_notify_state("idle");
    ask_notify_state("thinking");
    vTaskDelete(NULL);
}

static void on_capture_begin(void)
{
    ui_set_capturing();

    if (xTaskCreate(notify_worker, "tv_notify", 4096, NULL, 4, NULL) != pdPASS) {
        ESP_LOGW(TAG, "notify task unavailable, posting states inline");
        ask_notify_state("idle");
        ask_notify_state("thinking");
    }
}

static void cancel_worker(void *arg)
{
    ask_notify_state("idle");
    vTaskDelete(NULL);
}

static void on_capture_cancel(void)
{
    if (xTaskCreate(cancel_worker, "tv_cancel", 4096, NULL, 4, NULL) != pdPASS) {
        ask_notify_state("idle");
    }
}

static void on_clip(const uint8_t *pcm, size_t bytes)
{
    uint32_t duration_ms = (uint32_t)((uint64_t)bytes * 1000 / (AUDIO_SAMPLE_RATE * 2));
    ask_answer_t answer;

    if (bytes == 0 || duration_ms < MIN_CLIP_MS) {
        ESP_LOGI(TAG, "clip is %.0f ms, ignoring it", (double)duration_ms);
        ui_set_status(UI_STATUS_TOO_SHORT);

        ask_notify_state("idle");
        return;
    }

    ui_set_status(UI_STATUS_THINKING);
    audio_play_stop_cue();
    ask_notify_state("thinking");

    esp_err_t send_err = ask_send(pcm, bytes, duration_ms, &answer);

    if (ask_is_cancelled()) {
        ESP_LOGI(TAG, "ask abandoned by restart");
        free(answer.text);
        return;
    }

    if (send_err != ESP_OK) {
        ui_set_status(UI_STATUS_ERROR);
        /* Tell the TV promptly instead of leaving it on "Processing…"
           until its own timeout fallback fires seconds later. */
        ask_notify_state("idle");
        return;
    }

    bool has_text = answer.text != NULL && answer.text[0] != '\0';
    free(answer.text);

    if (!has_text) {
        ui_set_status(UI_STATUS_ERROR);
        ask_notify_state("idle");
        return;
    }




    ui_set_status(UI_STATUS_IDLE);
}

static void restart_worker(void *arg)
{
    for (int i = 0; i < 60; i++) {
        if (audio_clip_begin() == ESP_OK) {
            break;
        }

        vTaskDelay(pdMS_TO_TICKS(100));
    }

    vTaskDelete(NULL);
}

void conversation_restart(void)
{
    ask_request_cancel();

    if (audio_clip_begin() == ESP_OK) {
        return;
    }

    if (xTaskCreate(restart_worker, "ask_restart", 4096, NULL, 4, NULL) != pdPASS) {
        ESP_LOGW(TAG, "restart task unavailable");
    }
}

esp_err_t conversation_start(void)
{
    audio_set_begin_handler(on_capture_begin);
    audio_set_clip_handler(on_clip);
    audio_set_cancel_handler(on_capture_cancel);

    return ESP_OK;
}
