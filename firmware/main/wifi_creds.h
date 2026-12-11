#pragma once

#include <stdbool.h>

#include "esp_wifi.h"

bool wifi_creds_load(wifi_config_t *config);

void wifi_creds_save(const wifi_sta_config_t *sta);

void wifi_creds_erase(void);

bool wifi_creds_seed_allowed(void);
