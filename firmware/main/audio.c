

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
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "wav.h"

static const char *TAG = "askneu_audio";

#define READ_CHUNK 1024
#define SPEAKER_VOLUME 100

#define SPEAKER_MAX_DB 4.0f

#define MIC_GAIN_DB 36.0f

#define TASK_STACK 16384
#define TASK_PRIORITY 5

#define START_CUE_MS 950
#define STOP_CUE_MS (150 + 20 + 230)
#define CUE_MAX_MS (START_CUE_MS > STOP_CUE_MS ? START_CUE_MS : STOP_CUE_MS)
#define CUE_MAX_SAMPLES (AUDIO_SAMPLE_RATE * CUE_MAX_MS / 1000)
#define CUE_PAUSE_MS 40
#define CUE_GUARD_MS 120
#define PI_F 3.14159265f

extern const uint8_t listening_wav_start[] asm("_binary_listening_wav_start");
extern const uint8_t listening_wav_end[] asm("_binary_listening_wav_end");

static int16_t *s_cue_start;
static int16_t *s_cue_stop;
static size_t s_cue_start_frames;
static size_t s_cue_stop_frames;

static esp_codec_dev_handle_t s_speaker;
static esp_codec_dev_handle_t s_microphone;

static uint8_t *s_clip;
static size_t s_clip_len;
static volatile bool s_recording;
static volatile bool s_cue_abort;
static SemaphoreHandle_t s_speaker_lock;
static TaskHandle_t s_worker;
static TaskHandle_t s_cue_worker;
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

static void record_until_stop(void)
{
    while (s_recording && (s_clip_len + READ_CHUNK) <= AUDIO_MAX_BYTES) {
        if (esp_codec_dev_read(s_microphone, s_clip + s_clip_len, READ_CHUNK) != ESP_OK) {
            ESP_LOGE(TAG, "microphone read failed");
            break;
        }

        s_clip_len += READ_CHUNK;
    }
}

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

static void crystal_note_add(int16_t *dst, size_t total, size_t start, float hz, float amp)
{
    for (size_t i = start; i < total; i++) {
        float t = (float)(i - start) / (float)AUDIO_SAMPLE_RATE;
        float attack = 1.0f - expf(-t * 90.0f);
        float tone = sinf(2.0f * PI_F * hz * t) * expf(-t * 3.0f) +
                     0.35f * sinf(4.0f * PI_F * hz * t) * expf(-t * 7.0f) +
                     0.18f * sinf(5.52f * PI_F * hz * t) * expf(-t * 11.0f) +
                     0.07f * sinf(10.8f * PI_F * hz * t) * expf(-t * 18.0f);
        float value = (float)dst[i] + attack * tone * amp * 32767.0f;

        if (value > 30000.0f) {
            value = 30000.0f;
        } else if (value < -30000.0f) {
            value = -30000.0f;
        }

        dst[i] = (int16_t)value;
    }
}

static size_t build_crystal_chime(int16_t *dst)
{
    static int16_t *echo_src;
    const size_t total = CUE_MAX_SAMPLES;
    const size_t second = AUDIO_SAMPLE_RATE * 210 / 1000;

    memset(dst, 0, total * sizeof(int16_t));
    crystal_note_add(dst, total, 0, 880.0f, 0.26f);
    crystal_note_add(dst, total, second, 1318.51f, 0.22f);

    if (echo_src == NULL) {
        echo_src = heap_caps_malloc(total * sizeof(int16_t), MALLOC_CAP_SPIRAM);
    }

    if (echo_src == NULL) {
        return total;
    }

    memcpy(echo_src, dst, total * sizeof(int16_t));

    const size_t delay1 = AUDIO_SAMPLE_RATE * 90 / 1000;
    const size_t delay2 = AUDIO_SAMPLE_RATE * 180 / 1000;

    for (size_t i = 0; i < total; i++) {
        float value = (float)echo_src[i];

        if (i >= delay1) {
            value += (float)echo_src[i - delay1] * 0.12f;
        }
        if (i >= delay2) {
            value += (float)echo_src[i - delay2] * 0.06f;
        }
        if (value > 30000.0f) {
            value = 30000.0f;
        } else if (value < -30000.0f) {
            value = -30000.0f;
        }

        dst[i] = (int16_t)value;
    }

    return total;
}

static size_t build_stop_cue(int16_t *dst)
{
    static const swell_t stop[] = {
        { .hz = 554.37f, .ms = 150, .amp = 0.28f },
        { .hz = 440.00f, .ms = 230, .amp = 0.25f },
    };

    return build_swells(dst, stop, 2, 20);
}

static esp_err_t write_pcm(const int16_t *pcm, size_t frames, const volatile bool *abort)
{
    const size_t step = 1024;

    for (size_t done = 0; done < frames; done += step) {
        if (abort != NULL && *abort) {
            return ESP_ERR_TIMEOUT;
        }

        size_t count = frames - done > step ? step : frames - done;

        if (audio_stream_write(pcm + done, count) != ESP_OK) {
            return ESP_FAIL;
        }
    }

    return ESP_OK;
}

static void write_silence(size_t frames, const volatile bool *abort)
{
    static const int16_t zeros[512] = {0};
    size_t done = 0;

    while (done < frames) {
        if (abort != NULL && *abort) {
            return;
        }

        size_t count = frames - done > sizeof(zeros) / sizeof(zeros[0])
                           ? sizeof(zeros) / sizeof(zeros[0])
                           : frames - done;

        if (audio_stream_write(zeros, count) != ESP_OK) {
            return;
        }

        done += count;
    }
}

