#pragma once

#include <stdbool.h>

#include "esp_err.h"

esp_err_t wifi_setup_run(void);

bool wifi_setup_active(void);
