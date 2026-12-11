#pragma once

#include "esp_err.h"

esp_err_t wifi_start(void);

void wifi_factory_reset(void);

const char *wifi_ip(void);
