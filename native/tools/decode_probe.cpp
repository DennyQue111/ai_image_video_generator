#define __STDC_CONSTANT_MACROS
#include <cstdio>
#include <cstring>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/error.h>
}

int main(int argc, char** argv) {
    if (argc != 2 && argc != 3) { std::fprintf(stderr, "Usage: decode_probe <input> [audio]\n"); return 2; }
    const bool audio = argc == 3 && std::strcmp(argv[2], "audio") == 0;
    if (argc == 3 && !audio) { std::fprintf(stderr, "Unknown stream type\n"); return 2; }
    AVFormatContext* format = nullptr;
    AVCodecContext* decoder = nullptr;
    AVPacket* packet = av_packet_alloc();
    AVFrame* frame = av_frame_alloc();
    int result = packet && frame ? avformat_open_input(&format, argv[1], nullptr, nullptr) : AVERROR(ENOMEM);
    if (result >= 0) result = avformat_find_stream_info(format, nullptr);
    const AVCodec* codec = nullptr;
    int stream_index = result >= 0 ? av_find_best_stream(format, audio ? AVMEDIA_TYPE_AUDIO : AVMEDIA_TYPE_VIDEO, -1, -1, &codec, 0) : result;
    if (result >= 0 && stream_index < 0) result = stream_index;
    if (result >= 0) { decoder = avcodec_alloc_context3(codec); if (!decoder) result = AVERROR(ENOMEM); }
    if (result >= 0) result = avcodec_parameters_to_context(decoder, format->streams[stream_index]->codecpar);
    if (result >= 0) result = avcodec_open2(decoder, codec, nullptr);
    int frames = 0;
    int64_t samples = 0;
    int64_t first_pts = AV_NOPTS_VALUE, last_pts = AV_NOPTS_VALUE;
    auto drain = [&]() -> int {
        while (true) {
            int status = avcodec_receive_frame(decoder, frame);
            if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
            if (status < 0) return status;
            int64_t pts = frame->best_effort_timestamp;
            if (frames == 0) first_pts = pts;
            last_pts = pts;
            ++frames;
            samples += frame->nb_samples;
            av_frame_unref(frame);
        }
    };
    while (result >= 0) {
        result = av_read_frame(format, packet);
        if (result == AVERROR_EOF) { result = 0; break; }
        if (result < 0) break;
        if (packet->stream_index == stream_index) {
            result = avcodec_send_packet(decoder, packet);
            if (result >= 0) result = drain();
        }
        av_packet_unref(packet);
    }
    if (result >= 0) result = avcodec_send_packet(decoder, nullptr);
    if (result >= 0) result = drain();
    if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); std::fprintf(stderr, "%s\n", error); }
    else std::printf("frames=%d samples=%lld sample_rate=%d first_pts=%lld last_pts=%lld time_base=%d/%d\n", frames, static_cast<long long>(samples), decoder->sample_rate, static_cast<long long>(first_pts), static_cast<long long>(last_pts), format->streams[stream_index]->time_base.num, format->streams[stream_index]->time_base.den);
    av_frame_free(&frame); av_packet_free(&packet); avcodec_free_context(&decoder); avformat_close_input(&format);
    return result < 0 ? 1 : 0;
}
