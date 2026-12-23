#define __STDC_CONSTANT_MACROS
#include "timeline_index.hpp"
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <stdexcept>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavformat/avformat.h>
#include <libavutil/opt.h>
}

// Stream and mix the timeline's audio clips into an encoded audio file.
static std::string num(double value) {
    std::ostringstream s; s << std::fixed << std::setprecision(9) << value; return s.str();
}
static void check(int status, const char* where) {
    if (status < 0) { char detail[AV_ERROR_MAX_STRING_SIZE]; av_strerror(status, detail, sizeof(detail)); throw std::runtime_error(std::string(where) + ": " + detail); }
}
static std::string gain(const nlohmann::json& clip) {
    double base = std::clamp(clip.value("volumeDb", 0.0), -60.0, 12.0);
    std::vector<std::pair<double,double>> points;
    for (const auto& item : clip.value("volumeKeyframes", nlohmann::json::array()))
        if (item.is_object() && item.contains("time") && item.contains("value"))
            points.emplace_back(std::max(0.0, item.at("time").get<double>()), std::clamp(item.at("value").get<double>(), -60.0, 12.0));
    std::stable_sort(points.begin(), points.end());
    if (points.empty()) return "pow(10," + num(base) + "/20)";
    std::string expression = "pow(10," + num(points.back().second) + "/20)";
    for (int i = static_cast<int>(points.size()) - 2; i >= 0; --i) {
        const auto [t0, db0] = points[i]; const auto [t1, db1] = points[i+1];
        if (t1 <= t0) continue;
        expression = "if(lt(t," + num(t1) + "),pow(10,(" + num(db0) + "+(" + num(db1-db0) + ")*(t-" + num(t0) + ")/" + num(t1-t0) + ")/20)," + expression + ")";
    }
    if (points.front().first > 0) expression = "if(lt(t," + num(points.front().first) + "),pow(10," + num(points.front().second) + "/20)," + expression + ")";
    return expression;
}

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    if (argc != 3) { std::cerr << "Usage: timeline_audio_probe <manifest.json> <output.wav|m4a|aac|mp3|opus>\n"; return 2; }
    AVFilterGraph* graph = nullptr; AVFormatContext* output = nullptr; AVCodecContext* encoder = nullptr;
    AVFilterInOut *inputs = nullptr, *outputs = nullptr; AVFrame* frame = nullptr; AVPacket* packet = nullptr;
    bool success = false, output_opened = false;
    try {
        std::ifstream file(std::filesystem::path(argv[1]), std::ios::binary);
        if (!file) throw std::runtime_error("Cannot open manifest");
        const auto task = nlohmann::json::parse(file);
        const auto output_path = std::filesystem::path(argv[2]);
        const auto extension = output_path.extension().u8string();
        const bool aac = extension == ".m4a" || extension == ".aac";
        const bool opus = extension == ".opus", mp3 = extension == ".mp3", wav = extension == ".wav";
        if (!aac && !opus && !mp3 && !wav) throw std::runtime_error("Unsupported audio format");
        const char* sample_format = (aac || mp3) ? "fltp" : opus ? "flt" : "s16";
        const double start = task.at("timeline_start").get<double>(), end = task.at("timeline_end").get<double>();
        if (task.at("version") != 1 || !std::isfinite(start) || !std::isfinite(end) || end <= start) throw std::runtime_error("Invalid manifest");
        const double duration = end - start;
        std::vector<const nlohmann::json*> clips;
        std::vector<std::string> muted;
        for (const auto& track : task.value("tracks", nlohmann::json::array()))
            if (track.value("type", "") == "audio" && track.value("muted", false)) muted.push_back(track.value("id", ""));
        for (const auto& clip : task.at("clips"))
            if (clip.value("type", "") == "audio" && std::find(muted.begin(), muted.end(), clip.value("trackId", "audio-1")) == muted.end()) clips.push_back(&clip);
        std::vector<double> input_offsets;
        for (const auto* clip : clips) {
            AVFormatContext* media = nullptr;
            const auto path = clip->at("source").get<std::string>();
            int status = avformat_open_input(&media, path.c_str(), nullptr, nullptr);
            if (status >= 0) status = avformat_find_stream_info(media, nullptr);
            if (status >= 0) status = av_find_best_stream(media, AVMEDIA_TYPE_AUDIO, -1, -1, nullptr, 0);
            const double offset = media && media->start_time != AV_NOPTS_VALUE ? static_cast<double>(media->start_time) / AV_TIME_BASE : 0.0;
            avformat_close_input(&media); check(status, "Probe audio source");
            input_offsets.push_back(offset);
        }
        graph = avfilter_graph_alloc(); if (!graph) throw std::bad_alloc();
        graph->nb_threads = 1;
        std::ostringstream spec;
        spec << "anullsrc=r=48000:cl=stereo:d=" << num(duration) << "[silence];";
        for (size_t i = 0; i < clips.size(); ++i) {
            const auto& clip = *clips[i];
            const double offset = std::max(0.0, clip.value("timelineStart", 0.0) - start);
            const double length = clip.value("timelineDuration", clip.value("end", 0.0) - clip.value("start", 0.0));
            const double source_start = std::max(0.0, clip.value("start", 0.0));
            double speed = std::clamp(clip.value("speed", 1.0), 0.25, 4.0);
            if (!(length > 0) || !std::isfinite(length) || !std::isfinite(speed)) throw std::runtime_error("Invalid audio clip");
            spec << "[src" << i << "]atrim=start=" << num(source_start + input_offsets[i]) << ":duration=" << num(length * speed) << ",asetpts=PTS-STARTPTS";
            while (speed > 2.0) { spec << ",atempo=2"; speed /= 2; }
            while (speed < 0.5) { spec << ",atempo=0.5"; speed /= 0.5; }
            if (std::abs(speed - 1.0) > 1e-8) spec << ",atempo=" << num(speed);
            spec << ",apad=pad_dur=" << num(length) << ",atrim=duration=" << num(length)
                 << ",asetpts=PTS-STARTPTS,volume='" << gain(clip) << "':eval=frame"
                 << ",aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay="
                 << static_cast<long long>(std::llround(offset * 48000)) << "S:all=1[a" << i << "];";
        }
        spec << "[silence]"; for (size_t i=0;i<clips.size();++i) spec << "[a" << i << "]";
        spec << "amix=inputs=" << clips.size()+1 << ":duration=first:normalize=0,atrim=duration=" << num(duration)
             << ",aformat=sample_fmts=" << sample_format << ":sample_rates=48000:channel_layouts=stereo[out]";
        check(avfilter_graph_parse2(graph, spec.str().c_str(), &inputs, &outputs), "Parse audio graph");
        for (size_t i=0;i<clips.size();++i) {
            const std::string name = "src" + std::to_string(i);
            AVFilterInOut* port = inputs; while (port && name != port->name) port = port->next;
            if (!port) throw std::runtime_error("Missing audio graph input");
            AVFilterContext* source = avfilter_graph_alloc_filter(graph, avfilter_get_by_name("amovie"), name.c_str());
            if (!source) throw std::bad_alloc();
            const std::string path = clips[i]->at("source").get<std::string>();
            check(av_opt_set(source->priv, "filename", path.c_str(), 0), "Set audio source");
            // Seek near a late in-point instead of decoding the entire file
            // from its beginning for every timeline clip.
            const double in_point = std::max(0.0, clips[i]->value("start", 0.0));
            if (in_point > 2.0) check(av_opt_set_double(source->priv, "seek_point", in_point - 1.0, 0), "Set audio seek point");
            check(avfilter_init_str(source, nullptr), "Open audio source");
            check(avfilter_link(source, 0, port->filter_ctx, port->pad_idx), "Link audio source");
        }
        if (!outputs || outputs->next) throw std::runtime_error("Invalid audio graph output");
        AVFilterContext* sink = nullptr;
        check(avfilter_graph_create_filter(&sink, avfilter_get_by_name("abuffersink"), "sink", nullptr, nullptr, graph), "Create audio sink");
        check(avfilter_link(outputs->filter_ctx, outputs->pad_idx, sink, 0), "Link audio sink");
        check(avfilter_graph_config(graph, nullptr), "Configure audio graph");
        const auto path = output_path.u8string();
        const char* container = extension == ".m4a" ? "ipod" : extension == ".aac" ? "adts" : opus ? "opus" : mp3 ? "mp3" : "wav";
        check(avformat_alloc_output_context2(&output, nullptr, container, path.c_str()), "Create audio output");
        const AVCodec* codec = opus ? avcodec_find_encoder_by_name("libopus") : mp3 ? avcodec_find_encoder_by_name("libmp3lame") : avcodec_find_encoder(aac ? AV_CODEC_ID_AAC : AV_CODEC_ID_PCM_S16LE);
        if (!codec || !output) throw std::runtime_error("Audio encoder unavailable");
        encoder = avcodec_alloc_context3(codec); if (!encoder) throw std::bad_alloc();
        encoder->sample_fmt = (aac || mp3) ? AV_SAMPLE_FMT_FLTP : opus ? AV_SAMPLE_FMT_FLT : AV_SAMPLE_FMT_S16; encoder->sample_rate = 48000; encoder->time_base = AVRational{1,48000};
        if (!wav) encoder->bit_rate = 192000;
        if (output->oformat->flags & AVFMT_GLOBALHEADER) encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        av_channel_layout_default(&encoder->ch_layout, 2);
        check(avcodec_open2(encoder, codec, nullptr), "Open PCM encoder");
        if (encoder->frame_size > 0) av_buffersink_set_frame_size(sink, encoder->frame_size);
        AVStream* stream = avformat_new_stream(output, nullptr); if (!stream) throw std::bad_alloc();
        stream->time_base = encoder->time_base; check(avcodec_parameters_from_context(stream->codecpar, encoder), "Set audio stream");
        check(avio_open(&output->pb, path.c_str(), AVIO_FLAG_WRITE), "Open audio output");
        output_opened = true;
        check(avformat_write_header(output, nullptr), "Write audio header");
        frame = av_frame_alloc(); packet = av_packet_alloc(); if (!frame || !packet) throw std::bad_alloc();
        int64_t samples = 0;
        auto drain = [&]() { while (true) {
            int rc = avcodec_receive_packet(encoder, packet); if (rc == AVERROR(EAGAIN) || rc == AVERROR_EOF) break;
            check(rc, "Encode audio packet"); av_packet_rescale_ts(packet, encoder->time_base, stream->time_base); packet->stream_index = stream->index;
            rc = av_interleaved_write_frame(output, packet); av_packet_unref(packet); check(rc, "Write audio packet");
        }};
        while (true) {
            int rc = av_buffersink_get_frame(sink, frame); if (rc == AVERROR_EOF) break;
            check(rc, "Read mixed audio"); frame->pts = samples; samples += frame->nb_samples;
            rc = avcodec_send_frame(encoder, frame); av_frame_unref(frame); check(rc, "Submit audio frame"); drain();
        }
        check(avcodec_send_frame(encoder, nullptr), "Flush audio"); drain(); check(av_write_trailer(output), "Finish audio output");
        std::cout << "samples=" << samples << " sample_rate=48000 clips=" << clips.size() << '\n'; success = true;
    } catch (const std::exception& error) { std::cerr << error.what() << '\n'; }
    av_frame_free(&frame); av_packet_free(&packet); avcodec_free_context(&encoder);
    if (output && output->pb) avio_closep(&output->pb); avformat_free_context(output);
    avfilter_inout_free(&inputs); avfilter_inout_free(&outputs); avfilter_graph_free(&graph);
    if (!success && output_opened) { std::error_code ignored; std::filesystem::remove(std::filesystem::path(argv[2]), ignored); }
    return success ? 0 : 1;
}
