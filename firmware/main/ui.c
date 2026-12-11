// The kiosk screen: a luminous orb the student taps to talk, a matching card
// for the answer, and the setup card with the provisioning QR code.
//
// Only the orb moves at rest, and every animation is stopped when its state
// ends, so the display task is idle between turns. All public functions take
// the LVGL lock themselves and may be called from any task; the private
// helpers assume the lock is already held.

#include "ui.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <time.h>

#include "audio.h"
#include "conversation.h"
#include "bsp/esp-bsp.h"
#include "esp_log.h"
#include "lvgl.h"
#include "nvs.h"
#include "prov_qr.h"

static const char *TAG = "askneu_ui";

// Deep maroon stage with brighter red waves, white card, maroon orb — the
// same palette as the TV display, adapted to the 320x240 devkit screen. Two
// font sizes only (14 and 20), so hierarchy comes from colour, spacing and
// letter case.
#define COLOR_BG_TOP 0x7A111D
#define COLOR_BG_BOTTOM 0x4E0A13
#define COLOR_TEXT 0x4E1020
#define COLOR_MUTED 0x8A6870
#define COLOR_MAROON 0x781B2B
#define COLOR_RED 0xA52D32
#define COLOR_GREEN 0x42A66A
#define COLOR_GREEN_DARK 0x2F7D4F
#define COLOR_GREEN_TINT 0xEAF7EF
#define COLOR_AMBER 0xE7A04A
#define COLOR_AMBER_DARK 0x8A6400
#define COLOR_AMBER_TINT 0xFFF4E0
#define COLOR_RED_TINT 0xFDECEC
#define COLOR_ERROR 0xA52D32
#define COLOR_PANEL 0xFFFFFF
#define COLOR_BORDER 0xEAD9D5
#define COLOR_RAIL 0xF7E8E4
#define COLOR_DISABLED 0xE8DDDA
#define COLOR_ON_MAROON 0xFFFFFF
#define COLOR_ON_DARK_MUTED 0xD9B8BC
#define COLOR_LOGO_GREEN 0x177245
#define COLOR_LOGO_MAROON 0x7A1E05

#define ORB_SIZE 96
#define CORE_SIZE 56
#define BAR_COUNT 5
#define BAR_WIDTH 5
#define BAR_STEP 10
#define PULSE_MIN 58
#define PULSE_MAX 112
#define COUNT_WIDTH 96
#define STAGE_TOP 40
#define STAGE_HEIGHT 168

#define CARD_MARGIN 8
#define CARD_TOP 6
#define CARD_HEIGHT 172
#define CARD_PAD 12
#define CARD_BODY_TOP 36

#define ACTION_HEIGHT 42
#define ACTION_BOTTOM 8
#define ACTION_GAP 8

typedef enum {
    ORB_IDLE,
    ORB_LISTENING,
    ORB_THINKING,
    ORB_ALERT,
} orb_mode_t;

static lv_obj_t *s_header;
static lv_obj_t *s_pill;
static lv_obj_t *s_pill_dot;
static lv_obj_t *s_pill_label;
static lv_obj_t *s_stage;
static lv_obj_t *s_footer;
static lv_obj_t *s_footer_bar;
static lv_obj_t *s_clock;
static lv_obj_t *s_bell_slash;
static lv_obj_t *s_toast;
static lv_obj_t *s_toast_label;
static lv_timer_t *s_toast_timer;
static bool s_sound_on = true;
static lv_obj_t *s_shape_mid;
static lv_obj_t *s_orb;
static lv_obj_t *s_mic;
static lv_obj_t *s_wave_l;
static lv_obj_t *s_wave_r;
static lv_obj_t *s_wave_bars[14];
static lv_obj_t *s_wordmark;
static lv_obj_t *s_header_clock;
static lv_obj_t *s_header_divider;
static lv_obj_t *s_glow;
static lv_obj_t *s_wave_bottom;
static lv_obj_t *s_breathe;
static lv_obj_t *s_pulse_a;
static lv_obj_t *s_pulse_b;
static lv_obj_t *s_core;
static lv_obj_t *s_spinner;
static lv_obj_t *s_bars[BAR_COUNT];
static lv_obj_t *s_caption;
static lv_obj_t *s_hint;
static lv_obj_t *s_countdown;
static lv_obj_t *s_count_fill;
static lv_obj_t *s_card;
static lv_obj_t *s_eyebrow;
static lv_obj_t *s_answer_box;
static lv_obj_t *s_answer;
static lv_obj_t *s_answer_hint;
static lv_obj_t *s_replay;
static lv_obj_t *s_ask_again;
static lv_obj_t *s_setup;
static lv_obj_t *s_setup_ssid;
static lv_obj_t *s_setup_code;
static bool s_capturing;
static bool s_manual_scroll;

static void scroll_y_anim_cb(void *var, int32_t y);
static void on_talk_button(lv_event_t *event);
static void on_sound_button(lv_event_t *event);
static void build_card(lv_obj_t *screen);
static void build_setup_screen(lv_obj_t *screen);

/* ------------------------------------------------------------------------- */
/* Small builders                                                            */
/* ------------------------------------------------------------------------- */

static lv_obj_t *make_obj(lv_obj_t *parent)
{
    lv_obj_t *obj = lv_obj_create(parent);

    lv_obj_remove_style_all(obj);
    lv_obj_set_scrollable(obj, false);

    return obj;
}

// Decoration: never steals the tap from the orb underneath.
static lv_obj_t *make_decor(lv_obj_t *parent)
{
    lv_obj_t *obj = make_obj(parent);

    lv_obj_set_clickable(obj, false);

    return obj;
}

static lv_obj_t *make_label(lv_obj_t *parent, const char *text, uint32_t color,
                            const lv_font_t *font)
{
    lv_obj_t *label = lv_label_create(parent);

    lv_label_set_text(label, text);
    lv_obj_set_style_text_color(label, lv_color_hex(color), 0);
    lv_obj_set_style_text_font(label, font, 0);

    return label;
}

