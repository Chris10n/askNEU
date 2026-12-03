#pragma once

#include "lvgl.h"

// The exact JSON the phone scans. Built from PROV_SSID / PROV_POP in prov.h.
extern const char prov_qr_payload[];

// RGB565, 4 px per QR module, no quiet zone: draw it on white.
extern const lv_image_dsc_t prov_qr_image;
