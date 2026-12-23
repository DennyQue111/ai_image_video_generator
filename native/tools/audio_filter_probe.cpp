#define __STDC_CONSTANT_MACROS
#include <cstdio>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/error.h>
#include <libavutil/samplefmt.h>
}

int main(int argc, char** argv) {
    if (argc != 3) { std::fprintf(stderr, "Usage: audio_filter_probe <input> <output.wav>\n"); return 2; }
    AVFormatContext* input = nullptr;
    AVFormatContext* output = nullptr;
    AVCodecContext* decoder = nullptr;
    AVCodecContext* encoder = nullptr;
    AVStream* output_stream = nullptr;
    AVFilterGraph* graph = avfilter_graph_alloc();
    AVFilterContext *source = nullptr, *volume = nullptr, *convert = nullptr, *sink = nullptr;
    AVPacket* packet = av_packet_alloc();
    AVPacket* output_packet = av_packet_alloc();
    AVFrame *frame = av_frame_alloc(), *filtered = av_frame_alloc();
    int result = graph && packet && output_packet && frame && filtered ? avformat_open_input(&input, argv[1], nullptr, nullptr) : AVERROR(ENOMEM);
    if (result >= 0) result = avformat_find_stream_info(input, nullptr);
    const AVCodec* codec = nullptr;
    int index = result >= 0 ? av_find_best_stream(input, AVMEDIA_TYPE_AUDIO, -1, -1, &codec, 0) : result;
    if (result >= 0 && index < 0) result = index;
    if (result >= 0) { decoder = avcodec_alloc_context3(codec); if (!decoder) result = AVERROR(ENOMEM); }
    if (result >= 0) result = avcodec_parameters_to_context(decoder, input->streams[index]->codecpar);
    if (result >= 0) result = avcodec_open2(decoder, codec, nullptr);
    char layout[256] = {}, args[512] = {};
    if (result >= 0) result = av_channel_layout_describe(&decoder->ch_layout, layout, sizeof(layout));
    if (result >= 0) {
        AVRational tb = input->streams[index]->time_base;
        std::snprintf(args, sizeof(args), "time_base=%d/%d:sample_rate=%d:sample_fmt=%s:channel_layout=%s", tb.num, tb.den, decoder->sample_rate, av_get_sample_fmt_name(decoder->sample_fmt), layout);
        result = avfilter_graph_create_filter(&source, avfilter_get_by_name("abuffer"), "source", args, nullptr, graph);
    }
    if (result >= 0) result = avfilter_graph_create_filter(&volume, avfilter_get_by_name("volume"), "volume", "volume=0.5", nullptr, graph);
    if (result >= 0) result = avfilter_graph_create_filter(&convert, avfilter_get_by_name("aformat"), "convert", "sample_fmts=s16", nullptr, graph);
    if (result >= 0) result = avfilter_graph_create_filter(&sink, avfilter_get_by_name("abuffersink"), "sink", nullptr, nullptr, graph);
    if (result >= 0) result = avfilter_link(source, 0, volume, 0);
    if (result >= 0) result = avfilter_link(volume, 0, convert, 0);
    if (result >= 0) result = avfilter_link(convert, 0, sink, 0);
    if (result >= 0) result = avfilter_graph_config(graph, nullptr);
    const AVCodec* out_codec = avcodec_find_encoder(AV_CODEC_ID_PCM_S16LE);
    if (result >= 0) result = avformat_alloc_output_context2(&output, nullptr, "wav", argv[2]);
    if (result >= 0 && (!output || !out_codec)) result = AVERROR_ENCODER_NOT_FOUND;
    if (result >= 0) { encoder = avcodec_alloc_context3(out_codec); if (!encoder) result = AVERROR(ENOMEM); }
    if (result >= 0) {
        encoder->sample_fmt = AV_SAMPLE_FMT_S16; encoder->sample_rate = decoder->sample_rate;
        encoder->time_base = AVRational{1, decoder->sample_rate};
        result = av_channel_layout_copy(&encoder->ch_layout, &decoder->ch_layout);
    }
    if (result >= 0) result = avcodec_open2(encoder, out_codec, nullptr);
    if (result >= 0) { output_stream = avformat_new_stream(output, nullptr); if (!output_stream) result = AVERROR(ENOMEM); }
    if (result >= 0) { output_stream->time_base = encoder->time_base; result = avcodec_parameters_from_context(output_stream->codecpar, encoder); }
    if (result >= 0) result = avio_open(&output->pb, argv[2], AVIO_FLAG_WRITE);
    if (result >= 0) result = avformat_write_header(output, nullptr);
    int64_t samples = 0;
    auto drain_encoder = [&]() -> int {
        while (true) {
            int status = avcodec_receive_packet(encoder, output_packet);
            if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
            if (status < 0) return status;
            av_packet_rescale_ts(output_packet, encoder->time_base, output_stream->time_base);
            output_packet->stream_index = output_stream->index;
            status = av_interleaved_write_frame(output, output_packet); av_packet_unref(output_packet);
            if (status < 0) return status;
        }
    };
    auto drain_filter = [&]() -> int {
        while (true) {
            int status = av_buffersink_get_frame(sink, filtered);
            if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
            if (status < 0) return status;
            filtered->pts = samples; samples += filtered->nb_samples;
            status = avcodec_send_frame(encoder, filtered); av_frame_unref(filtered);
            if (status < 0) return status;
            status = drain_encoder(); if (status < 0) return status;
        }
    };
    auto drain_decoder = [&]() -> int {
        while (true) {
            int status = avcodec_receive_frame(decoder, frame);
            if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
            if (status < 0) return status;
            frame->pts = frame->best_effort_timestamp;
            status = av_buffersrc_add_frame_flags(source, frame, AV_BUFFERSRC_FLAG_KEEP_REF); av_frame_unref(frame);
            if (status < 0) return status;
            status = drain_filter(); if (status < 0) return status;
        }
    };
    while (result >= 0) {
        result = av_read_frame(input, packet);
        if (result == AVERROR_EOF) { result = 0; break; }
        if (result < 0) break;
        if (packet->stream_index == index) { result = avcodec_send_packet(decoder, packet); if (result >= 0) result = drain_decoder(); }
        av_packet_unref(packet);
    }
    if (result >= 0) result = avcodec_send_packet(decoder, nullptr);
    if (result >= 0) result = drain_decoder();
    if (result >= 0) result = av_buffersrc_add_frame_flags(source, nullptr, 0);
    if (result >= 0) result = drain_filter();
    if (result >= 0) result = avcodec_send_frame(encoder, nullptr);
    if (result >= 0) result = drain_encoder();
    if (result >= 0) result = av_write_trailer(output);
    if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); std::fprintf(stderr, "%s\n", error); }
    else std::printf("filtered_samples=%lld sample_rate=%d\n", static_cast<long long>(samples), decoder->sample_rate);
    if (output && output->pb) avio_closep(&output->pb);
    avformat_free_context(output); avcodec_free_context(&encoder);
    av_frame_free(&frame); av_frame_free(&filtered); av_packet_free(&packet); av_packet_free(&output_packet); avcodec_free_context(&decoder); avformat_close_input(&input); avfilter_graph_free(&graph);
    return result < 0 ? 1 : 0;
}
