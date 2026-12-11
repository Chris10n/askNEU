// Microphone capture and speaker playback through the BSP codecs. Capture runs
// on a short worker task so the LVGL task never blocks on I2S; the worker hands
// the finished clip to the handler registered by conversation.c.

#include "audio.h"

#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

#include "bsp/esp-bsp.h"
#include "esp_codec_dev.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "wav.h"

static const char *TAG = "askneu_audio";

#define READ_CHUNK 1024
#define SPEAKER_VOLUME 100
// The codec's default curve tops out at 0 dB, but the ES8311 DAC can do +32 dB.
// +12 dB distorted the small speaker on a -8 dBFS clip, so +4 dB is the ceiling
// for now: louder than the default, still inside the amp's headroom.
#define SPEAKER_MAX_DB 4.0f
// ES7210 tops out at 37.5 dB; the BSP audio example asks for 42 dB for the
// same reason: the mics sit far from the talker and are very quiet at 0 dB.
#define MIC_GAIN_DB 42.0f
// The worker runs HTTP and cJSON, so it needs more headroom than a bare
// capture loop.
#define TASK_STACK 16384
#define TASK_PRIORITY 5

// Start cue: a glassy A4 -> C#5 swell with a soft octave shimmer, then (unless
// the Kconfig choice says otherwise) a short spoken "Listening.". The mics only
// open after the cue and the echo guard, so the prompt never ends up in the clip.
// Stop cue: the same voices falling C#5 -> A4, played once the mics are closed.
#define START_CUE_MS (180 + 25 + 260)
#define STOP_CUE_MS (150 + 20 + 230)
#define CUE_MAX_MS (START_CUE_MS > STOP_CUE_MS ? START_CUE_MS : STOP_CUE_MS)
#define CUE_MAX_SAMPLES (AUDIO_SAMPLE_RATE * CUE_MAX_MS / 1000)
#define CUE_PAUSE_MS 40
#define CUE_GUARD_MS 120
#define PI_F 3.14159265f

// Embedded once at link time from main/listening.wav (16 kHz, mono, 16-bit PCM).
extern const uint8_t listening_wav_start[] asm("_binary_listening_wav_start");
extern const uint8_t listening_wav_end[] asm("_binary_listening_wav_end");

typedef enum {
    CUE_NONE,
    CUE_START,
    CUE_STOP,
} cue_kind_t;

// One buffer, rebuilt only when the other cue is needed. Both cues play on the
// audio worker, one after the other, so they never need to coexist.
static int16_t s_cue[CUE_MAX_SAMPLES];
static cue_kind_t s_cue_kind = CUE_NONE;
static size_t s_cue_frames;

static esp_codec_dev_handle_t s_speaker;
static esp_codec_dev_handle_t s_microphone;

static uint8_t *s_clip;
static size_t s_clip_len;
static volatile bool s_recording;
static bool s_cues_enabled = true;
static TaskHandle_t s_worker;
static audio_clip_handler_t s_clip_handler;
static audio_begin_handler_t s_begin_handler;

static esp_codec_dev_sample_info_t clip_format(void)
{
    esp_codec_dev_sample_info_t format = {
        .sample_rate = AUDIO_SAMPLE_RATE,
        .channel = 1,
        .bits_per_sample = 16,
    };

    return format;
}

static void log_clip_level(void)
{
    const int16_t *samples = (const int16_t *)s_clip;
    size_t count = s_clip_len / sizeof(int16_t);
    int32_t peak = 0;
    uint64_t sum_sq = 0;

    for (size_t i = 0; i < count; i++) {
        int32_t mag = samples[i] < 0 ? -(int32_t)samples[i] : samples[i];

        if (mag > peak) {
            peak = mag;
        }
        sum_sq += (uint64_t)(mag * mag);
    }

    ESP_LOGI(TAG, "captured %.1f s peak=%ld rms=%lu",
             (double)s_clip_len / (AUDIO_SAMPLE_RATE * 2),
             (long)peak,
             (unsigned long)(count ? sqrt((double)sum_sq / count) : 0));
}

