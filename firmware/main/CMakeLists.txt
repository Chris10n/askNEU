# No REQUIRES list on purpose: with none, main implicitly depends on every
# component in the build. A manual list broke nvs_flash.h / esp_netif.h
# resolution.
idf_component_register(
    SRCS
        "main.c"
        "audio.c"
        "ask.c"
        "askneu_logo.c"
        "button.c"
        "conversation.c"
        "prov_qr.c"
        "time_sync.c"
        "ui.c"
        "wav.c"
        "wifi.c"
        "wifi_creds.c"
        "wifi_setup.c"
    INCLUDE_DIRS "."
    EMBED_FILES "listening.wav"
)

# Stamped once per configure so the clock can start at a time inside the HTTPS
# certificate validity window before NTP answers (see time_sync.c).
string(TIMESTAMP ASKNEU_BUILD_EPOCH "%s" UTC)
target_compile_definitions(${COMPONENT_LIB} PRIVATE ASKNEU_BUILD_EPOCH=${ASKNEU_BUILD_EPOCH})
