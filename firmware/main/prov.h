#pragma once

// The setup access point's name and code, in one place, because the QR bitmap
// in prov_qr.c is generated from these exact strings. Change them here and run
// tools/make_prov_qr.py, or the printed code stops matching the screen.
#define PROV_SSID "PROV_AskNEU"
#define PROV_POP "askneu"