static void capture(void)
{
    esp_codec_dev_sample_info_t format = clip_format();

    // Cleared before the open so a failed open cannot leave the previous
    // recording in the buffer and resend an old question.
    s_clip_len = 0;

    if (esp_codec_dev_open(s_microphone, &format) != ESP_OK) {
        ESP_LOGE(TAG, "microphone open failed");
        return;
    }

    while (s_recording && (s_clip_len + READ_CHUNK) <= AUDIO_MAX_BYTES) {
        if (esp_codec_dev_read(s_microphone, s_clip + s_clip_len, READ_CHUNK) != ESP_OK) {
            ESP_LOGE(TAG, "microphone read failed");
            break;
        }

        s_clip_len += READ_CHUNK;
    }

    esp_codec_dev_close(s_microphone);

    log_clip_level();
}

// The curve can only be installed while the codec is open, and it only needs
// to happen once per boot.
static void apply_speaker_volume(void)
{
    static bool s_curve_set;

    if (!s_curve_set) {
        esp_codec_dev_vol_map_t map[] = {
            { .vol = 0, .db_value = -50.0f },
            { .vol = SPEAKER_VOLUME, .db_value = SPEAKER_MAX_DB },
        };
        esp_codec_dev_vol_curve_t curve = { .vol_map = map, .count = 2 };

        if (esp_codec_dev_set_vol_curve(s_speaker, &curve) == ESP_CODEC_DEV_OK) {
            s_curve_set = true;
        } else {
            ESP_LOGW(TAG, "speaker curve rejected, staying on the default");
        }
    }

    esp_codec_dev_set_out_vol(s_speaker, SPEAKER_VOLUME);
}

esp_err_t audio_stream_begin(uint32_t sample_rate)
{
    esp_codec_dev_sample_info_t format = {
        .sample_rate = sample_rate,
        .channel = 1,
        .bits_per_sample = 16,
    };

    if (esp_codec_dev_open(s_speaker, &format) != ESP_OK) {
        ESP_LOGE(TAG, "speaker open failed at %lu Hz", (unsigned long)sample_rate);
        return ESP_FAIL;
    }

    apply_speaker_volume();

    return ESP_OK;
}

esp_err_t audio_stream_write(const int16_t *pcm, size_t frames)
{
    int ret = esp_codec_dev_write(s_speaker, (void *)pcm, frames * sizeof(int16_t));

    if (ret != ESP_CODEC_DEV_OK) {
        ESP_LOGE(TAG, "speaker write failed: %d", ret);
        return ESP_FAIL;
    }

    return ESP_OK;
}

void audio_stream_end(void)
{
    esp_codec_dev_close(s_speaker);
}

typedef struct {
    float hz;
    uint16_t ms;
    float amp;
} swell_t;

// One glassy note: a cosine swell with a soft octave shimmer. The 45 ms attack
// and 140 ms release keep the small speaker from clicking, and the shimmer
// stays at 0.22 of the fundamental so the amp does not distort.
static void swell_fill(int16_t *dst, size_t frames, float hz, float amp)
{
    const size_t attack = AUDIO_SAMPLE_RATE * 45 / 1000;
    size_t release = AUDIO_SAMPLE_RATE * 140 / 1000;

    if (release > frames) {
        release = frames;
    }

    for (size_t i = 0; i < frames; i++) {
        float env = 1.0f;

        if (i < attack) {
            env = 0.5f * (1.0f - cosf(PI_F * (float)i / (float)attack));
        } else if (i + release > frames) {
            env = 0.5f * (1.0f - cosf(PI_F * (float)(frames - i) / (float)release));
        }

        float t = (float)i / (float)AUDIO_SAMPLE_RATE;
        float sample = (sinf(2.0f * PI_F * hz * t) + 0.22f * sinf(4.0f * PI_F * hz * t)) * amp * env;

        if (sample > 1.0f) {
            sample = 1.0f;
        } else if (sample < -1.0f) {
            sample = -1.0f;
        }

        dst[i] = (int16_t)(sample * 32767.0f);
    }
}

