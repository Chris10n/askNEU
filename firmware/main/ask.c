

#include "ask.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "sdkconfig.h"

#include "audio.h"
#include "wav.h"

#ifndef CONFIG_ASKNEU_LOCAL_STT_URL
#define CONFIG_ASKNEU_LOCAL_STT_URL ""
#endif

static const char *TAG = "askneu_ask";

#define RESPONSE_MAX 16384

static volatile bool s_ask_cancelled;

void ask_request_cancel(void)
{
    s_ask_cancelled = true;
}

bool ask_is_cancelled(void)
{
    return s_ask_cancelled;
}

static esp_err_t write_all(esp_http_client_handle_t client, const uint8_t *data, size_t len)
{
    size_t sent = 0;

    while (sent < len) {
        int written = esp_http_client_write(client, (const char *)data + sent, len - sent);

        if (written <= 0) {
            ESP_LOGE(TAG, "write failed after %u/%u bytes", (unsigned)sent, (unsigned)len);
            return ESP_FAIL;
        }

        sent += (size_t)written;
    }

    return ESP_OK;
}

static esp_err_t read_body(esp_http_client_handle_t client, char *buffer, size_t capacity)
{
    size_t total = 0;

    while (total < capacity - 1) {
        int read = esp_http_client_read(client, buffer + total, capacity - 1 - total);

        if (read < 0) {
            ESP_LOGE(TAG, "read failed");
            return ESP_FAIL;
        }
        if (read == 0) {
            break;
        }

        total += (size_t)read;
    }

    buffer[total] = '\0';

    return ESP_OK;
}

static void parse_answer(const char *json, ask_answer_t *out)
{
    cJSON *root = cJSON_Parse(json);

    if (root == NULL) {
        ESP_LOGE(TAG, "response is not valid JSON");
        return;
    }

    const cJSON *text = cJSON_GetObjectItemCaseSensitive(root, "text");

    if (cJSON_IsString(text) && text->valuestring != NULL) {
        out->text = strdup(text->valuestring);
    }

    const cJSON *urls = cJSON_GetObjectItemCaseSensitive(root, "audio_urls");

    if (cJSON_IsArray(urls)) {
        const cJSON *first = cJSON_GetArrayItem(urls, 0);

        if (cJSON_IsString(first) && first->valuestring != NULL) {
            strlcpy(out->audio_url, first->valuestring, sizeof(out->audio_url));
        }
    }

    cJSON_Delete(root);
}

static esp_err_t ask_send_once(const uint8_t *pcm, size_t pcm_bytes, uint32_t duration_ms, ask_answer_t *out, bool *replied)
{
    if (pcm == NULL || pcm_bytes == 0 || out == NULL) {
        return ESP_ERR_INVALID_ARG;
    }

    memset(out, 0, sizeof(*out));

    esp_http_client_config_t config = {
        .url = CONFIG_ASKNEU_API_BASE_URL "/api/ask",
        .method = HTTP_METHOD_POST,
        .timeout_ms = 20000,


        .crt_bundle_attach = esp_crt_bundle_attach,
    };

    esp_http_client_handle_t client = esp_http_client_init(&config);

    if (client == NULL) {
        ESP_LOGE(TAG, "http client init failed");
        return ESP_FAIL;
    }

    char duration_header[16];
    snprintf(duration_header, sizeof(duration_header), "%lu", (unsigned long)duration_ms);

    esp_http_client_set_header(client, "Content-Type", "audio/wav");
    esp_http_client_set_header(client, "X-Device-Token", CONFIG_ASKNEU_DEVICE_TOKEN);
    esp_http_client_set_header(client, "X-Duration-Ms", duration_header);

    uint8_t header[WAV_HEADER_SIZE];
    wav_write_header(header, pcm_bytes, AUDIO_SAMPLE_RATE);

    esp_err_t err = ESP_FAIL;
    char *body = NULL;

    if (esp_http_client_open(client, WAV_HEADER_SIZE + pcm_bytes) != ESP_OK) {
        ESP_LOGE(TAG, "connect to %s failed", config.url);
        goto cleanup;
    }

    if (write_all(client, header, WAV_HEADER_SIZE) != ESP_OK ||
        write_all(client, pcm, pcm_bytes) != ESP_OK) {
        goto cleanup;
    }

    if (esp_http_client_fetch_headers(client) < 0) {
        ESP_LOGE(TAG, "no response headers");
        goto cleanup;
    }

    if (replied != NULL) {
        *replied = true;
    }

    int status = esp_http_client_get_status_code(client);

    body = malloc(RESPONSE_MAX);

    if (body == NULL) {
        ESP_LOGE(TAG, "no memory for response");
        goto cleanup;
    }

    if (read_body(client, body, RESPONSE_MAX) != ESP_OK) {
        goto cleanup;
    }

    ESP_LOGI(TAG, "status=%d body=%s", status, body);

    if (status != 200) {
        ESP_LOGE(TAG, "backend rejected the request");
        goto cleanup;
    }

    parse_answer(body, out);
    err = ESP_OK;

cleanup:
    free(body);
    esp_http_client_close(client);
    esp_http_client_cleanup(client);

    return err;
}

