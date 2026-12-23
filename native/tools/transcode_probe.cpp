#define __STDC_CONSTANT_MACROS
#include <cstdio>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/error.h>
#include <libswscale/swscale.h>
}

int main(int argc, char** argv) {
    if (argc != 3) { std::fprintf(stderr, "Usage: transcode_probe <input> <output>\n"); return 2; }
    AVFormatContext *input = nullptr, *output = nullptr;
    AVCodecContext *decoder = nullptr, *encoder = nullptr;
    AVPacket *in_packet = av_packet_alloc(), *out_packet = av_packet_alloc();
    AVFrame *decoded = av_frame_alloc(), *converted = av_frame_alloc();
    SwsContext* scaler = nullptr;
    AVStream* out_stream = nullptr;
    const AVCodec *in_codec = nullptr, *out_codec = avcodec_find_encoder_by_name("libx264");
    int result = in_packet && out_packet && decoded && converted ? 0 : AVERROR(ENOMEM);
    if (result >= 0) result = avformat_open_input(&input, argv[1], nullptr, nullptr);
    if (result >= 0) result = avformat_find_stream_info(input, nullptr);
    int index = result >= 0 ? av_find_best_stream(input, AVMEDIA_TYPE_VIDEO, -1, -1, &in_codec, 0) : result;
    if (result >= 0 && index < 0) result = index;
    if (result >= 0) { decoder = avcodec_alloc_context3(in_codec); if (!decoder) result = AVERROR(ENOMEM); }
    if (result >= 0) result = avcodec_parameters_to_context(decoder, input->streams[index]->codecpar);
    if (result >= 0) result = avcodec_open2(decoder, in_codec, nullptr);
    if (result >= 0) result = avformat_alloc_output_context2(&output, nullptr, nullptr, argv[2]);
    if (result >= 0 && (!output || !out_codec)) result = AVERROR_ENCODER_NOT_FOUND;
    if (result >= 0) { encoder = avcodec_alloc_context3(out_codec); if (!encoder) result = AVERROR(ENOMEM); }
    AVRational rate = result >= 0 ? av_guess_frame_rate(input, input->streams[index], nullptr) : AVRational{0, 1};
    if (rate.num <= 0 || rate.den <= 0) rate = AVRational{24, 1};
    if (result >= 0) {
        encoder->width = decoder->width & ~1; encoder->height = decoder->height & ~1;
        encoder->pix_fmt = AV_PIX_FMT_YUV420P; encoder->framerate = rate; encoder->time_base = input->streams[index]->time_base; encoder->gop_size = 48;
        if (output->oformat->flags & AVFMT_GLOBALHEADER) encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        result = avcodec_open2(encoder, out_codec, nullptr);
    }
    if (result >= 0) { out_stream = avformat_new_stream(output, nullptr); if (!out_stream) result = AVERROR(ENOMEM); }
    if (result >= 0) { out_stream->time_base = encoder->time_base; result = avcodec_parameters_from_context(out_stream->codecpar, encoder); }
    if (result >= 0 && !(output->oformat->flags & AVFMT_NOFILE)) result = avio_open(&output->pb, argv[2], AVIO_FLAG_WRITE);
    if (result >= 0) result = avformat_write_header(output, nullptr);
    if (result >= 0) {
        converted->format = encoder->pix_fmt; converted->width = encoder->width; converted->height = encoder->height;
        result = av_frame_get_buffer(converted, 0);
    }
    int64_t frames = 0;
    int64_t first_pts = AV_NOPTS_VALUE;
    int64_t last_pts = AV_NOPTS_VALUE;
    auto drain_encoder = [&]() -> int {
        while (true) {
            int status = avcodec_receive_packet(encoder, out_packet);
            if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
            if (status < 0) return status;
            if (out_packet->duration <= 0) out_packet->duration = av_rescale_q(1, av_inv_q(rate), encoder->time_base);
            av_packet_rescale_ts(out_packet, encoder->time_base, out_stream->time_base); out_packet->stream_index = out_stream->index;
            status = av_interleaved_write_frame(output, out_packet); av_packet_unref(out_packet);
            if (status < 0) return status;
        }
    };
    auto drain_decoder = [&]() -> int {
        while (true) {
            int status = avcodec_receive_frame(decoder, decoded);
            if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
            if (status < 0) return status;
            scaler = sws_getCachedContext(scaler, decoded->width, decoded->height, static_cast<AVPixelFormat>(decoded->format), encoder->width, encoder->height, encoder->pix_fmt, SWS_BILINEAR, nullptr, nullptr, nullptr);
            if (!scaler) return AVERROR(ENOMEM);
            status = av_frame_make_writable(converted); if (status < 0) return status;
            if (sws_scale(scaler, decoded->data, decoded->linesize, 0, decoded->height, converted->data, converted->linesize) <= 0) return AVERROR(EINVAL);
            int64_t pts = decoded->best_effort_timestamp;
            if (pts != AV_NOPTS_VALUE && first_pts == AV_NOPTS_VALUE) first_pts = pts;
            if (pts != AV_NOPTS_VALUE) pts -= first_pts;
            else pts = last_pts == AV_NOPTS_VALUE ? 0 : last_pts + av_rescale_q(1, av_inv_q(rate), encoder->time_base);
            if (last_pts != AV_NOPTS_VALUE && pts <= last_pts) return AVERROR_INVALIDDATA;
            converted->pts = pts; last_pts = pts; ++frames; av_frame_unref(decoded);
            status = avcodec_send_frame(encoder, converted); if (status < 0) return status;
            status = drain_encoder(); if (status < 0) return status;
        }
    };
    while (result >= 0) {
        result = av_read_frame(input, in_packet);
        if (result == AVERROR_EOF) { result = 0; break; }
        if (result < 0) break;
        if (in_packet->stream_index == index) { result = avcodec_send_packet(decoder, in_packet); if (result >= 0) result = drain_decoder(); }
        av_packet_unref(in_packet);
    }
    if (result >= 0) result = avcodec_send_packet(decoder, nullptr);
    if (result >= 0) result = drain_decoder();
    if (result >= 0) result = avcodec_send_frame(encoder, nullptr);
    if (result >= 0) result = drain_encoder();
    if (result >= 0) result = av_write_trailer(output);
    if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); std::fprintf(stderr, "%s\n", error); }
    else std::printf("frames=%lld\n", static_cast<long long>(frames));
    sws_freeContext(scaler); av_frame_free(&decoded); av_frame_free(&converted); av_packet_free(&in_packet); av_packet_free(&out_packet);
    avcodec_free_context(&decoder); avcodec_free_context(&encoder); avformat_close_input(&input);
    if (output && output->pb && !(output->oformat->flags & AVFMT_NOFILE)) avio_closep(&output->pb);
    avformat_free_context(output);
    return result < 0 ? 1 : 0;
}
