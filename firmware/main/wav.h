#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define WAV_HEADER_SIZE 44

void wav_write_header(uint8_t *header, size_t pcm_bytes, uint32_t sample_rate);

typedef struct {
    uint32_t sample_rate;
    uint16_t channels;
    uint16_t bits_per_sample;
    size_t pcm_offset;
    size_t pcm_bytes;
} wav_info_t;

bool wav_parse(const uint8_t *data, size_t len, wav_info_t *out);
