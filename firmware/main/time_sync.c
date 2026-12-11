// Clock sync over SNTP. Without it the board's clock is 1970 and any HTTPS
// request fails certificate validation, which looks like the backend is down.
//
// The clock is first set to the firmware build time, so HTTPS can start before
// NTP answers. The configured servers are then tried one by one; the first
// reply wins. Sequential attempts matter because lwIP is built with a single
// SNTP server slot (CONFIG_LWIP_SNTP_MAX_SERVERS=1), and because campus and
// mobile networks often block UDP 123 to the first pool they can reach.

#include "time_sync.h"

#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>

#include "esp_log.h"
#include "esp_netif_sntp.h"
#include "freertos/FreeRTOS.h"

static const char *TAG = "askneu_time";

// main/CMakeLists.txt stamps this at configure time. 0 means "unknown", in
// which case only NTP can set the clock.
#ifndef ASKNEU_BUILD_EPOCH
#define ASKNEU_BUILD_EPOCH 0
#endif

#define NTP_TIMEOUT_MS 6000
#define NTP_MAX_SERVERS 4
#define NTP_LIST_MAX_LEN 256

static void log_utc(const char *prefix, time_t when)
{
    struct tm utc;

    gmtime_r(&when, &utc);
    ESP_LOGI(TAG, "%s %04d-%02d-%02d %02d:%02d:%02d UTC", prefix,
             utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday,
             utc.tm_hour, utc.tm_min, utc.tm_sec);
}

// Runs on the SNTP task, so it may log but must not touch LVGL or the network.
static void on_sync(struct timeval *tv)
{
    log_utc("NTP reply:", tv->tv_sec);
}

static void set_clock(time_t seconds)
{
    struct timeval tv = {
        .tv_sec = seconds,
        .tv_usec = 0,
    };

    if (settimeofday(&tv, NULL) != 0) {
        ESP_LOGW(TAG, "could not set the clock");
    }
}

static size_t parse_servers(const char *input, char *buffer, size_t buffer_len,
                            const char *servers[NTP_MAX_SERVERS])
{
    if (input == NULL || buffer_len == 0) {
        return 0;
    }

    snprintf(buffer, buffer_len, "%s", input);

    size_t count = 0;
    char *save = NULL;

    for (char *token = strtok_r(buffer, ",", &save);
         token != NULL && count < NTP_MAX_SERVERS;
         token = strtok_r(NULL, ",", &save)) {
        while (*token == ' ' || *token == '\t') {
            token++;
        }

        size_t len = strlen(token);

        while (len > 0 && (token[len - 1] == ' ' || token[len - 1] == '\t')) {
            token[--len] = '\0';
        }

        if (len > 0) {
            servers[count++] = token;
        }
    }

    return count;
}

static esp_err_t try_server(const char *server)
{
    esp_sntp_config_t config = ESP_NETIF_SNTP_DEFAULT_CONFIG(server);

    config.sync_cb = on_sync;

    esp_err_t err = esp_netif_sntp_init(&config);

    if (err != ESP_OK) {
        ESP_LOGW(TAG, "cannot start SNTP for %s: %s", server, esp_err_to_name(err));
        return err;
    }

    err = esp_netif_sntp_sync_wait(pdMS_TO_TICKS(NTP_TIMEOUT_MS));

    if (err != ESP_OK) {
        ESP_LOGW(TAG, "%s did not answer within %d ms", server, NTP_TIMEOUT_MS);
        esp_netif_sntp_deinit();
    }

    return err;
}

esp_err_t time_sync_start(void)
{
    // A slightly wrong clock still passes certificate validity checks, so the
    // kiosk can take a question the moment Wi-Fi is up. NTP corrects it later.
    if (ASKNEU_BUILD_EPOCH > 0) {
        set_clock((time_t)ASKNEU_BUILD_EPOCH);
        ESP_LOGI(TAG, "clock starts at the firmware build time");
    }

    char buffer[NTP_LIST_MAX_LEN];
    const char *servers[NTP_MAX_SERVERS];
    size_t count = parse_servers(CONFIG_ASKNEU_NTP_SERVERS, buffer, sizeof(buffer), servers);

    if (count == 0) {
        servers[count++] = "pool.ntp.org";
    }

    for (size_t i = 0; i < count; i++) {
        ESP_LOGI(TAG, "asking %s for the time", servers[i]);

        if (try_server(servers[i]) == ESP_OK) {
            log_utc("clock set to", time(NULL));
            return ESP_OK;
        }
    }

    ESP_LOGW(TAG, "no NTP reply; keeping the firmware build time");

    // The caller treats this as non-fatal either way, but a usable clock means
    // HTTPS is not silently broken.
    return ESP_OK;
}
