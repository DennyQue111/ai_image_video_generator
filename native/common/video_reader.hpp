#pragma once
#include <algorithm>
#include <cstdint>
#include <limits>
#include "media_rotation.hpp"
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/error.h>
}

// One decoder is reused while timeline time moves forward. Seek only for
// backwards jumps or large discontinuities; returned frames are caller-owned.
class VideoReader {
public:
    VideoReader() = default;
    VideoReader(const VideoReader&) = delete;
    VideoReader& operator=(const VideoReader&) = delete;
    ~VideoReader() {
        av_frame_free(&previous_); av_frame_free(&pending_);
        avcodec_free_context(&decoder_); avformat_close_input(&input_);
    }
    int open(const char* path) {
        if (input_) return AVERROR(EINVAL);
        int result = avformat_open_input(&input_, path, nullptr, nullptr);
        if (result >= 0) result = avformat_find_stream_info(input_, nullptr);
        const AVCodec* codec = nullptr;
        if (result >= 0) { stream_ = av_find_best_stream(input_, AVMEDIA_TYPE_VIDEO, -1, -1, &codec, 0); if (stream_ < 0) result = stream_; }
        if (result >= 0) { decoder_ = avcodec_alloc_context3(codec); if (!decoder_) result = AVERROR(ENOMEM); }
        if (result >= 0) result = avcodec_parameters_to_context(decoder_, input_->streams[stream_]->codecpar);
        if (result >= 0) rotation_ = media_rotation(input_->streams[stream_]->codecpar);
        if (result >= 0) result = avcodec_open2(decoder_, codec, nullptr);
        return result;
    }
    int rotation() const { return rotation_; }
    int frame_at(double seconds, AVFrame** out) {
        if (!input_ || !decoder_ || !out || seconds < 0) return AVERROR(EINVAL);
        *out = nullptr;
        const AVStream* stream = input_->streams[stream_];
        const int64_t offset = stream->start_time == AV_NOPTS_VALUE ? 0 : stream->start_time;
        const int64_t target = av_rescale_q(static_cast<int64_t>(seconds * AV_TIME_BASE), AVRational{1, AV_TIME_BASE}, stream->time_base) + offset;
        const int64_t jump = av_rescale_q(2, AVRational{1, 1}, stream->time_base);
        if (last_target_ == AV_NOPTS_VALUE || target < last_target_ || target - last_target_ > jump) {
            int result = av_seek_frame(input_, stream_, target, AVSEEK_FLAG_BACKWARD);
            if (result < 0) return result;
            avcodec_flush_buffers(decoder_); av_frame_free(&previous_); av_frame_free(&pending_); flushing_ = false; eof_ = false;
        }
        last_target_ = target;
        while (!eof_) {
            if (!pending_) {
                int result = decode_next(&pending_);
                if (result == AVERROR_EOF) { eof_ = true; break; }
                if (result < 0) return result;
            }
            const int64_t pts = pending_->best_effort_timestamp;
            if (pts != AV_NOPTS_VALUE && pts > target) break;
            av_frame_free(&previous_); previous_ = pending_; pending_ = nullptr;
            if (pts == target) break;
        }
        AVFrame* chosen = previous_ ? previous_ : pending_;
        if (!chosen) return AVERROR_EOF;
        *out = av_frame_clone(chosen);
        return *out ? 0 : AVERROR(ENOMEM);
    }
private:
    int decode_next(AVFrame** out) {
        AVFrame* frame = av_frame_alloc(); AVPacket* packet = av_packet_alloc();
        if (!frame || !packet) { av_frame_free(&frame); av_packet_free(&packet); return AVERROR(ENOMEM); }
        int result;
        while (true) {
            result = avcodec_receive_frame(decoder_, frame);
            if (result >= 0) { *out = frame; frame = nullptr; result = 0; break; }
            if (result != AVERROR(EAGAIN)) break;
            if (flushing_) { result = AVERROR_EOF; break; }
            while ((result = av_read_frame(input_, packet)) >= 0 && packet->stream_index != stream_) av_packet_unref(packet);
            if (result == AVERROR_EOF) { flushing_ = true; result = avcodec_send_packet(decoder_, nullptr); }
            else if (result >= 0) { result = avcodec_send_packet(decoder_, packet); av_packet_unref(packet); }
            if (result < 0 && result != AVERROR_EOF) break;
        }
        av_frame_free(&frame); av_packet_free(&packet); return result;
    }
    AVFormatContext* input_ = nullptr;
    AVCodecContext* decoder_ = nullptr;
    AVFrame *previous_ = nullptr, *pending_ = nullptr;
    int stream_ = -1;
    int rotation_ = 0;
    int64_t last_target_ = AV_NOPTS_VALUE;
    bool flushing_ = false, eof_ = false;
};
