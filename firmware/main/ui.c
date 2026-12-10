// Everything the student sees: the idle talk button, the wrapped answer card,
// the setup-mode card and the small status hint at the bottom.
//
// Every public function takes the LVGL lock itself and may be called from any
// task. The private helpers assume the lock is already held.

#include "ui.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>

#include "audio.h"
#include "conversation.h"
#include "bsp/esp-bsp.h"
#include "esp_log.h"
#include "lvgl.h"
#include "prov_qr.h"

static const char *TAG = "askneu_ui";

#define COLOR_BG 0x0B1020
#define COLOR_TEXT 0xF3F6FF
#define COLOR_MUTED 0x9AA4C0
#define COLOR_BUTTON 0xD92B2B
#define COLOR_BUTTON_PRESSED 0xFF3B30
#define COLOR_OK 0x2BD98A
#define COLOR_ERROR 0xFF8A5B
#define COLOR_PANEL 0x161E32
#define COLOR_SECONDARY 0x303D59
#define COLOR_PRIMARY 0xAC252C
#define COLOR_DISABLED 0x252E44

#define BUTTON_SIZE 120
#define ANSWER_MARGIN 10
#define ACTION_GAP 8
#define ACTION_HEIGHT 44
#define ACTION_BOTTOM 8

static lv_obj_t *s_title;
static lv_obj_t *s_hint;
static lv_obj_t *s_button;
static lv_obj_t *s_talk_label;
static lv_obj_t *s_answer_box;
static lv_obj_t *s_answer;
static lv_obj_t *s_answer_heading;
static lv_obj_t *s_answer_hint;
static lv_obj_t *s_replay;
static lv_obj_t *s_ask_again;
static lv_obj_t *s_setup;
static lv_obj_t *s_setup_code;
static bool s_capturing;
static bool s_manual_scroll;

// Split off so the LVGL callback (already on the LVGL task, holding the lock)
// can update the hint without re-taking the mutex.
static void hint_set(const char *text, uint32_t color)
{
    lv_label_set_text(s_hint, text);
    lv_obj_set_style_text_color(s_hint, lv_color_hex(color), 0);
}

// Caller holds the LVGL lock. Drives the answer box from top to bottom.
static void scroll_y_anim_cb(void *var, int32_t y)
{
    lv_obj_scroll_to_y((lv_obj_t *)var, y, LV_ANIM_OFF);
}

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
    conversation_choose_action(button == s_replay ? CONVERSATION_LISTEN_AGAIN : CONVERSATION_ASK_AGAIN);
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
    lv_obj_set_hidden(s_answer_heading, true);
    lv_obj_set_hidden(s_answer_hint, true);
    lv_obj_set_hidden(s_replay, true);
    lv_obj_set_hidden(s_ask_again, true);
}

static void show_idle_widgets(void)
{
    lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    lv_obj_set_hidden(s_answer_box, true);
    hide_answer_controls();
    lv_obj_set_hidden(s_button, false);
    lv_obj_remove_state(s_button, LV_STATE_DISABLED);
    lv_obj_set_hidden(s_hint, false);
    lv_obj_set_hidden(s_title, false);

    if (s_setup != NULL) {
        lv_obj_set_hidden(s_setup, true);
    }
}

static lv_obj_t *make_label(lv_obj_t *parent, const char *text, uint32_t color, const lv_font_t *font)
{
    lv_obj_t *label = lv_label_create(parent);

    lv_label_set_text(label, text);
    lv_obj_set_style_text_color(label, lv_color_hex(color), 0);
    lv_obj_set_style_text_font(label, font, 0);

    return label;
}

static void on_talk_button(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_PRESSED) {
        return;
    }

    // The button is disabled while the backend is thinking; ignore stray taps
    // in case the disabled state does not swallow the event on this LVGL build.
    if (lv_obj_has_state(s_button, LV_STATE_DISABLED)) {
        return;
    }

    if (s_capturing) {
        // Second tap: stop recording and hand the clip to the worker.
        ESP_LOGI(TAG, "tap to stop");
        s_capturing = false;
        lv_label_set_text(s_talk_label, "TAP TO\nASK");
        hint_set("thinking...", COLOR_MUTED);
        audio_clip_end();
        return;
    }

    ESP_LOGI(TAG, "tap to talk");

    if (audio_clip_begin() != ESP_OK) {
        hint_set("one moment...", COLOR_MUTED);
        return;
    }

    s_capturing = true;
    lv_label_set_text(s_talk_label, "TAP TO\nSTOP");
    hint_set("listening... tap to stop", COLOR_OK);
}

