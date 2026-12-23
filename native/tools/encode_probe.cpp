#define __STDC_CONSTANT_MACROS
#include <cstdio>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavformat/avformat.h>
#include <libavutil/error.h>
#include <libavutil/frame.h>
}

static int write_packets(AVCodecContext* codec, AVFormatContext* output, AVStream* stream, AVPacket* packet) {
    while (true) {
        int result = avcodec_receive_packet(codec, packet);
        if (result == AVERROR(EAGAIN) || result == AVERROR_EOF) return 0;
        if (result < 0) return result;
        if (packet->duration <= 0) packet->duration = 1;
        av_packet_rescale_ts(packet, codec->time_base, stream->time_base);
        packet->stream_index = stream->index;
        result = av_interleaved_write_frame(output, packet);
        av_packet_unref(packet);
        if (result < 0) return result;
    }
}

int main(int argc, char** argv) {
    if (argc != 2) { std::fprintf(stderr, "Usage: encode_probe <output.mp4>\n"); return 2; }
    AVFilterGraph* graph = avfilter_graph_alloc();
    AVFilterInOut *inputs = nullptr, *outputs = nullptr;
    AVFilterContext* sink = nullptr;
    AVFormatContext* output = nullptr;
    AVCodecContext* encoder = nullptr;
    AVFrame* frame = av_frame_alloc();
    AVPacket* packet = av_packet_alloc();
    AVStream* stream = nullptr;
    int result = graph && frame && packet ? 0 : AVERROR(ENOMEM);
    if (result >= 0) result = avfilter_graph_parse2(graph, "testsrc2=size=160x90:rate=24:duration=1", &inputs, &outputs);
    if (result >= 0 && (inputs || !outputs || outputs->next)) result = AVERROR(EINVAL);
    if (result >= 0) result = avfilter_graph_create_filter(&sink, avfilter_get_by_name("buffersink"), "sink", nullptr, nullptr, graph);
    if (result >= 0) result = avfilter_link(outputs->filter_ctx, outputs->pad_idx, sink, 0);
    if (result >= 0) result = avfilter_graph_config(graph, nullptr);
    if (result >= 0) result = avformat_alloc_output_context2(&output, nullptr, nullptr, argv[1]);
    const AVCodec* codec = avcodec_find_encoder_by_name("libx264");
    if (result >= 0 && (!output || !codec)) result = AVERROR_ENCODER_NOT_FOUND;
    if (result >= 0) { encoder = avcodec_alloc_context3(codec); if (!encoder) result = AVERROR(ENOMEM); }
    if (result >= 0) {
        encoder->width = 160; encoder->height = 90; encoder->pix_fmt = AV_PIX_FMT_YUV420P;
        encoder->time_base = AVRational{1, 24}; encoder->framerate = AVRational{24, 1}; encoder->gop_size = 48;
        if (output->oformat->flags & AVFMT_GLOBALHEADER) encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        result = avcodec_open2(encoder, codec, nullptr);
    }
    if (result >= 0) { stream = avformat_new_stream(output, nullptr); if (!stream) result = AVERROR(ENOMEM); }
    if (result >= 0) { stream->time_base = encoder->time_base; result = avcodec_parameters_from_context(stream->codecpar, encoder); }
    if (result >= 0 && !(output->oformat->flags & AVFMT_NOFILE)) result = avio_open(&output->pb, argv[1], AVIO_FLAG_WRITE);
    if (result >= 0) result = avformat_write_header(output, nullptr);
    int frames = 0;
    while (result >= 0) {
        result = av_buffersink_get_frame(sink, frame);
        if (result == AVERROR_EOF) { result = 0; break; }
        if (result < 0) break;
        frame->pts = frames++;
        result = avcodec_send_frame(encoder, frame);
        av_frame_unref(frame);
        if (result >= 0) result = write_packets(encoder, output, stream, packet);
    }
    if (result >= 0) result = avcodec_send_frame(encoder, nullptr);
    if (result >= 0) result = write_packets(encoder, output, stream, packet);
    if (result >= 0) result = av_write_trailer(output);
    if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); std::fprintf(stderr, "%s\n", error); }
    else std::printf("encoded_frames=%d\n", frames);
    if (output && output->pb && !(output->oformat->flags & AVFMT_NOFILE)) avio_closep(&output->pb);
    avformat_free_context(output); avcodec_free_context(&encoder);
    av_packet_free(&packet); av_frame_free(&frame);
    avfilter_inout_free(&inputs); avfilter_inout_free(&outputs); avfilter_graph_free(&graph);
    return result < 0 ? 1 : 0;
}