static lv_obj_t *make_circle(lv_obj_t *parent, int32_t size, uint32_t color, lv_opa_t opa)
{
    lv_obj_t *obj = make_decor(parent);

    lv_obj_set_size(obj, size, size);
    lv_obj_set_style_radius(obj, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(obj, lv_color_hex(color), 0);
    lv_obj_set_style_bg_opa(obj, opa, 0);

    return obj;
}

static lv_obj_t *make_ring(lv_obj_t *parent, int32_t size, uint32_t color, lv_opa_t opa,
                           int32_t width)
{
    lv_obj_t *obj = make_circle(parent, size, color, LV_OPA_TRANSP);

    lv_obj_set_style_border_width(obj, width, 0);
    lv_obj_set_style_border_color(obj, lv_color_hex(color), 0);
    lv_obj_set_style_border_opa(obj, opa, 0);

    return obj;
}

static void label_set(lv_obj_t *label, const char *text, uint32_t color)
{
    lv_label_set_text(label, text);
    lv_obj_set_style_text_color(label, lv_color_hex(color), 0);
}

static void hint_set(const char *text, uint32_t color)
{
    label_set(s_hint, text, color);
}

// Header status pill (dot + short state word). Caller holds the LVGL lock.
static void pill_set(const char *text, uint32_t dot, uint32_t bg, uint32_t fg)
{
    lv_label_set_text(s_pill_label, text);
    lv_obj_set_style_text_color(s_pill_label, lv_color_hex(fg), 0);
    lv_obj_set_style_bg_color(s_pill_dot, lv_color_hex(dot), 0);
    lv_obj_set_style_bg_color(s_pill, lv_color_hex(bg), 0);
    lv_obj_set_style_border_color(s_pill, lv_color_hex(dot), 0);
    // Shrink-wrap the pill to the state word (READY is short, PROCESSING is
    // not); the right-aligned pill keeps its right edge pinned.
    lv_obj_update_layout(s_pill_label);
    int32_t width = lv_obj_get_width(s_pill_label) + 34;
    lv_obj_set_width(s_pill, width < 76 ? 76 : width);
}

// Caller holds the LVGL lock. Drives the answer box from top to bottom.
static void scroll_y_anim_cb(void *var, int32_t y)
{
    lv_obj_scroll_to_y((lv_obj_t *)var, y, LV_ANIM_OFF);
}

/* ------------------------------------------------------------------------- */
/* Animations                                                                */
/* ------------------------------------------------------------------------- */

static void breathe_anim_cb(void *var, int32_t v)
{
    lv_obj_t *ring = (lv_obj_t *)var;

    lv_obj_set_size(ring, v, v);
    lv_obj_center(ring);
}

static void pulse_anim_cb(void *var, int32_t v)
{
    lv_obj_t *ring = (lv_obj_t *)var;
    int32_t t = (v - PULSE_MIN) * 100 / (PULSE_MAX - PULSE_MIN);

    lv_obj_set_size(ring, v, v);
    lv_obj_center(ring);
    lv_obj_set_style_border_opa(ring, (lv_opa_t)(70 - t * 70 / 100), 0);
}

static void spin_anim_cb(void *var, int32_t v)
{
    lv_arc_set_rotation((lv_obj_t *)var, v);
}

static void bar_anim_cb(void *var, int32_t v)
{
    lv_obj_t *bar = (lv_obj_t *)var;
    int32_t x = (int32_t)(intptr_t)lv_obj_get_user_data(bar);

    lv_obj_set_height(bar, v);
    lv_obj_align(bar, LV_ALIGN_CENTER, x, 0);
}

static void count_anim_cb(void *var, int32_t v)
{
    lv_obj_set_width((lv_obj_t *)var, v);
}

// Caller holds the lock. Stops every animation the orb owns so a new state
// never leaves an old one running behind it.
static void anim_stop_all(void)
{
    lv_anim_delete(s_breathe, breathe_anim_cb);
    lv_anim_delete(s_pulse_a, pulse_anim_cb);
    lv_anim_delete(s_pulse_b, pulse_anim_cb);
    lv_anim_delete(s_spinner, spin_anim_cb);
    lv_anim_delete(s_count_fill, count_anim_cb);

    for (int i = 0; i < BAR_COUNT; i++) {
        lv_anim_delete(s_bars[i], bar_anim_cb);
    }

    for (int i = 0; i < 14; i++) {
        if (s_wave_bars[i] != NULL) {
            lv_anim_delete(s_wave_bars[i], bar_anim_cb);
        }
    }

    lv_obj_set_style_border_opa(s_pulse_a, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_opa(s_pulse_b, LV_OPA_TRANSP, 0);
    lv_obj_set_width(s_count_fill, 1);
}

static void start_breathe(int32_t from, int32_t to, uint32_t duration, lv_opa_t opa)
{
    lv_obj_set_size(s_breathe, from, from);
    lv_obj_center(s_breathe);
    lv_obj_set_style_border_opa(s_breathe, opa, 0);

    lv_anim_t anim;

    lv_anim_init(&anim);
    lv_anim_set_var(&anim, s_breathe);
    lv_anim_set_values(&anim, from, to);
    lv_anim_set_duration(&anim, duration);
    lv_anim_set_reverse_duration(&anim, duration);
    lv_anim_set_repeat_count(&anim, LV_ANIM_REPEAT_INFINITE);
    lv_anim_set_path_cb(&anim, lv_anim_path_ease_in_out);
    lv_anim_set_exec_cb(&anim, breathe_anim_cb);
    lv_anim_start(&anim);
}

static void start_pulse(lv_obj_t *ring, uint32_t delay)
{
    lv_obj_set_hidden(ring, false);
    lv_obj_set_size(ring, PULSE_MIN, PULSE_MIN);
    lv_obj_center(ring);
    lv_obj_set_style_border_opa(ring, LV_OPA_70, 0);

    lv_anim_t anim;

    lv_anim_init(&anim);
    lv_anim_set_var(&anim, ring);
    lv_anim_set_values(&anim, PULSE_MIN, PULSE_MAX);
    lv_anim_set_duration(&anim, 1500);
    lv_anim_set_delay(&anim, delay);
    lv_anim_set_repeat_count(&anim, LV_ANIM_REPEAT_INFINITE);
    lv_anim_set_path_cb(&anim, lv_anim_path_ease_out);
    lv_anim_set_exec_cb(&anim, pulse_anim_cb);
    lv_anim_start(&anim);
}

static void start_spinner(void)
{
    lv_arc_set_rotation(s_spinner, 0);

    lv_anim_t anim;

    lv_anim_init(&anim);
    lv_anim_set_var(&anim, s_spinner);
    lv_anim_set_values(&anim, 0, 360);
    lv_anim_set_duration(&anim, 1500);
    lv_anim_set_repeat_count(&anim, LV_ANIM_REPEAT_INFINITE);
    lv_anim_set_path_cb(&anim, lv_anim_path_linear);
    lv_anim_set_exec_cb(&anim, spin_anim_cb);
    lv_anim_start(&anim);
}

static void bars_static(void)
{
    static const int32_t idle[BAR_COUNT] = {7, 12, 9, 14, 8};

    for (int i = 0; i < BAR_COUNT; i++) {
        lv_obj_set_height(s_bars[i], idle[i]);
        lv_obj_align(s_bars[i], LV_ALIGN_CENTER, (i - BAR_COUNT / 2) * BAR_STEP, 0);
    }
}

// Sound-wave bars flanking the orb while listening: a symmetric envelope
// (short at the edges, tall in the middle) breathing at staggered rates.
static void start_wave_bars(void)
{
    static const int32_t lo[7] = {2, 4, 7, 11, 7, 4, 2};
    static const int32_t hi[7] = {6, 12, 20, 30, 20, 12, 6};
    static const uint32_t duration[7] = {360, 420, 320, 460, 320, 420, 360};

    for (int side = 0; side < 2; side++) {
        for (int i = 0; i < 7; i++) {
            lv_anim_t anim;

            lv_anim_init(&anim);
            lv_anim_set_var(&anim, s_wave_bars[side * 7 + i]);
            lv_anim_set_values(&anim, lo[i], hi[i]);
            lv_anim_set_duration(&anim, duration[i]);
            lv_anim_set_reverse_duration(&anim, duration[i]);
            lv_anim_set_delay(&anim, (uint32_t)(side * 180 + i * 50));
            lv_anim_set_repeat_count(&anim, LV_ANIM_REPEAT_INFINITE);
            lv_anim_set_path_cb(&anim, lv_anim_path_ease_in_out);
            lv_anim_set_exec_cb(&anim, bar_anim_cb);
            lv_anim_start(&anim);
        }
    }
}

static void wave_visible(bool visible)
{
    lv_obj_set_hidden(s_wave_l, !visible);
    lv_obj_set_hidden(s_wave_r, !visible);
}

static void start_countdown(void)
{
    lv_obj_set_hidden(s_countdown, false);
    lv_obj_set_width(s_count_fill, 1);

    lv_anim_t anim;

    lv_anim_init(&anim);
    lv_anim_set_var(&anim, s_count_fill);
    lv_anim_set_values(&anim, 1, COUNT_WIDTH);
    // The countdown rail starts when capture actually starts
    // (ui_set_capturing, called by the audio begin handler after the cue),
    // so it covers exactly the 8 s that are captured — no prompt delay.
    lv_anim_set_delay(&anim, 0);
    lv_anim_set_duration(&anim, AUDIO_MAX_SECONDS * 1000);
    lv_anim_set_path_cb(&anim, lv_anim_path_linear);
    lv_anim_set_exec_cb(&anim, count_anim_cb);
    lv_anim_start(&anim);
}

static void set_core(uint32_t bg, uint32_t grad, lv_opa_t opa, uint32_t border,
                     lv_opa_t border_opa)
{
    lv_obj_set_style_bg_color(s_core, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_grad_color(s_core, lv_color_hex(grad), 0);
    lv_obj_set_style_bg_opa(s_core, opa, 0);
    lv_obj_set_style_border_color(s_core, lv_color_hex(border), 0);
    lv_obj_set_style_border_opa(s_core, border_opa, 0);
}

static void bars_visible(bool visible)
{
    for (int i = 0; i < BAR_COUNT; i++) {
        lv_obj_set_hidden(s_bars[i], !visible);
    }
}

// Caller holds the lock. One place that decides what the orb looks like.
static void orb_apply(orb_mode_t mode)
{
    const bool listening = mode == ORB_LISTENING;

    anim_stop_all();
    lv_obj_set_hidden(s_pulse_a, true);
    lv_obj_set_hidden(s_pulse_b, true);
    lv_obj_set_hidden(s_spinner, true);
    lv_obj_set_hidden(s_countdown, true);
    lv_obj_set_hidden(s_mic, true);
    wave_visible(false);
    bars_visible(false);

    // Listening drops the white card and the dark stage: the glowing orb
    // sits free on the cream field with sound waves at its sides, like the
    // reference design. Every other state restores the dark carded stage.
    lv_obj_t *scr = lv_screen_active();
    lv_obj_set_style_bg_color(scr, lv_color_hex(listening ? 0xFFFAF8 : COLOR_BG_TOP), 0);
    lv_obj_set_style_bg_grad_color(scr, lv_color_hex(listening ? 0xF9EFED : COLOR_BG_BOTTOM), 0);
    if (s_shape_mid != NULL) {
        lv_obj_set_hidden(s_shape_mid, listening);
    }
    if (s_stage != NULL) {
        lv_obj_set_style_bg_opa(s_stage, listening ? LV_OPA_TRANSP : LV_OPA_COVER, 0);
        lv_obj_set_style_border_opa(s_stage, listening ? LV_OPA_TRANSP : LV_OPA_COVER, 0);
        lv_obj_set_style_shadow_opa(s_stage, listening ? LV_OPA_TRANSP : LV_OPA_20, 0);
    }
    if (s_caption != NULL) {
        lv_obj_set_hidden(s_caption, listening);
    }
    if (s_hint != NULL) {
        lv_obj_set_hidden(s_hint, listening);
    }

    // Header/footer chrome swaps with the stage: listening matches the
    // reference (pill + divider + clock top-right, wordmark and footer bar
    // gone, bottom wave shown); every other state restores the footer bar.
    if (s_wordmark != NULL) {
        lv_obj_set_hidden(s_wordmark, listening);
    }
    if (s_header_clock != NULL) {
        lv_obj_set_hidden(s_header_clock, !listening);
        lv_obj_set_hidden(s_header_divider, !listening);
    }
    if (s_footer_bar != NULL) {
        lv_obj_set_hidden(s_footer_bar, listening);
    }
    if (s_wave_bottom != NULL) {
        lv_obj_set_hidden(s_wave_bottom, !listening);
    }
    if (s_glow != NULL) {
        lv_obj_set_hidden(s_glow, !listening);
    }
    lv_obj_align(s_pill, LV_ALIGN_TOP_RIGHT, listening ? -76 : -8, 8);

    switch (mode) {
    case ORB_LISTENING:
        set_core(COLOR_RED, COLOR_MAROON, LV_OPA_COVER, 0xFFFFFF, LV_OPA_COVER);
        start_breathe(84, 100, 520, LV_OPA_60);
        start_pulse(s_pulse_a, 0);
        start_pulse(s_pulse_b, 750);
        lv_obj_set_hidden(s_mic, false);
        wave_visible(true);
        start_wave_bars();
        start_countdown();
        break;
    case ORB_THINKING:
        set_core(COLOR_MAROON, COLOR_MAROON, LV_OPA_80, 0xFFFFFF, LV_OPA_60);
        start_breathe(76, 84, 1100, LV_OPA_30);
        lv_obj_set_hidden(s_spinner, false);
        start_spinner();
        break;
    case ORB_ALERT:
        set_core(COLOR_ERROR, COLOR_MAROON, LV_OPA_COVER, 0xFFFFFF, LV_OPA_COVER);
        start_breathe(80, 92, 900, LV_OPA_50);
        bars_visible(true);
        bars_static();
        break;
    case ORB_IDLE:
    default:
        set_core(COLOR_RED, COLOR_MAROON, LV_OPA_COVER, 0xFFFFFF, LV_OPA_COVER);
        start_breathe(80, 96, 1800, LV_OPA_40);
        lv_obj_set_hidden(s_mic, false);
        break;
    }
}

/* ------------------------------------------------------------------------- */
/* Idle screen                                                               */
/* ------------------------------------------------------------------------- */

// The real AskNEU logo, pre-rendered to a 48x48 LVGL image (askneu_logo.c,
// generated from src/assets/askneu-logo.png).
extern const lv_image_dsc_t askneu_logo;

static void build_header(lv_obj_t *screen)
{
    s_header = make_obj(screen);
    lv_obj_set_size(s_header, BSP_LCD_H_RES, 40);
    lv_obj_align(s_header, LV_ALIGN_TOP_MID, 0, 0);

    // AskNEU logo image, top-left like the TV header.
    lv_obj_t *logo = lv_image_create(s_header);
    lv_image_set_src(logo, &askneu_logo);
    lv_obj_set_size(logo, 44, 44);
    lv_obj_align(logo, LV_ALIGN_TOP_LEFT, 6, 0);

    // University wordmark straight on the top wave, like the TV header.
    // Hidden while listening, where the reference shows only the logo.
    s_wordmark = make_label(s_header, "NEW ERA\nUNIVERSITY", 0xFFFFFF,
                            &lv_font_montserrat_14);
    lv_obj_set_style_text_letter_space(s_wordmark, 1, 0);
    lv_obj_align(s_wordmark, LV_ALIGN_TOP_LEFT, 52, 5);

    // Status pill matching the TV: dot + short state word.
    s_pill = make_obj(s_header);
    lv_obj_set_size(s_pill, 124, 24);
    lv_obj_set_style_radius(s_pill, 12, 0);
    lv_obj_set_style_bg_color(s_pill, lv_color_hex(COLOR_GREEN_TINT), 0);
    lv_obj_set_style_bg_opa(s_pill, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_pill, 1, 0);
    lv_obj_set_style_border_color(s_pill, lv_color_hex(COLOR_GREEN), 0);
    lv_obj_set_style_border_opa(s_pill, LV_OPA_60, 0);
    lv_obj_align(s_pill, LV_ALIGN_TOP_RIGHT, -8, 8);

    s_pill_dot = make_circle(s_pill, 8, COLOR_GREEN, LV_OPA_COVER);
    lv_obj_align(s_pill_dot, LV_ALIGN_LEFT_MID, 10, 0);

    s_pill_label = make_label(s_pill, "READY", COLOR_GREEN_DARK, &lv_font_montserrat_14);
    lv_obj_align(s_pill_label, LV_ALIGN_LEFT_MID, 24, 0);

    // Header clock + divider, shown only while listening (right of the pill,
    // like the reference). The footer clock keeps the idle screen's time.
    s_header_divider = make_decor(s_header);
    lv_obj_set_size(s_header_divider, 1, 16);
    lv_obj_set_style_bg_color(s_header_divider, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(s_header_divider, LV_OPA_70, 0);
    lv_obj_align(s_header_divider, LV_ALIGN_TOP_RIGHT, -70, 12);
    lv_obj_set_hidden(s_header_divider, true);

    s_header_clock = make_label(s_header, "--:--", 0xFFFFFF, &lv_font_montserrat_14);
    lv_obj_align(s_header_clock, LV_ALIGN_TOP_RIGHT, -10, 12);
    lv_obj_set_hidden(s_header_clock, true);
}

static void build_orb(lv_obj_t *stage)
{
    s_orb = make_obj(stage);
    lv_obj_set_overflow_visible(s_orb, true);
    lv_obj_set_size(s_orb, ORB_SIZE, ORB_SIZE);
    lv_obj_align(s_orb, LV_ALIGN_TOP_MID, 0, 8);
    lv_obj_add_event_cb(s_orb, on_talk_button, LV_EVENT_PRESSED, NULL);

    // Static halo, then the ripple rings, then the glass, so the ripples start
    // behind the core instead of washing over it.
    lv_obj_t *halo = make_circle(s_orb, ORB_SIZE, COLOR_MAROON, LV_OPA_10);
    lv_obj_center(halo);

    s_pulse_a = make_ring(s_orb, PULSE_MIN, COLOR_RED, LV_OPA_TRANSP, 2);
    lv_obj_center(s_pulse_a);
    lv_obj_set_hidden(s_pulse_a, true);

    s_pulse_b = make_ring(s_orb, PULSE_MIN, COLOR_RED, LV_OPA_TRANSP, 2);
    lv_obj_center(s_pulse_b);
    lv_obj_set_hidden(s_pulse_b, true);

    s_breathe = make_ring(s_orb, 88, COLOR_MAROON, LV_OPA_40, 2);
    lv_obj_center(s_breathe);

    // Warm glow ring around the glass, lit only while listening.
    s_glow = make_ring(s_orb, 86, 0xFFC98A, LV_OPA_COVER, 3);
    lv_obj_center(s_glow);
    lv_obj_set_hidden(s_glow, true);

    lv_obj_t *glass = make_circle(s_orb, 80, COLOR_MAROON, LV_OPA_20);
    lv_obj_set_style_bg_grad_color(glass, lv_color_hex(COLOR_RED), 0);
    lv_obj_set_style_bg_grad_dir(glass, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_border_width(glass, 1, 0);
    lv_obj_set_style_border_color(glass, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_border_opa(glass, LV_OPA_30, 0);
    lv_obj_center(glass);

    s_core = make_circle(s_orb, CORE_SIZE, COLOR_RED, LV_OPA_COVER);
    lv_obj_set_style_bg_grad_color(s_core, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_bg_grad_dir(s_core, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_border_width(s_core, 3, 0);
    lv_obj_set_style_border_color(s_core, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_border_opa(s_core, LV_OPA_COVER, 0);
    lv_obj_center(s_core);

    for (int i = 0; i < BAR_COUNT; i++) {
        int32_t x = (i - BAR_COUNT / 2) * BAR_STEP;

        s_bars[i] = make_decor(s_core);
        lv_obj_set_size(s_bars[i], BAR_WIDTH, 10);
        lv_obj_set_style_radius(s_bars[i], BAR_WIDTH / 2, 0);
        lv_obj_set_style_bg_color(s_bars[i], lv_color_hex(0xFFFFFF), 0);
        lv_obj_set_style_bg_opa(s_bars[i], LV_OPA_90, 0);
        lv_obj_set_user_data(s_bars[i], (void *)(intptr_t)x);
        lv_obj_align(s_bars[i], LV_ALIGN_CENTER, x, 0);
    }

    // Listening mic glyph: capsule, cradle arc, stem and base, shown in the
    // core instead of the voice bars while recording.
    s_mic = make_decor(s_core);
    lv_obj_set_size(s_mic, CORE_SIZE, CORE_SIZE);
    lv_obj_center(s_mic);
    lv_obj_set_hidden(s_mic, true);

    lv_obj_t *capsule = make_decor(s_mic);
    lv_obj_set_size(capsule, 14, 22);
    lv_obj_set_style_radius(capsule, 7, 0);
    lv_obj_set_style_bg_color(capsule, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(capsule, LV_OPA_COVER, 0);
    lv_obj_align(capsule, LV_ALIGN_CENTER, 0, -6);

    lv_obj_t *cradle = lv_arc_create(s_mic);
    lv_obj_set_size(cradle, 26, 26);
    lv_obj_remove_style(cradle, NULL, LV_PART_KNOB);
    lv_obj_set_style_bg_opa(cradle, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(cradle, 0, 0);
    lv_obj_set_style_pad_all(cradle, 0, 0);
    lv_obj_set_style_arc_opa(cradle, LV_OPA_TRANSP, LV_PART_MAIN);
    lv_obj_set_style_arc_width(cradle, 2, LV_PART_INDICATOR);
    lv_obj_set_style_arc_color(cradle, lv_color_hex(0xFFFFFF), LV_PART_INDICATOR);
    lv_obj_set_style_arc_opa(cradle, LV_OPA_COVER, LV_PART_INDICATOR);
    lv_obj_set_clickable(cradle, false);
    lv_arc_set_bg_angles(cradle, 0, 360);
    lv_arc_set_angles(cradle, 0, 180);
    lv_obj_align(cradle, LV_ALIGN_CENTER, 0, -1);

    lv_obj_t *stem = make_decor(s_mic);
    lv_obj_set_size(stem, 3, 7);
    lv_obj_set_style_radius(stem, 1, 0);
    lv_obj_set_style_bg_color(stem, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(stem, LV_OPA_COVER, 0);
    lv_obj_align(stem, LV_ALIGN_CENTER, 0, 11);

    lv_obj_t *base = make_decor(s_mic);
    lv_obj_set_size(base, 12, 3);
    lv_obj_set_style_radius(base, 1, 0);
    lv_obj_set_style_bg_color(base, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(base, LV_OPA_COVER, 0);
    lv_obj_align(base, LV_ALIGN_CENTER, 0, 15);

    // Sound-wave bars flanking the orb, visible only while listening.
    for (int side = 0; side < 2; side++) {
        lv_obj_t *wave = make_decor(s_orb);
        lv_obj_set_size(wave, 52, 36);
        lv_obj_align(wave, LV_ALIGN_CENTER, side == 0 ? -80 : 80, 0);

        if (side == 0) {
            s_wave_l = wave;
        } else {
            s_wave_r = wave;
        }

        for (int i = 0; i < 7; i++) {
            int32_t x = (i - 3) * 7;
            lv_obj_t *bar = make_decor(wave);

            lv_obj_set_size(bar, 3, 10);
            lv_obj_set_style_radius(bar, 1, 0);
            lv_obj_set_style_bg_color(bar, lv_color_hex(COLOR_RED), 0);
            lv_obj_set_style_bg_opa(bar, LV_OPA_80, 0);
            lv_obj_set_user_data(bar, (void *)(intptr_t)x);
            lv_obj_align(bar, LV_ALIGN_CENTER, x, 0);
            s_wave_bars[side * 7 + i] = bar;
        }

        lv_obj_set_hidden(wave, true);
    }

    // Thinking spinner: a 260 degree comet that rotates around the glass.
    s_spinner = lv_arc_create(s_orb);
    lv_obj_set_size(s_spinner, 104, 104);
    lv_obj_center(s_spinner);
    lv_obj_remove_style(s_spinner, NULL, LV_PART_KNOB);
    lv_obj_set_style_bg_opa(s_spinner, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(s_spinner, 0, 0);
    lv_obj_set_style_pad_all(s_spinner, 0, 0);
    lv_obj_set_style_arc_opa(s_spinner, LV_OPA_TRANSP, LV_PART_MAIN);
    lv_obj_set_style_arc_width(s_spinner, 4, LV_PART_INDICATOR);
    lv_obj_set_style_arc_color(s_spinner, lv_color_hex(COLOR_MAROON), LV_PART_INDICATOR);
    lv_obj_set_style_arc_opa(s_spinner, LV_OPA_70, LV_PART_INDICATOR);
    lv_obj_set_clickable(s_spinner, false);
    lv_arc_set_bg_angles(s_spinner, 0, 360);
    lv_arc_set_angles(s_spinner, 0, 260);
    lv_obj_set_hidden(s_spinner, true);
}

// Footer clock: wall time from the NTP-synced system clock, refreshed every
// second by an LVGL timer (runs in the LVGL task, so no lock is needed).
static void clock_timer_cb(lv_timer_t *timer)
{
    (void)timer;

    if (s_clock == NULL && s_header_clock == NULL) {
        return;
    }

    time_t now = time(NULL);
    struct tm tmv;
    char buf[16];

    localtime_r(&now, &tmv);
    strftime(buf, sizeof(buf), "%I:%M %p", &tmv);
    if (s_clock != NULL) {
        lv_label_set_text(s_clock, buf);
    }
    if (s_header_clock != NULL) {
        lv_label_set_text(s_header_clock, buf);
    }
}

static void build_idle_screen(void)
{
    lv_obj_t *screen = lv_screen_active();

    lv_obj_clean(screen);
    lv_obj_set_style_bg_color(screen, lv_color_hex(COLOR_BG_TOP), 0);
    lv_obj_set_style_bg_grad_color(screen, lv_color_hex(COLOR_BG_BOTTOM), 0);
    lv_obj_set_style_bg_grad_dir(screen, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);
    lv_obj_set_scrollable(screen, false);

    // Corner shapes from the TV design, clipped by the screen edges. Built
    // first so everything else draws on top of them.
    lv_obj_t *shape_tl = make_decor(screen);
    lv_obj_set_size(shape_tl, 480, 170);
    lv_obj_set_pos(shape_tl, -110, -115);
    lv_obj_set_style_radius(shape_tl, 85, 0);
    lv_obj_set_style_bg_color(shape_tl, lv_color_hex(COLOR_RED), 0);
    lv_obj_set_style_bg_grad_color(shape_tl, lv_color_hex(0xC65B3C), 0);
    lv_obj_set_style_bg_grad_dir(shape_tl, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_bg_opa(shape_tl, LV_OPA_COVER, 0);

    lv_obj_t *shape_br = make_decor(screen);
    lv_obj_set_size(shape_br, 170, 170);
    lv_obj_set_pos(shape_br, 222, 138);
    lv_obj_set_style_radius(shape_br, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(shape_br, lv_color_hex(0x8B1524), 0);
    lv_obj_set_style_bg_grad_color(shape_br, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_bg_grad_dir(shape_br, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_bg_opa(shape_br, LV_OPA_COVER, 0);

    // Bottom wave band, shown only while listening (the footer bar gives
    // way to it, like the reference's deep red lower wave).
    s_wave_bottom = make_decor(screen);
    lv_obj_set_size(s_wave_bottom, 380, 110);
    lv_obj_set_pos(s_wave_bottom, -30, 185);
    lv_obj_set_style_radius(s_wave_bottom, 55, 0);
    lv_obj_set_style_bg_color(s_wave_bottom, lv_color_hex(COLOR_RED), 0);
    lv_obj_set_style_bg_grad_color(s_wave_bottom, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_bg_grad_dir(s_wave_bottom, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_bg_opa(s_wave_bottom, LV_OPA_COVER, 0);
    lv_obj_set_hidden(s_wave_bottom, true);

    // A darker wave band across the left middle, behind the stage card.
    s_shape_mid = make_decor(screen);
    lv_obj_set_size(s_shape_mid, 320, 200);
    lv_obj_set_pos(s_shape_mid, -170, 55);
    lv_obj_set_style_radius(s_shape_mid, 100, 0);
    lv_obj_set_style_bg_color(s_shape_mid, lv_color_hex(0x550B14), 0);
    lv_obj_set_style_bg_opa(s_shape_mid, LV_OPA_COVER, 0);

    // Bottom footer bar: university name left, live clock right.
    s_footer_bar = make_obj(screen);
    lv_obj_set_size(s_footer_bar, BSP_LCD_H_RES, 26);
    lv_obj_align(s_footer_bar, LV_ALIGN_BOTTOM_MID, 0, 0);
    lv_obj_set_style_bg_color(s_footer_bar, lv_color_hex(0xFFF9F4), 0);
    lv_obj_set_style_bg_opa(s_footer_bar, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_footer_bar, 1, 0);
    lv_obj_set_style_border_side(s_footer_bar, LV_BORDER_SIDE_TOP, 0);
    lv_obj_set_style_border_color(s_footer_bar, lv_color_hex(COLOR_BORDER), 0);
    lv_obj_set_style_border_opa(s_footer_bar, LV_OPA_COVER, 0);

    s_footer = make_label(s_footer_bar, "NEW ERA UNIVERSITY", COLOR_MUTED,
                          &lv_font_montserrat_14);
    lv_obj_set_style_text_letter_space(s_footer, 1, 0);
    lv_obj_align(s_footer, LV_ALIGN_LEFT_MID, 10, 0);

    s_clock = make_label(s_footer_bar, "--:--", COLOR_TEXT, &lv_font_montserrat_14);
    lv_obj_align(s_clock, LV_ALIGN_RIGHT_MID, -10, 0);
    clock_timer_cb(NULL);
    lv_timer_create(clock_timer_cb, 1000, NULL);

    // Icon-only sound bell button in the footer bar — no text beside it, so
    // "NEW ERA UNIVERSITY" stays fully readable. Toggles the listening cues
    // (persisted in NVS); the slash shows while muted, and a short English
    // toast confirms the change (see on_sound_button).
    lv_obj_t *bell = make_obj(s_footer_bar);
    lv_obj_set_size(bell, 24, 24);
    lv_obj_set_style_radius(bell, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(bell, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(bell, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(bell, 1, 0);
    lv_obj_set_style_border_color(bell, lv_color_hex(COLOR_BORDER), 0);
    lv_obj_set_style_border_opa(bell, LV_OPA_COVER, 0);
    lv_obj_align_to(bell, s_footer, LV_ALIGN_OUT_RIGHT_MID, 8, 0);
    lv_obj_add_event_cb(bell, on_sound_button, LV_EVENT_CLICKED, NULL);

    lv_obj_t *knob = make_circle(bell, 4, COLOR_TEXT, LV_OPA_COVER);
    lv_obj_align(knob, LV_ALIGN_CENTER, 0, -8);

    lv_obj_t *dome = lv_arc_create(bell);
    lv_obj_set_size(dome, 16, 16);
    lv_obj_remove_style(dome, NULL, LV_PART_KNOB);
    lv_obj_set_style_bg_opa(dome, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(dome, 0, 0);
    lv_obj_set_style_pad_all(dome, 0, 0);
    lv_obj_set_style_arc_opa(dome, LV_OPA_TRANSP, LV_PART_MAIN);
    lv_obj_set_style_arc_width(dome, 2, LV_PART_INDICATOR);
    lv_obj_set_style_arc_color(dome, lv_color_hex(COLOR_TEXT), LV_PART_INDICATOR);
    lv_obj_set_style_arc_opa(dome, LV_OPA_COVER, LV_PART_INDICATOR);
    lv_obj_set_clickable(dome, false);
    lv_arc_set_bg_angles(dome, 0, 360);
    lv_arc_set_angles(dome, 180, 360);
    lv_obj_align(dome, LV_ALIGN_CENTER, 0, -3);

    lv_obj_t *skirt = make_decor(bell);
    lv_obj_set_size(skirt, 18, 2);
    lv_obj_set_style_radius(skirt, 1, 0);
    lv_obj_set_style_bg_color(skirt, lv_color_hex(COLOR_TEXT), 0);
    lv_obj_set_style_bg_opa(skirt, LV_OPA_COVER, 0);
    lv_obj_align(skirt, LV_ALIGN_CENTER, 0, 4);

    lv_obj_t *clapper = make_circle(bell, 5, COLOR_TEXT, LV_OPA_COVER);
    lv_obj_align(clapper, LV_ALIGN_CENTER, 0, 7);

    static const lv_point_precise_t slash_points[] = {{0, 0}, {18, 18}};
    s_bell_slash = lv_line_create(bell);
    lv_line_set_points(s_bell_slash, slash_points, 2);
    lv_obj_set_size(s_bell_slash, 18, 18);
    lv_obj_set_style_line_width(s_bell_slash, 2, 0);
    lv_obj_set_style_line_color(s_bell_slash, lv_color_hex(COLOR_RED), 0);
    lv_obj_set_style_line_opa(s_bell_slash, LV_OPA_COVER, 0);
    lv_obj_center(s_bell_slash);
    lv_obj_set_hidden(s_bell_slash, s_sound_on);

    // White stage card holding the orb and the state captions.
    s_stage = make_obj(screen);
    lv_obj_set_size(s_stage, BSP_LCD_H_RES - 16, STAGE_HEIGHT);
    lv_obj_align(s_stage, LV_ALIGN_TOP_MID, 0, STAGE_TOP);
    lv_obj_set_style_radius(s_stage, 16, 0);
    lv_obj_set_style_bg_color(s_stage, lv_color_hex(COLOR_PANEL), 0);
    lv_obj_set_style_bg_opa(s_stage, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_stage, 1, 0);
    lv_obj_set_style_border_color(s_stage, lv_color_hex(COLOR_BORDER), 0);
    lv_obj_set_style_border_opa(s_stage, LV_OPA_COVER, 0);
    lv_obj_set_style_shadow_width(s_stage, 10, 0);
    lv_obj_set_style_shadow_color(s_stage, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_shadow_opa(s_stage, LV_OPA_20, 0);
    lv_obj_set_style_shadow_offset_y(s_stage, 3, 0);

    build_orb(s_stage);
    build_header(screen);

    s_caption = make_label(screen, "Tap to Ask", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_align(s_caption, LV_ALIGN_TOP_MID, 0, 150);

    s_hint = make_label(screen, "Tap to start speaking", COLOR_MUTED,
                        &lv_font_montserrat_14);
    lv_obj_set_width(s_hint, 288);
    lv_label_set_long_mode(s_hint, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_set_style_text_align(s_hint, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(s_hint, LV_ALIGN_TOP_MID, 0, 178);

    // Thin remaining-time rail under the hint, visible only while recording.
    s_countdown = make_obj(screen);
    lv_obj_set_size(s_countdown, COUNT_WIDTH, 4);
    lv_obj_set_style_radius(s_countdown, 2, 0);
    lv_obj_set_style_bg_color(s_countdown, lv_color_hex(COLOR_TEXT), 0);
    lv_obj_set_style_bg_opa(s_countdown, LV_OPA_10, 0);
    lv_obj_align(s_countdown, LV_ALIGN_TOP_MID, 0, 196);
    lv_obj_set_hidden(s_countdown, true);

    s_count_fill = make_obj(s_countdown);
    lv_obj_set_size(s_count_fill, 1, 4);
    lv_obj_set_style_radius(s_count_fill, 2, 0);
    lv_obj_set_style_bg_color(s_count_fill, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_bg_opa(s_count_fill, LV_OPA_COVER, 0);
    lv_obj_align(s_count_fill, LV_ALIGN_LEFT_MID, 0, 0);

    build_card(screen);
    build_setup_screen(screen);

    // Sound toggle toast: dark pill bottom-center, created last so it draws
    // above the stage card; shown for 1.8 s on each bell tap.
    s_toast = make_obj(screen);
    lv_obj_set_size(s_toast, 170, 26);
    lv_obj_set_style_radius(s_toast, 13, 0);
    lv_obj_set_style_bg_color(s_toast, lv_color_hex(0x111827), 0);
    lv_obj_set_style_bg_opa(s_toast, LV_OPA_90, 0);
    lv_obj_align(s_toast, LV_ALIGN_CENTER, 0, 72);
    lv_obj_set_hidden(s_toast, true);

    s_toast_label = make_label(s_toast, "", 0xFFFFFF, &lv_font_montserrat_14);
    lv_obj_center(s_toast_label);

    orb_apply(ORB_IDLE);
}

/* ------------------------------------------------------------------------- */
/* Answer card                                                               */
/* ------------------------------------------------------------------------- */

static void answer_actions_enabled(bool enabled)
{
    lv_obj_set_state(s_replay, LV_STATE_DISABLED, !enabled);
    lv_obj_set_state(s_ask_again, LV_STATE_DISABLED, !enabled);
}

static void on_answer_action(lv_event_t *event)
{
    lv_obj_t *button = lv_event_get_target_obj(event);

    if (lv_obj_has_state(button, LV_STATE_DISABLED)) {
        return;
    }

    answer_actions_enabled(false);
    conversation_choose_action(button == s_replay ? CONVERSATION_LISTEN_AGAIN
                                                  : CONVERSATION_ASK_AGAIN);
}

static void on_answer_scroll(lv_event_t *event)
{
    (void)event;
    if (lv_indev_active() != NULL) {
        s_manual_scroll = true;
        lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    }
}

static void hide_answer_controls(void)
{
    lv_obj_set_hidden(s_eyebrow, true);
    lv_obj_set_hidden(s_answer_hint, true);
    lv_obj_set_hidden(s_replay, true);
    lv_obj_set_hidden(s_ask_again, true);
}

static lv_obj_t *create_answer_action(lv_obj_t *screen, const char *text, uint32_t bg,
                                      uint32_t fg)
{
    lv_obj_t *button = make_obj(screen);

    /* lv_obj_create is clickable by default. */
    lv_obj_set_height(button, ACTION_HEIGHT);
    lv_obj_set_style_radius(button, 12, 0);
    lv_obj_set_style_bg_color(button, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_opa(button, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(button, lv_color_hex(COLOR_DISABLED), LV_STATE_DISABLED);
    lv_obj_set_style_bg_opa(button, LV_OPA_80, LV_STATE_PRESSED);
    lv_obj_center(make_label(button, text, fg, &lv_font_montserrat_20));
    lv_obj_add_event_cb(button, on_answer_action, LV_EVENT_CLICKED, NULL);

    return button;
}

static void build_card(lv_obj_t *screen)
{
    s_card = make_obj(screen);
    lv_obj_set_size(s_card, BSP_LCD_H_RES - 2 * CARD_MARGIN, CARD_HEIGHT);
    lv_obj_align(s_card, LV_ALIGN_TOP_MID, 0, CARD_TOP);
    lv_obj_set_style_bg_color(s_card, lv_color_hex(COLOR_PANEL), 0);
    lv_obj_set_style_bg_opa(s_card, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(s_card, 14, 0);
    lv_obj_set_style_border_width(s_card, 1, 0);
    lv_obj_set_style_border_color(s_card, lv_color_hex(COLOR_TEXT), 0);
    lv_obj_set_style_border_opa(s_card, LV_OPA_10, 0);
    lv_obj_set_hidden(s_card, true);

    lv_obj_t *dot = make_circle(s_card, 5, COLOR_MAROON, LV_OPA_COVER);
    lv_obj_align(dot, LV_ALIGN_TOP_LEFT, 14, 21);

    s_eyebrow = make_label(s_card, "ANSWER", COLOR_MAROON, &lv_font_montserrat_14);
    lv_obj_set_style_text_letter_space(s_eyebrow, 2, 0);
    lv_obj_align(s_eyebrow, LV_ALIGN_TOP_LEFT, 26, 12);

    // The header stays put; only this box scrolls, so long staff answers never
    // slide under the eyebrow.
    s_answer_box = make_obj(s_card);
    lv_obj_set_scrollable(s_answer_box, true);
    lv_obj_set_size(s_answer_box, BSP_LCD_H_RES - 2 * CARD_MARGIN - 2 * CARD_PAD,
                    CARD_HEIGHT - CARD_BODY_TOP - 10);
    lv_obj_align(s_answer_box, LV_ALIGN_TOP_LEFT, CARD_PAD, CARD_BODY_TOP);
    lv_obj_set_style_bg_opa(s_answer_box, LV_OPA_TRANSP, 0);
    lv_obj_set_scroll_dir(s_answer_box, LV_DIR_VER);
    lv_obj_set_scrollbar_mode(s_answer_box, LV_SCROLLBAR_MODE_AUTO);
    lv_obj_set_style_width(s_answer_box, 3, LV_PART_SCROLLBAR);
    lv_obj_set_style_radius(s_answer_box, 2, LV_PART_SCROLLBAR);
    lv_obj_set_style_bg_color(s_answer_box, lv_color_hex(COLOR_RAIL), LV_PART_SCROLLBAR);
    lv_obj_add_event_cb(s_answer_box, on_answer_scroll, LV_EVENT_SCROLL_BEGIN, NULL);

    s_answer = make_label(s_answer_box, "", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_set_width(s_answer, lv_pct(96));
    lv_label_set_long_mode(s_answer, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_set_style_text_align(s_answer, LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_set_style_text_line_space(s_answer, 4, 0);
    lv_obj_align(s_answer, LV_ALIGN_TOP_LEFT, 0, 0);

    // Sits above the card: "Loading audio...", "Playing audio...", "Scroll to read".
    s_answer_hint = make_label(screen, "", COLOR_MUTED, &lv_font_montserrat_14);
    lv_obj_align(s_answer_hint, LV_ALIGN_TOP_RIGHT, -18, 13);

    s_replay = create_answer_action(screen, "Listen again", COLOR_RAIL, COLOR_TEXT);
    lv_obj_set_width(s_replay, (BSP_LCD_H_RES - 2 * CARD_MARGIN - ACTION_GAP) / 2);
    lv_obj_align(s_replay, LV_ALIGN_BOTTOM_LEFT, CARD_MARGIN, -ACTION_BOTTOM);

    s_ask_again = create_answer_action(screen, "Ask again", COLOR_MAROON, COLOR_ON_MAROON);

    hide_answer_controls();
}

/* ------------------------------------------------------------------------- */
/* Setup card                                                                */
/* ------------------------------------------------------------------------- */

static void build_setup_screen(lv_obj_t *screen)
{
    s_setup = make_obj(screen);
    lv_obj_set_size(s_setup, BSP_LCD_H_RES, BSP_LCD_V_RES);
    lv_obj_set_style_bg_opa(s_setup, LV_OPA_TRANSP, 0);
    lv_obj_set_hidden(s_setup, true);

    lv_obj_t *dot = make_circle(s_setup, 7, 0xFFFFFF, LV_OPA_COVER);
    lv_obj_align(dot, LV_ALIGN_TOP_LEFT, 16, 13);

    lv_obj_t *title = make_label(s_setup, "Wi-Fi setup", 0xFFFFFF, &lv_font_montserrat_20);
    lv_obj_align(title, LV_ALIGN_TOP_LEFT, 30, 8);

    lv_obj_t *badge = make_label(s_setup, "AskNEU", COLOR_ON_DARK_MUTED, &lv_font_montserrat_14);
    lv_obj_align(badge, LV_ALIGN_TOP_RIGHT, -16, 12);

    // White card around the pre-rendered code: the 8 px border is the quiet
    // zone every scanner expects.
    lv_obj_t *qr_card = make_obj(s_setup);
    lv_obj_set_size(qr_card, prov_qr_image.header.w + 16, prov_qr_image.header.h + 16);
    lv_obj_set_style_bg_color(qr_card, lv_color_white(), 0);
    lv_obj_set_style_bg_opa(qr_card, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(qr_card, 12, 0);
    lv_obj_align(qr_card, LV_ALIGN_TOP_LEFT, 8, 44);

    lv_obj_t *qr = lv_image_create(qr_card);
    lv_image_set_src(qr, &prov_qr_image);
    lv_obj_center(qr);

    lv_obj_t *lead = make_label(s_setup, "Scan with the ESP SoftAP\nProvisioning app",
                                COLOR_ON_DARK_MUTED, &lv_font_montserrat_14);
    lv_obj_set_width(lead, 124);
    lv_label_set_long_mode(lead, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_align(lead, LV_ALIGN_TOP_LEFT, 184, 46);

    lv_obj_t *join = make_label(s_setup, "or join", COLOR_ON_DARK_MUTED, &lv_font_montserrat_14);
    lv_obj_align(join, LV_ALIGN_TOP_LEFT, 184, 92);

    s_setup_ssid = make_label(s_setup, "", 0xFFFFFF, &lv_font_montserrat_20);
    lv_obj_align(s_setup_ssid, LV_ALIGN_TOP_LEFT, 184, 110);

    lv_obj_t *code = make_label(s_setup, "code", COLOR_ON_DARK_MUTED, &lv_font_montserrat_14);
    lv_obj_align(code, LV_ALIGN_TOP_LEFT, 184, 142);

    s_setup_code = make_label(s_setup, "", 0xFFFFFF, &lv_font_montserrat_20);
    lv_obj_align(s_setup_code, LV_ALIGN_TOP_LEFT, 184, 158);

    lv_obj_t *band = make_label(s_setup, "2.4 GHz only", COLOR_ON_DARK_MUTED, &lv_font_montserrat_14);
    lv_obj_align(band, LV_ALIGN_TOP_LEFT, 184, 188);
}

/* ------------------------------------------------------------------------- */
/* State changes                                                             */
/* ------------------------------------------------------------------------- */

// Caller holds the lock. Hides the stage, stops the orb, keeps the hint.
static void hide_main_widgets(void)
{
    lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    lv_obj_set_hidden(s_card, true);
    hide_answer_controls();
    lv_obj_set_hidden(s_stage, true);
    lv_obj_set_hidden(s_footer_bar, true);
    lv_obj_set_hidden(s_header, true);
    lv_obj_set_hidden(s_caption, true);
    lv_obj_set_hidden(s_countdown, true);

    if (s_setup != NULL) {
        lv_obj_set_hidden(s_setup, true);
    }

    anim_stop_all();
}

static void show_idle_widgets(void)
{
    hide_main_widgets();
    lv_obj_set_hidden(s_stage, false);
    lv_obj_set_hidden(s_footer_bar, false);
    lv_obj_set_hidden(s_header, false);
    lv_obj_set_hidden(s_caption, false);
    lv_obj_set_hidden(s_hint, false);
}

void ui_set_status(ui_status_t status)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    // Capture also ends by itself at the 8 s cap. Whatever the reason, the
    // orb must stop advertising STOP once the turn has moved on.
    s_capturing = false;

    switch (status) {
    case UI_STATUS_IDLE:
        show_idle_widgets();
        lv_obj_remove_state(s_orb, LV_STATE_DISABLED);
        orb_apply(ORB_IDLE);
        label_set(s_caption, "Tap to Ask", COLOR_TEXT);
        hint_set("Tap to start speaking", COLOR_MUTED);
        pill_set("READY", COLOR_GREEN, COLOR_GREEN_TINT, COLOR_GREEN_DARK);
        break;
    case UI_STATUS_THINKING:
        show_idle_widgets();
        lv_obj_add_state(s_orb, LV_STATE_DISABLED);
        orb_apply(ORB_THINKING);
        label_set(s_caption, "Processing Answer...", COLOR_TEXT);
        hint_set("Searching the university database...", COLOR_MUTED);
        pill_set("PROCESSING", COLOR_AMBER, COLOR_AMBER_TINT, COLOR_AMBER_DARK);
        break;
    case UI_STATUS_TOO_SHORT:
        show_idle_widgets();
        lv_obj_remove_state(s_orb, LV_STATE_DISABLED);
        orb_apply(ORB_ALERT);
        label_set(s_caption, "Tap to Ask", COLOR_TEXT);
        hint_set("That was too quick - ask again", COLOR_AMBER_DARK);
        pill_set("TOO SHORT", COLOR_AMBER, COLOR_AMBER_TINT, COLOR_AMBER_DARK);
        break;
    case UI_STATUS_ERROR:
        show_idle_widgets();
        lv_obj_remove_state(s_orb, LV_STATE_DISABLED);
        orb_apply(ORB_ALERT);
        label_set(s_caption, "No answer right now", COLOR_TEXT);
        hint_set("Tap to try again", COLOR_ERROR);
        pill_set("OFFLINE", COLOR_RED, COLOR_RED_TINT, COLOR_RED);
        break;
    }

    bsp_display_unlock();
}

/* ------------------------------------------------------------------------- */
/* Talk button                                                               */
/* ------------------------------------------------------------------------- */

static void toast_hide_cb(lv_timer_t *timer)
{
    (void)timer;

    if (s_toast != NULL) {
        lv_obj_set_hidden(s_toast, true);
    }
    if (s_toast_timer != NULL) {
        lv_timer_del(s_toast_timer);
        s_toast_timer = NULL;
    }
}

static void toast_show(const char *text)
{
    if (s_toast == NULL) {
        return;
    }

    lv_label_set_text(s_toast_label, text);
    lv_obj_set_hidden(s_toast, false);

    if (s_toast_timer != NULL) {
        lv_timer_del(s_toast_timer);
    }
    s_toast_timer = lv_timer_create(toast_hide_cb, 1800, NULL);
    lv_timer_set_repeat_count(s_toast_timer, 1);
}

static void on_sound_button(lv_event_t *event)
{
    (void)event;
    s_sound_on = !s_sound_on;
    audio_set_cues_enabled(s_sound_on);
    if (s_bell_slash != NULL) {
        lv_obj_set_hidden(s_bell_slash, s_sound_on);
    }
    toast_show(s_sound_on ? "Sound enabled." : "Sound muted.");

    nvs_handle_t nvs;

    if (nvs_open("askneu", NVS_READWRITE, &nvs) == ESP_OK) {
        nvs_set_u8(nvs, "sound_on", s_sound_on ? 1 : 0);
        nvs_commit(nvs);
        nvs_close(nvs);
    }
}

static void on_talk_button(lv_event_t *event)
{
    (void)event;

    if (s_capturing) {
        // Second tap: stop recording and hand the clip to the worker.
        ESP_LOGI(TAG, "tap to stop");
        s_capturing = false;
        orb_apply(ORB_THINKING);
        label_set(s_caption, "Processing Answer...", COLOR_TEXT);
        hint_set("Searching the university database...", COLOR_MUTED);
        pill_set("PROCESSING", COLOR_AMBER, COLOR_AMBER_TINT, COLOR_AMBER_DARK);
        audio_clip_end();
        return;
    }

    ESP_LOGI(TAG, "tap to talk");

    if (audio_clip_begin() != ESP_OK) {
        hint_set("one moment...", COLOR_MUTED);
        return;
    }

    s_capturing = true;
    // The start cue (about 2 s of chime + spoken prompt) plays before the
    // microphones open. Say "Get ready..." until the audio worker signals
    // capture really began (ui_set_capturing) — showing "Listening..."
    // immediately made students speak into a closed mic and lose the first
    // words of their question.
    orb_apply(ORB_IDLE);
    label_set(s_caption, "Get ready...", COLOR_TEXT);
    hint_set("Wait for the cue...", COLOR_MUTED);
    pill_set("GET READY", COLOR_AMBER, COLOR_AMBER_TINT, COLOR_AMBER_DARK);
}

// Called by the conversation layer (audio begin handler) when the cue is
// done and the microphones are actually open. Safe from any task.
void ui_set_capturing(void)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    if (s_capturing) {
        orb_apply(ORB_LISTENING);
        label_set(s_caption, "Listening...", COLOR_TEXT);
        hint_set("Tap to stop", COLOR_MUTED);
        pill_set("LISTENING", COLOR_GREEN, 0x5A0D16, 0xFFFFFF);
    }

    bsp_display_unlock();
}

/* ------------------------------------------------------------------------- */
/* Public screen updates                                                     */
/* ------------------------------------------------------------------------- */

void ui_show_card(const char *text)
{
    if (text == NULL) {
        return;
    }

    if (!bsp_display_lock(0)) {
        return;
    }

    hide_main_widgets();
    lv_label_set_text(s_answer, text);
    lv_obj_set_hidden(s_eyebrow, true);
    lv_obj_set_hidden(s_answer_hint, true);
    lv_obj_set_hidden(s_replay, true);
    lv_obj_set_hidden(s_ask_again, true);
    lv_obj_set_hidden(s_card, false);
    lv_obj_set_hidden(s_hint, true);
    lv_obj_update_layout(s_answer_box);
    lv_obj_scroll_to_y(s_answer_box, 0, LV_ANIM_OFF);
    s_manual_scroll = false;

    bsp_display_unlock();
}

void ui_show_answer(const char *text, bool has_audio)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    hide_main_widgets();
    lv_label_set_text(s_answer, text);
    lv_obj_set_hidden(s_card, false);
    lv_obj_set_hidden(s_hint, true);
    lv_obj_set_hidden(s_eyebrow, false);
    lv_obj_set_hidden(s_answer_hint, false);
    lv_label_set_text(s_answer_hint, "");
    lv_obj_set_hidden(s_ask_again, false);
    lv_obj_set_hidden(s_replay, !has_audio);

    int32_t full_width = BSP_LCD_H_RES - 2 * CARD_MARGIN;
    lv_obj_set_width(s_ask_again, has_audio ? (full_width - ACTION_GAP) / 2 : full_width);
    lv_obj_align(s_ask_again, LV_ALIGN_BOTTOM_RIGHT, -CARD_MARGIN, -ACTION_BOTTOM);

    lv_obj_update_layout(s_answer_box);
    lv_obj_scroll_to_y(s_answer_box, 0, LV_ANIM_OFF);
    s_manual_scroll = false;
    answer_actions_enabled(false);

    bsp_display_unlock();
}

void ui_answer_loading_audio(void)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    s_manual_scroll = false;
    lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    lv_obj_scroll_to_y(s_answer_box, 0, LV_ANIM_OFF);
    lv_label_set_text(s_answer_hint, "Loading audio...");
    answer_actions_enabled(false);

    bsp_display_unlock();
}

void ui_answer_scroll_start(uint32_t duration_ms)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    lv_label_set_text(s_answer_hint, "Playing audio...");
    lv_obj_update_layout(s_answer_box);

    int32_t overflow = lv_obj_get_scroll_bottom(s_answer_box);

    if (!s_manual_scroll && overflow > 0 && duration_ms > 0) {
        lv_anim_t anim;

        lv_anim_init(&anim);
        lv_anim_set_var(&anim, s_answer_box);
        lv_anim_set_exec_cb(&anim, scroll_y_anim_cb);
        lv_anim_set_values(&anim, 0, overflow);
        lv_anim_set_duration(&anim, duration_ms);
        lv_anim_set_path_cb(&anim, lv_anim_path_linear);
        lv_anim_start(&anim);
    }

    bsp_display_unlock();
}

void ui_answer_review(bool playback_failed)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    lv_obj_update_layout(s_answer_box);
    lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    int32_t bottom = lv_obj_get_scroll_bottom(s_answer_box);
    bool has_audio = !lv_obj_is_hidden(s_replay);
    bool can_scroll = lv_obj_get_scroll_top(s_answer_box) + bottom > 0;

    if (has_audio && !playback_failed && !s_manual_scroll && bottom > 0) {
        lv_obj_scroll_by(s_answer_box, 0, -bottom, LV_ANIM_OFF);
    }

    lv_label_set_text(s_answer_hint,
                      playback_failed ? "Audio unavailable" : can_scroll ? "Scroll to read" : "");
    answer_actions_enabled(true);

    bsp_display_unlock();
}

void ui_show_setup(const char *ssid, const char *pop)
{
    if (ssid == NULL || pop == NULL) {
        return;
    }

    if (!bsp_display_lock(0)) {
        return;
    }

    char text[64];

    snprintf(text, sizeof(text), "\"%s\"", ssid);
    lv_label_set_text(s_setup_ssid, text);
    lv_label_set_text(s_setup_code, pop);

    hide_main_widgets();
    lv_obj_set_hidden(s_setup, false);
    lv_obj_set_hidden(s_hint, false);
    hint_set("waiting for your phone...", COLOR_ON_DARK_MUTED);

    bsp_display_unlock();
}

void ui_setup_note(const char *note)
{
    if (note == NULL) {
        return;
    }

    if (!bsp_display_lock(0)) {
        return;
    }

    hint_set(note, COLOR_ON_DARK_MUTED);

    bsp_display_unlock();
}

esp_err_t ui_start(void)
{
    lv_display_t *display = bsp_display_start();

    if (display == NULL) {
        ESP_LOGE(TAG, "display init failed");
        return ESP_FAIL;
    }

    // Restore the cue sound preference before the footer pill is built.
    nvs_handle_t nvs;

    if (nvs_open("askneu", NVS_READONLY, &nvs) == ESP_OK) {
        uint8_t saved = 1;

        if (nvs_get_u8(nvs, "sound_on", &saved) == ESP_OK) {
            s_sound_on = saved != 0;
        }
        nvs_close(nvs);
    }
    audio_set_cues_enabled(s_sound_on);

    // LVGL runs in its own task; every lv_* call from app_main needs the lock.
    if (bsp_display_lock(0)) {
        build_idle_screen();
        bsp_display_unlock();
    }

    ESP_ERROR_CHECK(bsp_display_backlight_on());

    ESP_LOGI(TAG, "screen ready (%dx%d)", BSP_LCD_H_RES, BSP_LCD_V_RES);

    return ESP_OK;
}