static size_t build_swells(int16_t *dst, const swell_t *notes, size_t count, size_t gap_ms)
{
    size_t pos = 0;
    const size_t gap = AUDIO_SAMPLE_RATE * gap_ms / 1000;

    for (size_t n = 0; n < count; n++) {
        size_t frames = AUDIO_SAMPLE_RATE * notes[n].ms / 1000;

        swell_fill(dst + pos, frames, notes[n].hz, notes[n].amp);
        pos += frames;

        if (n + 1 < count) {
            memset(dst + pos, 0, gap * sizeof(int16_t));
            pos += gap;
        }
    }

    return pos;
}

// Both cues share one buffer: they only play on the audio worker, one per turn,
// so the descending cue can overwrite the ascending one.
static void use_cue(cue_kind_t kind)
{
    static const swell_t start[] = {
        { .hz = 440.00f, .ms = 180, .amp = 0.32f },
        { .hz = 554.37f, .ms = 260, .amp = 0.36f },
    };
    static const swell_t stop[] = {
        { .hz = 554.37f, .ms = 150, .amp = 0.28f },
        { .hz = 440.00f, .ms = 230, .amp = 0.25f },
    };

    if (s_cue_kind == kind) {
        return;
    }

    s_cue_frames = kind == CUE_START ? build_swells(s_cue, start, 2, 25)
                                     : build_swells(s_cue, stop, 2, 20);
    s_cue_kind = kind;
}

// Streams PCM held in flash. The data is copied through a small RAM buffer so
// the codec never sees a pointer into mapped SPI flash.
static esp_err_t play_pcm(const int16_t *pcm, size_t frames, uint32_t sample_rate)
{
    int16_t chunk[256];
    esp_err_t err = audio_stream_begin(sample_rate);

    if (err != ESP_OK) {
        return err;
    }

    for (size_t done = 0; done < frames; done += 256) {
        size_t count = frames - done > 256 ? 256 : frames - done;

        memcpy(chunk, pcm + done, count * sizeof(int16_t));

        if (audio_stream_write(chunk, count) != ESP_OK) {
            err = ESP_FAIL;
            break;
        }
    }

    audio_stream_end();

    return err;
}

static bool voice_info(wav_info_t *info)
{
    size_t len = (size_t)(listening_wav_end - listening_wav_start);

    if (!wav_parse(listening_wav_start, len, info)) {
        return false;
    }

    if (info->channels != 1 || info->bits_per_sample != 16) {
        ESP_LOGW(TAG, "listening.wav must be 16-bit mono PCM; skipping the voice cue");
        return false;
    }

    return true;
}

static uint32_t voice_ms(void)
{
    static uint32_t cached;
    wav_info_t info;

    if (cached == 0) {
        cached = voice_info(&info)
                     ? (uint32_t)((uint64_t)info.pcm_bytes * 1000 / (info.sample_rate * 2))
                     : 1;
    }

    return cached;
}

static void play_voice(void)
{
    wav_info_t info;

    if (!voice_info(&info)) {
        return;
    }

    play_pcm((const int16_t *)(listening_wav_start + info.pcm_offset),
             info.pcm_bytes / sizeof(int16_t), info.sample_rate);
}

// Runs on the audio worker before capture, so a tap never blocks LVGL.
static void play_listen_prompt(void)
{
    ESP_LOGD(TAG, "start cue");

#if CONFIG_ASKNEU_CUE_CHIME || CONFIG_ASKNEU_CUE_CHIME_VOICE
    if (s_cues_enabled) {
        use_cue(CUE_START);
        play_pcm(s_cue, s_cue_frames, AUDIO_SAMPLE_RATE);
    }
#endif

#if CONFIG_ASKNEU_CUE_VOICE || CONFIG_ASKNEU_CUE_CHIME_VOICE
    if (s_cues_enabled) {
        vTaskDelay(pdMS_TO_TICKS(CUE_PAUSE_MS));
        play_voice();
    }
#endif

    // Let the speaker settle so the microphones do not record the tail.
    vTaskDelay(pdMS_TO_TICKS(CUE_GUARD_MS));
}

