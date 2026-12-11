#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

// 16 kHz mono 16-bit PCM, the format the backend expects.
#define AUDIO_SAMPLE_RATE 16000
#define AUDIO_MAX_SECONDS 8
#define AUDIO_MAX_BYTES (AUDIO_SAMPLE_RATE * 2 * AUDIO_MAX_SECONDS)

// Runs one turn once the student taps the button a second time to stop
// recording. Called from the audio worker task with a pointer to the recorded
// PCM (valid only for the duration of the call), so the handler may block on
// the network.
typedef void (*audio_clip_handler_t)(const uint8_t *pcm, size_t bytes);

// Called from the audio worker task right before capture starts (after the
// listening cue), so the handler may block briefly on the network. The
// conversation layer uses it to put the TV into its processing state for the
// whole turn — the devkit alone shows "Listening..." while recording.
typedef void (*audio_begin_handler_t)(void);

esp_err_t audio_init(void);

// Runtime mute for the listening cues, toggled by the header bell button.
// Defaults to enabled; the UI layer persists the choice in NVS. Capture
// timing is unchanged when muted — the cue is simply silent.
void audio_set_cues_enabled(bool enabled);

void audio_set_clip_handler(audio_clip_handler_t handler);

void audio_set_begin_handler(audio_begin_handler_t handler);

// Starts capturing into the internal clip buffer. Returns immediately; a worker
// task plays the start cue and then records until audio_clip_end() or
// AUDIO_MAX_SECONDS.
esp_err_t audio_clip_begin(void);

// How long audio_clip_begin() spends on the start cue (chime, optional spoken
// "Listening.", and the echo guard) before the microphones open. The UI adds it
// to the 8 s countdown so the rail matches the time actually being recorded.
uint32_t audio_listen_prompt_ms(void);

// The descending cue that answers the tap which ends a real recording. Blocks
// for about 0.4 s, so call it on the audio worker, after capture has stopped.
void audio_play_stop_cue(void);

// Stops capture. The worker then hands the clip to the registered handler.
void audio_clip_end(void);

// Streaming playback at an arbitrary rate, used for the synthesized listening
// cues whose sample rate is fixed at AUDIO_SAMPLE_RATE.
esp_err_t audio_stream_begin(uint32_t sample_rate);
esp_err_t audio_stream_write(const int16_t *pcm, size_t frames);
void audio_stream_end(void);