static esp_err_t play_pcm(const int16_t *pcm, size_t frames)
{
    xSemaphoreTake(s_speaker_lock, portMAX_DELAY);
    esp_err_t err = write_pcm(pcm, frames, NULL);
    xSemaphoreGive(s_speaker_lock);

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

static void play_listen_cue(void)
{
    // Speaker stays open and both cues are prebuilt at boot, so the
    // first sample leaves immediately and identically on every tap.
    xSemaphoreTake(s_speaker_lock, portMAX_DELAY);

#if CONFIG_ASKNEU_CUE_CHIME || CONFIG_ASKNEU_CUE_CHIME_VOICE
    write_pcm(s_cue_start, s_cue_start_frames, &s_cue_abort);
#endif

#if CONFIG_ASKNEU_CUE_VOICE || CONFIG_ASKNEU_CUE_CHIME_VOICE
    if (!s_cue_abort) {
        wav_info_t info;

        write_silence(AUDIO_SAMPLE_RATE * CUE_PAUSE_MS / 1000, &s_cue_abort);

        if (!s_cue_abort && voice_info(&info)) {
            if (info.sample_rate == AUDIO_SAMPLE_RATE) {
                write_pcm((const int16_t *)(listening_wav_start + info.pcm_offset),
                          info.pcm_bytes / sizeof(int16_t), &s_cue_abort);
            } else {
                ESP_LOGW(TAG, "voice cue is %lu Hz, stream is %d Hz; skipping voice",
                         (unsigned long)info.sample_rate, AUDIO_SAMPLE_RATE);
            }
        }
    }
#endif

    if (!s_cue_abort) {
        write_silence(AUDIO_SAMPLE_RATE * 40 / 1000, &s_cue_abort);
    }

    xSemaphoreGive(s_speaker_lock);
}

static void cue_worker(void *arg)
{
    play_listen_cue();
    s_cue_worker = NULL;
    vTaskDelete(NULL);
}

void audio_play_stop_cue(void)
{
    ESP_LOGD(TAG, "stop cue");
    play_pcm(s_cue_stop, s_cue_stop_frames);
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
    esp_codec_dev_sample_info_t format = clip_format();

    s_clip_len = 0;

    if (esp_codec_dev_open(s_microphone, &format) != ESP_OK) {
        ESP_LOGE(TAG, "microphone open failed");
    } else {
        record_until_stop();
        esp_codec_dev_close(s_microphone);
        log_clip_level();
    }

    if (s_clip_handler != NULL) {
        s_clip_handler(s_clip, s_clip_len);
    }

    s_worker = NULL;
    vTaskDelete(NULL);
}

esp_err_t audio_init(void)
{

    s_speaker = bsp_audio_codec_speaker_init();
    s_microphone = bsp_audio_codec_microphone_init();

    if (s_speaker == NULL || s_microphone == NULL) {
        ESP_LOGE(TAG, "codec init failed (speaker=%p, mic=%p)", s_speaker, s_microphone);
        return ESP_FAIL;
    }

    s_clip = heap_caps_malloc(AUDIO_MAX_BYTES, MALLOC_CAP_SPIRAM);

    if (s_clip == NULL) {
        ESP_LOGE(TAG, "clip buffer allocation failed");
        return ESP_ERR_NO_MEM;
    }

    s_cue_start = heap_caps_malloc(CUE_MAX_SAMPLES * sizeof(int16_t), MALLOC_CAP_SPIRAM);
    s_cue_stop = heap_caps_malloc(CUE_MAX_SAMPLES * sizeof(int16_t), MALLOC_CAP_SPIRAM);

    if (s_cue_start == NULL || s_cue_stop == NULL) {
        ESP_LOGE(TAG, "cue buffer allocation failed");
        return ESP_ERR_NO_MEM;
    }

    s_speaker_lock = xSemaphoreCreateMutex();

    if (s_speaker_lock == NULL) {
        ESP_LOGE(TAG, "speaker lock allocation failed");
        return ESP_ERR_NO_MEM;
    }

    // Prebuild both cues so every tap plays the identical samples with
    // no synthesis delay, and keep the speaker open so playback starts
    // the moment the tap lands.
    s_cue_start_frames = build_crystal_chime(s_cue_start);
    s_cue_stop_frames = build_stop_cue(s_cue_stop);

    if (audio_stream_begin(AUDIO_SAMPLE_RATE) != ESP_OK) {
        ESP_LOGW(TAG, "speaker pre-open failed, cues will be silent");
    }

    esp_codec_dev_set_in_gain(s_microphone, MIC_GAIN_DB);

#if CONFIG_ASKNEU_CUE_VOICE
    const char *cue = "voice only";
#elif CONFIG_ASKNEU_CUE_CHIME_VOICE
    const char *cue = "chime + voice";
#else
    const char *cue = "chime";
#endif

    ESP_LOGI(TAG, "cue: %s, microphones open at the tap (prompt runs ~%lu ms alongside)", cue,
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
    s_cue_abort = false;

    if (xTaskCreate(audio_worker, "audio_clip", TASK_STACK, NULL, TASK_PRIORITY, &s_worker) != pdPASS) {
        s_recording = false;
        s_worker = NULL;
        return ESP_ERR_NO_MEM;
    }

    if (xTaskCreate(cue_worker, "audio_cue", 8192, NULL, TASK_PRIORITY + 1, &s_cue_worker) != pdPASS) {
        ESP_LOGW(TAG, "cue task unavailable, recording without the prompt");
        s_cue_worker = NULL;
    }

    if (s_begin_handler != NULL) {
        s_begin_handler();
    }

    return ESP_OK;
}

void audio_clip_end(void)
{
    s_recording = false;
    s_cue_abort = true;
}