// The mirror image of the start cue, played once capture is over. The mics are
// already closed, so there is no echo to guard against.
void audio_set_cues_enabled(bool enabled)
{
    s_cues_enabled = enabled;
}

void audio_play_stop_cue(void)
{
    if (!s_cues_enabled) {
        return;
    }

    ESP_LOGD(TAG, "stop cue");
    use_cue(CUE_STOP);
    play_pcm(s_cue, s_cue_frames, AUDIO_SAMPLE_RATE);
}

uint32_t audio_listen_prompt_ms(void)
{
    uint32_t ms = CUE_GUARD_MS;

#if CONFIG_ASKNEU_CUE_CHIME || CONFIG_ASKNEU_CUE_CHIME_VOICE
    ms += START_CUE_MS;
#endif

#if CONFIG_ASKNEU_CUE_VOICE || CONFIG_ASKNEU_CUE_CHIME_VOICE
    ms += CUE_PAUSE_MS + voice_ms();
#endif

    return ms;
}

static void audio_worker(void *arg)
{
    play_listen_prompt();

    // The cue has played and the microphones are about to open: tell the TV
    // the turn has started, so it shows "Processing answer..." while the
    // student is still speaking here. Best effort — a missed post only costs
    // the TV a few seconds of stale screen, and on_clip posts again.
    if (s_begin_handler != NULL) {
        s_begin_handler();
    }

    capture();

    // Called even for an empty clip: a tap that recorded nothing still needs an
    // answer on screen, and only the handler knows what to say.
    if (s_clip_handler != NULL) {
        s_clip_handler(s_clip, s_clip_len);
    }

    s_worker = NULL;
    vTaskDelete(NULL);
}

esp_err_t audio_init(void)
{
    // Do not call bsp_audio_init() first: the codec helpers only bring up the
    // I2C bus (needed to talk to ES8311/ES7210) when I2S is not up yet. Calling
    // it here made them skip bsp_i2c_init() and assert on a NULL i2c_ctrl_if.
    s_speaker = bsp_audio_codec_speaker_init();
    s_microphone = bsp_audio_codec_microphone_init();

    if (s_speaker == NULL || s_microphone == NULL) {
        ESP_LOGE(TAG, "codec init failed (speaker=%p, mic=%p)", s_speaker, s_microphone);
        return ESP_FAIL;
    }

    // PSRAM keeps 256 KB of clip data out of the small internal heap.
    s_clip = heap_caps_malloc(AUDIO_MAX_BYTES, MALLOC_CAP_SPIRAM);

    if (s_clip == NULL) {
        ESP_LOGE(TAG, "clip buffer allocation failed");
        return ESP_ERR_NO_MEM;
    }

    esp_codec_dev_set_in_gain(s_microphone, MIC_GAIN_DB);

#if CONFIG_ASKNEU_CUE_VOICE
    const char *cue = "voice only";
#elif CONFIG_ASKNEU_CUE_CHIME_VOICE
    const char *cue = "chime + voice";
#else
    const char *cue = "chime";
#endif

    ESP_LOGI(TAG, "cue: %s, microphones open %lu ms after the tap", cue,
             (unsigned long)audio_listen_prompt_ms());

    ESP_LOGI(TAG, "ready (%d Hz mono, %d s max, mic gain %.1f dB)",
             AUDIO_SAMPLE_RATE, AUDIO_MAX_SECONDS, MIC_GAIN_DB);

    return ESP_OK;
}

void audio_set_clip_handler(audio_clip_handler_t handler)
{
    s_clip_handler = handler;
}

void audio_set_begin_handler(audio_begin_handler_t handler)
{
    s_begin_handler = handler;
}

esp_err_t audio_clip_begin(void)
{
    if (s_worker != NULL) {
        return ESP_ERR_INVALID_STATE;
    }

    s_recording = true;

    if (xTaskCreate(audio_worker, "audio_clip", TASK_STACK, NULL, TASK_PRIORITY, &s_worker) != pdPASS) {
        s_recording = false;
        s_worker = NULL;
        return ESP_ERR_NO_MEM;
    }

    return ESP_OK;
}

void audio_clip_end(void)
{
    s_recording = false;
}
