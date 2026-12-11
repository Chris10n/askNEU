// One kiosk turn: the devkit is the microphone. It records, posts the clip,
// and leaves both the answer text and the spoken reply to the TV. Its own
// speaker is used only for the short listening cues, never for the answer.
// Runs on the audio worker task, so it may block on the network.

#include "conversation.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include "ask.h"
#include "audio.h"
#include "esp_log.h"
#include "ui.h"

static const char *TAG = "askneu_talk";

// A stray tap records one 32 ms chunk; that is not a question.
#define MIN_CLIP_MS 300

void conversation_choose_action(conversation_action_t action)
{
    // Answer controls live on the TV now. Kept as a no-op so the touch UI can
    // stay linked while the answer card is hidden.
    (void)action;
}

// The TV shows the processing state, never "Listening..." — that state is
// the devkit's alone. Posted as soon as the mics open (see on_capture_begin),
// and again in on_clip as a backup in case the first post was lost.
static void on_capture_begin(void)
{
    // Mics are open now: the devkit may finally say "Listening..." (it showed
    // "Get ready..." during the cue), and the TV switches to Processing.
    ui_set_capturing();
    ask_notify_state("thinking");
}

// Runs on the audio worker task, after capture and before the next press.
static void on_clip(const uint8_t *pcm, size_t bytes)
{
    uint32_t duration_ms = (uint32_t)((uint64_t)bytes * 1000 / (AUDIO_SAMPLE_RATE * 2));
    ask_answer_t answer;

    if (bytes == 0 || duration_ms < MIN_CLIP_MS) {
        ESP_LOGI(TAG, "clip is %.0f ms, ignoring it", (double)duration_ms);
        ui_set_status(UI_STATUS_TOO_SHORT);
        // The TV was put into processing at capture start; release it back to
        // its welcome screen instead of leaving it waiting for an answer.
        ask_notify_state("idle");
        return;
    }

    // The orb stops listening the moment the clip is complete. The descending
    // cue is the tap's acknowledgement, and it also gives the speaker time to
    // settle before the next start cue.
    ui_set_status(UI_STATUS_THINKING);
    audio_play_stop_cue();
    ask_notify_state("thinking");

    if (ask_send(pcm, bytes, duration_ms, &answer) != ESP_OK) {
        ui_set_status(UI_STATUS_ERROR);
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

    // The backend has already published the answer and its audio URL to the
    // TV. The devkit goes straight back to listening; it never plays the
    // answer through its own speaker.
    ui_set_status(UI_STATUS_IDLE);
}

esp_err_t conversation_start(void)
{
    audio_set_begin_handler(on_capture_begin);
    audio_set_clip_handler(on_clip);

    return ESP_OK;
}
