#define __STDC_CONSTANT_MACROS
#include <cstdio>
extern "C" {
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavutil/error.h>
#include <libavutil/frame.h>
}

int main() {
    AVFilterGraph* graph = avfilter_graph_alloc();
    AVFilterInOut* inputs = nullptr;
    AVFilterInOut* outputs = nullptr;
    AVFilterContext* sink = nullptr;
    AVFrame* frame = av_frame_alloc();
    int result = graph && frame ? 0 : AVERROR(ENOMEM);
    if (result >= 0) result = avfilter_graph_parse2(graph, "testsrc2=size=160x90:rate=24:duration=1", &inputs, &outputs);
    if (result >= 0 && (inputs || !outputs || outputs->next)) result = AVERROR(EINVAL);
    if (result >= 0) result = avfilter_graph_create_filter(&sink, avfilter_get_by_name("buffersink"), "sink", nullptr, nullptr, graph);
    if (result >= 0) result = avfilter_link(outputs->filter_ctx, outputs->pad_idx, sink, 0);
    if (result >= 0) result = avfilter_graph_config(graph, nullptr);
    int count = 0;
    while (result >= 0) {
        result = av_buffersink_get_frame(sink, frame);
        if (result == AVERROR_EOF) { result = 0; break; }
        if (result < 0) break;
        ++count;
        av_frame_unref(frame);
    }
    if (result < 0) {
        char message[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, message, sizeof(message));
        std::fprintf(stderr, "FFmpeg filter error: %s\n", message);
    } else {
        std::printf("frames=%d\n", count);
        if (count != 24) result = AVERROR(EINVAL);
    }
    av_frame_free(&frame);
    avfilter_inout_free(&inputs);
    avfilter_inout_free(&outputs);
    avfilter_graph_free(&graph);
    return result < 0 ? 1 : 0;
}