static lv_obj_t *create_talk_button(lv_obj_t *parent)
{
    lv_obj_t *button = lv_obj_create(parent);

    lv_obj_set_size(button, BUTTON_SIZE, BUTTON_SIZE);
    lv_obj_set_style_radius(button, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_border_width(button, 0, 0);
    lv_obj_set_style_shadow_width(button, 0, 0);
    lv_obj_set_style_pad_all(button, 0, 0);
    lv_obj_set_style_bg_color(button, lv_color_hex(COLOR_BUTTON), 0);
    lv_obj_set_style_bg_color(button, lv_color_hex(COLOR_BUTTON_PRESSED), LV_STATE_PRESSED);
    lv_obj_set_scrollable(button, false);
    lv_obj_align(button, LV_ALIGN_CENTER, 0, 22);

    lv_obj_t *label = make_label(button, "TAP TO\nASK", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_center(label);
    s_talk_label = label;

    lv_obj_add_event_cb(button, on_talk_button, LV_EVENT_ALL, NULL);

    return button;
}

static lv_obj_t *create_answer_action(lv_obj_t *screen, const char *text, uint32_t color)
{
    lv_obj_t *button = lv_button_create(screen);
    lv_obj_set_height(button, ACTION_HEIGHT);
    lv_obj_set_style_radius(button, 8, 0);
    lv_obj_set_style_shadow_width(button, 0, 0);
    lv_obj_set_style_pad_all(button, 0, 0);
    lv_obj_set_style_bg_color(button, lv_color_hex(color), 0);
    lv_obj_set_style_bg_color(button, lv_color_hex(COLOR_DISABLED), LV_STATE_DISABLED);
    lv_obj_center(make_label(button, text, COLOR_TEXT, &lv_font_montserrat_20));
    lv_obj_add_event_cb(button, on_answer_action, LV_EVENT_CLICKED, NULL);
    return button;
}

static void build_idle_screen(void)
{
    lv_obj_t *screen = lv_screen_active();

    lv_obj_clean(screen);
    lv_obj_set_style_bg_color(screen, lv_color_hex(COLOR_BG), 0);
    lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);

    lv_obj_t *title = make_label(screen, "AskNEU", COLOR_TEXT, &lv_font_montserrat_48);
    lv_obj_align(title, LV_ALIGN_TOP_MID, 0, 6);

    s_title = title;

    s_button = create_talk_button(screen);

    s_hint = make_label(screen, "Tap the button and ask", COLOR_MUTED, LV_FONT_DEFAULT);
    lv_obj_align(s_hint, LV_ALIGN_BOTTOM_MID, 0, -10);

    // The answer sits in a fixed box that scrolls, so a staff answer longer
    // than the screen can be read in full instead of being clipped.
    s_answer_box = lv_obj_create(screen);
    lv_obj_set_size(s_answer_box, BSP_LCD_H_RES - 2 * ANSWER_MARGIN, BSP_LCD_V_RES - 100);
    lv_obj_align(s_answer_box, LV_ALIGN_TOP_MID, 0, 38);
    lv_obj_set_style_bg_color(s_answer_box, lv_color_hex(COLOR_PANEL), 0);
    lv_obj_set_style_bg_opa(s_answer_box, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_answer_box, 0, 0);
    lv_obj_set_style_radius(s_answer_box, 8, 0);
    lv_obj_set_style_pad_hor(s_answer_box, 12, 0);
    lv_obj_set_style_pad_ver(s_answer_box, 8, 0);
    lv_obj_set_scroll_dir(s_answer_box, LV_DIR_VER);
    lv_obj_set_scrollbar_mode(s_answer_box, LV_SCROLLBAR_MODE_AUTO);
    lv_obj_set_style_bg_color(s_answer_box, lv_color_hex(COLOR_MUTED), LV_PART_SCROLLBAR);
    lv_obj_add_event_cb(s_answer_box, on_answer_scroll, LV_EVENT_SCROLL_BEGIN, NULL);
    lv_obj_set_hidden(s_answer_box, true);

    s_answer = make_label(s_answer_box, "", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_set_width(s_answer, lv_pct(100));
    lv_label_set_long_mode(s_answer, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_set_style_text_align(s_answer, LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_set_style_text_line_space(s_answer, 3, 0);
    lv_obj_align(s_answer, LV_ALIGN_TOP_MID, 0, 0);

    s_answer_heading = make_label(screen, "Answer", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_align(s_answer_heading, LV_ALIGN_TOP_LEFT, ANSWER_MARGIN, 9);
    s_answer_hint = make_label(screen, "", COLOR_TEXT, LV_FONT_DEFAULT);
    lv_obj_align(s_answer_hint, LV_ALIGN_TOP_RIGHT, -ANSWER_MARGIN, 12);

    s_replay = create_answer_action(screen, "Listen again", COLOR_SECONDARY);
    lv_obj_set_width(s_replay, (BSP_LCD_H_RES - 2 * ANSWER_MARGIN - ACTION_GAP) / 2);
    lv_obj_align(s_replay, LV_ALIGN_BOTTOM_LEFT, ANSWER_MARGIN, -ACTION_BOTTOM);
    s_ask_again = create_answer_action(screen, "Ask again", COLOR_PRIMARY);
    hide_answer_controls();
}

void ui_set_status(ui_status_t status)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    // Capture also ends by itself at the 8 s cap. Whatever the reason, the
    // button must stop advertising STOP once the turn has moved on.
    s_capturing = false;
    if (s_talk_label != NULL) {
        lv_label_set_text(s_talk_label, "TAP TO\nASK");
    }

    switch (status) {
    case UI_STATUS_IDLE:
        show_idle_widgets();
        hint_set("Tap the button and ask", COLOR_MUTED);
        break;
    case UI_STATUS_THINKING:
        show_idle_widgets();
        lv_obj_add_state(s_button, LV_STATE_DISABLED);
        hint_set("thinking...", COLOR_MUTED);
        break;
    case UI_STATUS_TOO_SHORT:
        show_idle_widgets();
        hint_set("Tap the button and ask", COLOR_MUTED);
        break;
    case UI_STATUS_ERROR:
        show_idle_widgets();
        hint_set("can't reach the office helper", COLOR_ERROR);
        break;
    }

    bsp_display_unlock();
}

// Caller holds the LVGL lock. Replaces the talk button with a wrapped card.
static void card_set(const char *text)
{
    hide_answer_controls();
    lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    lv_label_set_text(s_answer, text);
    lv_obj_set_hidden(s_answer_box, false);
    lv_obj_set_hidden(s_button, true);
    lv_obj_set_hidden(s_title, true);
    lv_obj_set_hidden(s_hint, true);
    lv_obj_update_layout(s_answer_box);
    lv_obj_scroll_to_y(s_answer_box, 0, LV_ANIM_OFF);
    s_manual_scroll = false;

    if (s_setup != NULL) {
        lv_obj_set_hidden(s_setup, true);
    }
}

void ui_show_card(const char *text)
{
    if (text == NULL) {
        return;
    }

    if (!bsp_display_lock(0)) {
        return;
    }

    card_set(text);
    bsp_display_unlock();
}

void ui_show_answer(const char *text, bool has_audio)
{
    if (!bsp_display_lock(0)) {
        return;
    }

    card_set(text);
    lv_obj_set_hidden(s_answer_heading, false);
    lv_obj_set_hidden(s_answer_hint, false);
    lv_label_set_text(s_answer_hint, "");
    lv_obj_set_hidden(s_ask_again, false);
    lv_obj_set_hidden(s_replay, !has_audio);
    int32_t full_width = BSP_LCD_H_RES - 2 * ANSWER_MARGIN;
    lv_obj_set_width(s_ask_again, has_audio ? (full_width - ACTION_GAP) / 2 : full_width);
    lv_obj_align(s_ask_again, LV_ALIGN_BOTTOM_RIGHT, -ANSWER_MARGIN, -ACTION_BOTTOM);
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

    lv_label_set_text(s_answer_hint, playback_failed ? "Audio unavailable" : can_scroll ? "Scroll to read" : "");
    answer_actions_enabled(true);
    bsp_display_unlock();
}

// Caller holds the LVGL lock. Built once: the QR payload is a compile-time
// constant, so the bitmap never has to be rebuilt.
static void build_setup_screen(void)
{
    // Padding around the code is the quiet zone a scanner needs; the QR bitmap
    // itself is drawn edge to edge.
    const lv_coord_t pad = 10;
    const lv_coord_t qr = prov_qr_image.header.w;

    s_setup = lv_obj_create(lv_screen_active());
    lv_obj_set_size(s_setup, BSP_LCD_H_RES, BSP_LCD_V_RES);
    lv_obj_set_style_bg_opa(s_setup, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(s_setup, 0, 0);
    lv_obj_set_style_pad_all(s_setup, 0, 0);
    lv_obj_set_scrollable(s_setup, false);

    lv_obj_t *title = make_label(s_setup, "Setup mode", COLOR_TEXT, &lv_font_montserrat_20);
    lv_obj_align(title, LV_ALIGN_TOP_MID, 0, 0);

    lv_obj_t *card = lv_obj_create(s_setup);
    lv_obj_set_size(card, qr + 2 * pad, qr + 2 * pad);
    lv_obj_set_style_bg_color(card, lv_color_white(), 0);
    lv_obj_set_style_bg_opa(card, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(card, 0, 0);
    lv_obj_set_style_border_width(card, 0, 0);
    lv_obj_set_style_pad_all(card, 0, 0);
    lv_obj_set_style_shadow_width(card, 0, 0);
    lv_obj_set_scrollable(card, false);
    lv_obj_align(card, LV_ALIGN_TOP_MID, 0, 26);

    lv_obj_t *code = lv_image_create(card);
    lv_image_set_src(code, &prov_qr_image);
    lv_obj_center(code);

    // Fallback for a phone without the app: the same two values in words.
    s_setup_code = make_label(s_setup, "", COLOR_MUTED, LV_FONT_DEFAULT);
    lv_obj_align(s_setup_code, LV_ALIGN_TOP_MID, 0, 26 + qr + 2 * pad + 2);

    lv_obj_set_hidden(s_setup, true);
}

void ui_show_setup(const char *ssid, const char *pop)
{
    if (ssid == NULL || pop == NULL) {
        return;
    }

    if (!bsp_display_lock(0)) {
        return;
    }

    if (s_setup == NULL) {
        build_setup_screen();
    }

    char text[96];
    snprintf(text, sizeof(text), "or join \"%s\" - code %s", ssid, pop);
    lv_label_set_text(s_setup_code, text);

    lv_anim_delete(s_answer_box, scroll_y_anim_cb);
    lv_obj_set_hidden(s_answer_box, true);
    lv_obj_set_hidden(s_button, true);
    hide_answer_controls();
    lv_obj_set_hidden(s_title, true);
    lv_obj_set_hidden(s_setup, false);
    lv_obj_set_hidden(s_hint, false);
    hint_set("waiting for your phone...", COLOR_MUTED);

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

    hint_set(note, COLOR_MUTED);

    bsp_display_unlock();
}

esp_err_t ui_start(void)
{
    lv_display_t *display = bsp_display_start();

    if (display == NULL) {
        ESP_LOGE(TAG, "display init failed");
        return ESP_FAIL;
    }

    // LVGL runs in its own task; every lv_* call from app_main needs the lock.
    if (bsp_display_lock(0)) {
        build_idle_screen();
        bsp_display_unlock();
    }

    ESP_ERROR_CHECK(bsp_display_backlight_on());

    ESP_LOGI(TAG, "screen ready (%dx%d)", BSP_LCD_H_RES, BSP_LCD_V_RES);

    return ESP_OK;
}
