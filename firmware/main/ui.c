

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
static lv_obj_t *s_orb;
static lv_obj_t *s_mic;
static lv_obj_t *s_wave_l;
static lv_obj_t *s_wave_r;
static lv_obj_t *s_wave_bars[14];
static lv_obj_t *s_glow;
static lv_obj_t *s_bell_slash;
static lv_obj_t *s_toast;
static lv_obj_t *s_toast_label;
static lv_timer_t *s_toast_timer;
static bool s_sound_on = true;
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
static lv_obj_t *s_answer_box;
static lv_obj_t *s_answer;
static lv_obj_t *s_setup;
static lv_obj_t *s_setup_ssid;
static lv_obj_t *s_setup_code;
static bool s_capturing;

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

static void pill_set(const char *text, uint32_t dot, uint32_t bg, uint32_t fg)
{
    lv_label_set_text(s_pill_label, text);
    lv_obj_set_style_text_color(s_pill_label, lv_color_hex(fg), 0);
    lv_obj_set_style_bg_color(s_pill_dot, lv_color_hex(dot), 0);
    lv_obj_set_style_bg_color(s_pill, lv_color_hex(bg), 0);
    lv_obj_set_style_border_color(s_pill, lv_color_hex(dot), 0);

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

    if (s_glow != NULL) {
        lv_obj_set_hidden(s_glow, !listening);
    }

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

extern const lv_image_dsc_t askneu_logo;

static void build_header(lv_obj_t *screen)
{
    s_header = make_obj(screen);
    lv_obj_set_size(s_header, BSP_LCD_H_RES, 40);
    lv_obj_align(s_header, LV_ALIGN_TOP_MID, 0, 0);

    lv_obj_t *logo = lv_image_create(s_header);
    lv_image_set_src(logo, &askneu_logo);
    lv_obj_set_size(logo, 44, 44);
    lv_obj_align(logo, LV_ALIGN_TOP_LEFT, 6, 0);

    lv_obj_t *university = make_label(s_header, "NEW ERA\nUNIVERSITY", 0xFFFFFF,
                                      &lv_font_montserrat_14);
    lv_obj_set_style_text_letter_space(university, 1, 0);
    lv_obj_align(university, LV_ALIGN_TOP_LEFT, 52, 5);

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

    lv_obj_t *bell = make_obj(s_header);
    lv_obj_set_size(bell, 30, 30);
    lv_obj_set_style_radius(bell, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(bell, lv_color_hex(0xFFFFFF), 0);
    lv_obj_set_style_bg_opa(bell, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(bell, 1, 0);
    lv_obj_set_style_border_color(bell, lv_color_hex(COLOR_BORDER), 0);
    lv_obj_set_style_border_opa(bell, LV_OPA_COVER, 0);
    lv_obj_align_to(bell, s_pill, LV_ALIGN_OUT_LEFT_MID, -8, 0);
    lv_obj_add_event_cb(bell, on_sound_button, LV_EVENT_CLICKED, NULL);

    lv_obj_t *knob = make_circle(bell, 4, COLOR_TEXT, LV_OPA_COVER);
    lv_obj_align(knob, LV_ALIGN_CENTER, 0, -10);

    lv_obj_t *dome = lv_arc_create(bell);
    lv_obj_set_size(dome, 18, 18);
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
    lv_obj_align(dome, LV_ALIGN_CENTER, 0, -4);

    lv_obj_t *skirt = make_decor(bell);
    lv_obj_set_size(skirt, 20, 2);
    lv_obj_set_style_radius(skirt, 1, 0);
    lv_obj_set_style_bg_color(skirt, lv_color_hex(COLOR_TEXT), 0);
    lv_obj_set_style_bg_opa(skirt, LV_OPA_COVER, 0);
    lv_obj_align(skirt, LV_ALIGN_CENTER, 0, 5);

    lv_obj_t *clapper = make_circle(bell, 5, COLOR_TEXT, LV_OPA_COVER);
    lv_obj_align(clapper, LV_ALIGN_CENTER, 0, 8);

    static const lv_point_precise_t slash_points[] = {{0, 0}, {20, 20}};
    s_bell_slash = lv_line_create(bell);
    lv_line_set_points(s_bell_slash, slash_points, 2);
    lv_obj_set_size(s_bell_slash, 20, 20);
    lv_obj_set_style_line_width(s_bell_slash, 2, 0);
    lv_obj_set_style_line_color(s_bell_slash, lv_color_hex(COLOR_RED), 0);
    lv_obj_set_style_line_opa(s_bell_slash, LV_OPA_COVER, 0);
    lv_obj_center(s_bell_slash);
    lv_obj_set_hidden(s_bell_slash, s_sound_on);
}

static void build_orb(lv_obj_t *stage)
{
    s_orb = make_obj(stage);
    lv_obj_set_overflow_visible(s_orb, true);
    lv_obj_set_size(s_orb, ORB_SIZE, ORB_SIZE);
    lv_obj_align(s_orb, LV_ALIGN_TOP_MID, 0, 8);
    lv_obj_add_event_cb(s_orb, on_talk_button, LV_EVENT_PRESSED, NULL);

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

static void clock_timer_cb(lv_timer_t *timer)
{
    (void)timer;

    if (s_clock == NULL) {
        return;
    }

    time_t now = time(NULL);
    struct tm tmv;
    char buf[16];

    localtime_r(&now, &tmv);
    strftime(buf, sizeof(buf), "%I:%M %p", &tmv);
    lv_label_set_text(s_clock, buf);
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

    lv_obj_t *shape_bottom = make_decor(screen);
    lv_obj_set_size(shape_bottom, 380, 110);
    lv_obj_set_pos(shape_bottom, -30, 185);
    lv_obj_set_style_radius(shape_bottom, 55, 0);
    lv_obj_set_style_bg_color(shape_bottom, lv_color_hex(COLOR_RED), 0);
    lv_obj_set_style_bg_grad_color(shape_bottom, lv_color_hex(COLOR_MAROON), 0);
    lv_obj_set_style_bg_grad_dir(shape_bottom, LV_GRAD_DIR_VER, 0);
    lv_obj_set_style_bg_opa(shape_bottom, LV_OPA_COVER, 0);

    lv_obj_t *shape_mid = make_decor(screen);
    lv_obj_set_size(shape_mid, 320, 200);
    lv_obj_set_pos(shape_mid, -170, 55);
    lv_obj_set_style_radius(shape_mid, 100, 0);
    lv_obj_set_style_bg_color(shape_mid, lv_color_hex(0x550B14), 0);
    lv_obj_set_style_bg_opa(shape_mid, LV_OPA_COVER, 0);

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

    s_answer = make_label(s_answer_box, "", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_set_width(s_answer, lv_pct(96));
    lv_label_set_long_mode(s_answer, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_set_style_text_align(s_answer, LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_set_style_text_line_space(s_answer, 4, 0);
    lv_obj_align(s_answer, LV_ALIGN_TOP_LEFT, 0, 0);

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

static void hide_main_widgets(void)
{
    lv_obj_set_hidden(s_card, true);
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
        nvs_set_u8(nvs, "sound_on_v2", s_sound_on ? 1 : 0);
        nvs_commit(nvs);
        nvs_close(nvs);
    }
}

static void on_talk_button(lv_event_t *event)
{
    (void)event;

    if (s_capturing) {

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

    orb_apply(ORB_IDLE);
    label_set(s_caption, "Get ready...", COLOR_TEXT);
    hint_set("Wait for the cue...", COLOR_MUTED);
    pill_set("GET READY", COLOR_AMBER, COLOR_AMBER_TINT, COLOR_AMBER_DARK);
}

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
    lv_obj_set_hidden(s_card, false);
    lv_obj_set_hidden(s_hint, true);
    lv_obj_update_layout(s_answer_box);
    lv_obj_scroll_to_y(s_answer_box, 0, LV_ANIM_OFF);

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

    nvs_handle_t nvs;

    if (nvs_open("askneu", NVS_READONLY, &nvs) == ESP_OK) {
        uint8_t saved = 1;

        if (nvs_get_u8(nvs, "sound_on_v2", &saved) == ESP_OK) {
            s_sound_on = saved != 0;
        }
        nvs_close(nvs);
    }
    audio_set_cues_enabled(s_sound_on);

    if (bsp_display_lock(0)) {
        build_idle_screen();
        bsp_display_unlock();
    }

    ESP_ERROR_CHECK(bsp_display_backlight_on());

    ESP_LOGI(TAG, "screen ready (%dx%d)", BSP_LCD_H_RES, BSP_LCD_V_RES);

    return ESP_OK;
}
