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
    AVFilterInOut *inputs = nullptr, *outputs = nullptr;
    AVFilterContext* sink = nullptr;
    AVFrame* frame = av_frame_alloc();
    int result = graph && frame ? 0 : AVERROR(ENOMEM);
    const char* specification = "sine=frequency=440:sample_rate=48000:duration=2[a];sine=frequency=880:sample_rate=48000:duration=2[b];[a][b]amix=inputs=2:duration=longest:normalize=0";
    if (result >= 0) result = avfilter_graph_parse2(graph, specification, &inputs, &outputs);
    if (result >= 0 && (inputs || !outputs || outputs->next)) result = AVERROR(EINVAL);
    if (result >= 0) result = avfilter_graph_create_filter(&sink, avfilter_get_by_name("abuffersink"), "sink", nullptr, nullptr, graph);
    if (result >= 0) result = avfilter_link(outputs->filter_ctx, outputs->pad_idx, sink, 0);
    if (result >= 0) result = avfilter_graph_config(graph, nullptr);
    int64_t samples = 0;
    while (result >= 0) {
        result = av_buffersink_get_frame(sink, frame);
        if (result == AVERROR_EOF) { result = 0; break; }
        if (result < 0) break;
        samples += frame->nb_samples;
        av_frame_unref(frame);
    }
    if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); std::fprintf(stderr, "%s\n", error); }
    else { std::printf("mixed_samples=%lld\n", static_cast<long long>(samples)); if (samples != 96000) result = AVERROR(EINVAL); }
    av_frame_free(&frame); avfilter_inout_free(&inputs); avfilter_inout_free(&outputs); avfilter_graph_free(&graph);
    return result < 0 ? 1 : 0;
}