static esp_err_t local_transcribe(const uint8_t *pcm, size_t pcm_bytes, char **out_text)
{
    *out_text = NULL;

    esp_http_client_config_t config = {
        .url = CONFIG_ASKNEU_LOCAL_STT_URL "/transcribe",
        .method = HTTP_METHOD_POST,
        .timeout_ms = 30000,
    };

    esp_http_client_handle_t client = esp_http_client_init(&config);

    if (client == NULL) {
        ESP_LOGE(TAG, "local STT client init failed");
        return ESP_FAIL;
    }

    esp_http_client_set_header(client, "Content-Type", "audio/wav");

    uint8_t header[WAV_HEADER_SIZE];
    wav_write_header(header, pcm_bytes, AUDIO_SAMPLE_RATE);

    esp_err_t err = ESP_FAIL;
    char *body = NULL;

    if (esp_http_client_open(client, WAV_HEADER_SIZE + pcm_bytes) != ESP_OK) {
        ESP_LOGE(TAG, "connect to local STT failed");
        goto cleanup;
    }

    if (write_all(client, header, WAV_HEADER_SIZE) != ESP_OK ||
        write_all(client, pcm, pcm_bytes) != ESP_OK) {
        goto cleanup;
    }

    if (esp_http_client_fetch_headers(client) < 0) {
        ESP_LOGE(TAG, "no local STT response headers");
        goto cleanup;
    }

    if (esp_http_client_get_status_code(client) != 200) {
        ESP_LOGE(TAG, "local STT rejected the clip");
        goto cleanup;
    }

    body = malloc(RESPONSE_MAX);

    if (body == NULL || read_body(client, body, RESPONSE_MAX) != ESP_OK) {
        goto cleanup;
    }

    cJSON *root = cJSON_Parse(body);
    const cJSON *text = root != NULL ? cJSON_GetObjectItemCaseSensitive(root, "text") : NULL;

    if (cJSON_IsString(text) && text->valuestring != NULL && text->valuestring[0] != '\0') {
        *out_text = strdup(text->valuestring);
        err = *out_text != NULL ? ESP_OK : ESP_FAIL;
    }

    cJSON_Delete(root);

cleanup:
    free(body);
    esp_http_client_close(client);
    esp_http_client_cleanup(client);

    return err;
}

