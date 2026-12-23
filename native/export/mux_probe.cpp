#define __STDC_CONSTANT_MACROS
#include <cstdio>
#include <filesystem>
#include <string>
extern "C" {
#include <libavformat/avformat.h>
#include <libavutil/error.h>
}

struct Input {
    AVFormatContext* format = nullptr;
    AVPacket* packet = nullptr;
    int index = -1;
    bool eof = false;
};

static int next_packet(Input& input) {
    av_packet_unref(input.packet);
    while (true) {
        int result = av_read_frame(input.format, input.packet);
        if (result == AVERROR_EOF) { input.eof = true; return 0; }
        if (result < 0) return result;
        if (input.packet->stream_index == input.index) return 0;
        av_packet_unref(input.packet);
    }
}

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    if (argc != 4) { std::fprintf(stderr, "Usage: mux_probe <video> <audio> <output>\n"); return 2; }
    const std::string paths[] = {std::filesystem::path(argv[1]).u8string(), std::filesystem::path(argv[2]).u8string(), std::filesystem::path(argv[3]).u8string()};
    Input sources[2];
    AVFormatContext* output = nullptr;
    int result = 0;
    for (int i = 0; i < 2 && result >= 0; ++i) {
        sources[i].packet = av_packet_alloc();
        if (!sources[i].packet) { result = AVERROR(ENOMEM); break; }
        result = avformat_open_input(&sources[i].format, paths[i].c_str(), nullptr, nullptr);
        if (result >= 0) result = avformat_find_stream_info(sources[i].format, nullptr);
        if (result >= 0) {
            sources[i].index = av_find_best_stream(sources[i].format, i == 0 ? AVMEDIA_TYPE_VIDEO : AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
            if (sources[i].index < 0) result = sources[i].index;
        }
    }
    if (result >= 0) result = avformat_alloc_output_context2(&output, nullptr, nullptr, paths[2].c_str());
    if (result >= 0 && !output) result = AVERROR(ENOMEM);
    for (int i = 0; i < 2 && result >= 0; ++i) {
        AVStream* stream = avformat_new_stream(output, nullptr);
        if (!stream) { result = AVERROR(ENOMEM); break; }
        AVStream* original = sources[i].format->streams[sources[i].index];
        result = avcodec_parameters_copy(stream->codecpar, original->codecpar);
        stream->codecpar->codec_tag = 0; stream->time_base = original->time_base;
    }
    if (result >= 0 && !(output->oformat->flags & AVFMT_NOFILE)) result = avio_open(&output->pb, paths[2].c_str(), AVIO_FLAG_WRITE);
    if (result >= 0) result = avformat_write_header(output, nullptr);
    for (int i = 0; i < 2 && result >= 0; ++i) result = next_packet(sources[i]);
    while (result >= 0 && !(sources[0].eof && sources[1].eof)) {
        int chosen = sources[0].eof ? 1 : sources[1].eof ? 0 :
            (av_compare_ts(sources[0].packet->dts, sources[0].format->streams[sources[0].index]->time_base,
                           sources[1].packet->dts, sources[1].format->streams[sources[1].index]->time_base) <= 0 ? 0 : 1);
        Input& input = sources[chosen];
        av_packet_rescale_ts(input.packet, input.format->streams[input.index]->time_base, output->streams[chosen]->time_base);
        input.packet->stream_index = chosen; input.packet->pos = -1;
        result = av_interleaved_write_frame(output, input.packet);
        if (result >= 0) result = next_packet(input);
    }
    if (result >= 0) result = av_write_trailer(output);
    if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); std::fprintf(stderr, "%s\n", error); }
    for (auto& source : sources) { av_packet_free(&source.packet); avformat_close_input(&source.format); }
    if (output && output->pb && !(output->oformat->flags & AVFMT_NOFILE)) avio_closep(&output->pb);
    avformat_free_context(output);
    return result < 0 ? 1 : 0;
}