static esp_err_t ask_send_text_once(const char *text, ask_answer_t *out)
{
    memset(out, 0, sizeof(*out));

    cJSON *root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "text", text);
    char *json = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);

    if (json == NULL) {
        return ESP_FAIL;
    }

    esp_http_client_config_t config = {
        .url = CONFIG_ASKNEU_API_BASE_URL "/api/ask-text",
        .method = HTTP_METHOD_POST,
        .timeout_ms = 20000,
        .crt_bundle_attach = esp_crt_bundle_attach,
    };

    esp_http_client_handle_t client = esp_http_client_init(&config);
    esp_err_t err = ESP_FAIL;
    char *body = NULL;

    if (client == NULL) {
        free(json);
        return ESP_FAIL;
    }

    esp_http_client_set_header(client, "Content-Type", "application/json");
    esp_http_client_set_header(client, "X-Device-Token", CONFIG_ASKNEU_DEVICE_TOKEN);

    size_t json_len = strlen(json);

    if (esp_http_client_open(client, (int)json_len) == ESP_OK &&
        write_all(client, (const uint8_t *)json, json_len) == ESP_OK &&
        esp_http_client_fetch_headers(client) >= 0) {
        body = malloc(RESPONSE_MAX);

        if (body != NULL && read_body(client, body, RESPONSE_MAX) == ESP_OK) {
            int status = esp_http_client_get_status_code(client);

            ESP_LOGI(TAG, "ask-text status=%d body=%s", status, body);

            if (status == 200) {
                parse_answer(body, out);
                err = ESP_OK;
            }
        }
    }

    free(body);
    free(json);
    esp_http_client_close(client);
    esp_http_client_cleanup(client);

    return err;
}

esp_err_t ask_send(const uint8_t *pcm, size_t pcm_bytes, uint32_t duration_ms, ask_answer_t *out)
{
    s_ask_cancelled = false;

    bool replied = false;
    esp_err_t err = ask_send_once(pcm, pcm_bytes, duration_ms, out, &replied);

    if (err == ESP_OK) {
        return ESP_OK;
    }

    if (s_ask_cancelled) {
        return ESP_FAIL;
    }

    if (CONFIG_ASKNEU_LOCAL_STT_URL[0] != '\0') {
        char *text = NULL;

        ESP_LOGW(TAG, "cloud ask failed, trying offline local transcription");

        if (local_transcribe(pcm, pcm_bytes, &text) == ESP_OK && text != NULL && text[0] != '\0') {
            ESP_LOGI(TAG, "local transcript: %s", text);
            err = ask_send_text_once(text, out);
            free(text);

            if (err == ESP_OK) {
                return ESP_OK;
            }
        } else {
            free(text);
            ESP_LOGW(TAG, "local transcription unavailable");
        }
    }

    if (s_ask_cancelled) {
        return ESP_FAIL;
    }

    if (replied) {
        ESP_LOGW(TAG, "server answered with an error, not retrying");
        return ESP_FAIL;
    }

    ESP_LOGW(TAG, "request failed, retrying once");

    return ask_send_once(pcm, pcm_bytes, duration_ms, out, NULL);
}

esp_err_t ask_notify_state(const char *state)
{
    if (state == NULL) {
        return ESP_ERR_INVALID_ARG;
    }

    esp_http_client_config_t config = {
        .url = CONFIG_ASKNEU_API_BASE_URL "/api/tv/state",
        .method = HTTP_METHOD_POST,
        .timeout_ms = 3000,
        .crt_bundle_attach = esp_crt_bundle_attach,
    };

    esp_http_client_handle_t client = esp_http_client_init(&config);

    if (client == NULL) {
        return ESP_FAIL;
    }

    char body[32];
    int len = snprintf(body, sizeof(body), "{\"state\":\"%s\"}", state);

    esp_http_client_set_header(client, "Content-Type", "application/json");
    esp_http_client_set_header(client, "X-Device-Token", CONFIG_ASKNEU_DEVICE_TOKEN);
    esp_http_client_set_post_field(client, body, len);

    esp_err_t err = esp_http_client_perform(client);
    int status = esp_http_client_get_status_code(client);

    esp_http_client_cleanup(client);

    if (err != ESP_OK) {
        ESP_LOGW(TAG, "TV state \"%s\" failed: %s", state, esp_err_to_name(err));
        return err;
    }

    return status == 200 ? ESP_OK : ESP_FAIL;
}
