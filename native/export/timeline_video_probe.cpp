#define __STDC_CONSTANT_MACROS
#include "timeline_video_source.hpp"
#include "timeline_video_filter.hpp"
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/imgutils.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>
}

// Render the video stream for a timeline; audio is rendered by a separate worker.
#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    if (argc != 3) { std::cerr << "Usage: timeline_video_probe <manifest> <output.mp4>\n"; return 2; }
    AVFormatContext* output = nullptr;
    AVCodecContext* encoder = nullptr;
    AVFrame* canvas = nullptr;
    AVPacket* packet = nullptr;
    SwsContext* scaler = nullptr;
    int result = 0;
    try {
        std::ifstream input(std::filesystem::path(argv[1]), std::ios::binary);
        if (!input) throw std::runtime_error("Cannot open manifest");
        const auto task = nlohmann::json::parse(input);
        if (task.at("version") != 1 || task.at("mode") != "video") throw std::runtime_error("Unsupported manifest");
        const double fps = task.at("frame_rate").get<double>();
        const double start = task.at("timeline_start").get<double>();
        const double end = task.at("timeline_end").get<double>();
        if (!(fps >= 1 && fps <= 120 && end > start)) throw std::runtime_error("Invalid timeline");
        for (const auto& clip : task.at("clips")) {
            if (clip.value("type", "") == "audio")
                throw std::runtime_error("Audio is not supported by this video-only prototype");
        }
        int width = 1920, height = 1080;
        const std::string resolution = task.value("resolution", "source");
        if (resolution == "1080p" || resolution == "720p" || resolution == "480p") {
            height = std::stoi(resolution); width = static_cast<int>(std::round(height * 16.0 / 9.0 / 2.0)) * 2;
        } else if (resolution == "source") {
            for (const auto& clip : task.at("clips")) {
                if (clip.value("type", "") != "video" && clip.value("type", "") != "image") continue;
                AVFormatContext* media = nullptr;
                const auto source_path = clip.at("source").get<std::string>();
                int status = avformat_open_input(&media, source_path.c_str(), nullptr, nullptr);
                if (status >= 0) status = avformat_find_stream_info(media, nullptr);
                if (status >= 0) status = av_find_best_stream(media, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
                if (status >= 0) {
                    const auto* parameters = media->streams[status]->codecpar;
                    const bool sideways = std::abs(media_rotation(parameters)) == 90;
                    const int source_width = sideways ? parameters->height : parameters->width;
                    const int source_height = sideways ? parameters->width : parameters->height;
                    if (source_width <= 0 || source_height <= 0) throw std::runtime_error("Invalid source resolution");
                    const double fit = std::min({1.0, 1920.0 / source_width, 1080.0 / source_height});
                    width = std::max(2, static_cast<int>(source_width * fit) & ~1);
                    height = std::max(2, static_cast<int>(source_height * fit) & ~1);
                }
                avformat_close_input(&media);
                if (status < 0) throw std::runtime_error("Cannot determine source resolution");
                break;
            }
        } else throw std::runtime_error("Unsupported output resolution");
        TimelineVideoSource source(task);
        std::map<int, std::unique_ptr<TimelineVideoFilter>> filters;
        int last_filtered_clip = -1;
        const AVRational rate = av_d2q(fps, 100000);
        const auto output_path = std::filesystem::path(argv[2]).u8string();
        result = avformat_alloc_output_context2(&output, nullptr, nullptr, output_path.c_str());
        const bool webm = std::filesystem::path(argv[2]).extension().u8string() == ".webm";
        const AVCodec* codec = avcodec_find_encoder_by_name(webm ? "libvpx-vp9" : "libx264");
        if (result < 0 || !output || !codec) throw std::runtime_error("Cannot initialize output codec");
        encoder = avcodec_alloc_context3(codec); canvas = av_frame_alloc(); packet = av_packet_alloc();
        if (!encoder || !canvas || !packet) throw std::bad_alloc();
        encoder->width = width; encoder->height = height; encoder->pix_fmt = AV_PIX_FMT_YUV420P;
        encoder->time_base = av_inv_q(rate); encoder->framerate = rate; encoder->gop_size = 48;
        const auto quality = task.value("quality", "high");
        const char* crf = quality == "low" ? "28" : quality == "medium" ? "23" : "18";
        if (av_opt_set(encoder->priv_data, "crf", crf, 0) < 0) throw std::runtime_error("Cannot set output quality");
        if (webm) encoder->bit_rate = 0;
        if (output->oformat->flags & AVFMT_GLOBALHEADER) encoder->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
        if ((result = avcodec_open2(encoder, codec, nullptr)) < 0) throw std::runtime_error("Cannot open encoder");
        AVStream* stream = avformat_new_stream(output, nullptr);
        if (!stream) throw std::bad_alloc();
        stream->time_base = encoder->time_base;
        if ((result = avcodec_parameters_from_context(stream->codecpar, encoder)) < 0) throw std::runtime_error("Cannot set stream parameters");
        if (!(output->oformat->flags & AVFMT_NOFILE) && (result = avio_open(&output->pb, output_path.c_str(), AVIO_FLAG_WRITE)) < 0) throw std::runtime_error("Cannot open output");
        if ((result = avformat_write_header(output, nullptr)) < 0) throw std::runtime_error("Cannot write header");
        canvas->format = encoder->pix_fmt; canvas->width = encoder->width; canvas->height = encoder->height;
        if ((result = av_frame_get_buffer(canvas, 0)) < 0) throw std::runtime_error("Cannot allocate frame");
        auto drain = [&]() {
            while (true) {
                int status = avcodec_receive_packet(encoder, packet);
                if (status == AVERROR(EAGAIN) || status == AVERROR_EOF) return 0;
                if (status < 0) return status;
                if (packet->duration <= 0) packet->duration = 1;
                av_packet_rescale_ts(packet, encoder->time_base, stream->time_base); packet->stream_index = stream->index;
                status = av_interleaved_write_frame(output, packet); av_packet_unref(packet);
                if (status < 0) return status;
            }
        };
        const int64_t count = static_cast<int64_t>(std::ceil((end - start) * fps - 1e-9));
        for (int64_t i = 0; i < count; ++i) {
            AVFrame* original = nullptr;
            int clip_index = -1, rotation_metadata = 0;
            result = source.frame_at(start + i / fps, &original, &clip_index, &rotation_metadata);
            if (result < 0) throw std::runtime_error("Cannot read timeline frame");
            if ((result = av_frame_make_writable(canvas)) < 0) { av_frame_free(&original); throw std::runtime_error("Cannot prepare frame"); }
            const ptrdiff_t strides[4] = {canvas->linesize[0], canvas->linesize[1], canvas->linesize[2], canvas->linesize[3]};
            if ((result = av_image_fill_black(canvas->data, strides, encoder->pix_fmt, AVCOL_RANGE_MPEG, encoder->width, encoder->height)) < 0) {
                av_frame_free(&original);
                throw std::runtime_error("Cannot clear frame");
            }
            if (original && (rotation_metadata != 0 || !task.at("clips").at(clip_index).value("motion", nlohmann::json::object()).empty() ||
                             !task.at("clips").at(clip_index).value("grade", nlohmann::json::object()).empty())) {
                using FramePtr = std::unique_ptr<AVFrame, void(*)(AVFrame*)>;
                FramePtr owned(original, [](AVFrame* frame) { av_frame_free(&frame); });
                FramePtr filtered(av_frame_alloc(), [](AVFrame* frame) { av_frame_free(&frame); });
                if (!filtered) throw std::bad_alloc();
                if (clip_index != last_filtered_clip) { filters.clear(); last_filtered_clip = clip_index; }
                auto& filter = filters[clip_index];
                if (!filter) filter = std::make_unique<TimelineVideoFilter>(task.at("clips").at(clip_index), original, width, height, rotation_metadata);
                filter->apply(original, filtered.get());
                if ((result = av_frame_copy(canvas, filtered.get())) < 0) throw std::runtime_error("Cannot copy filtered frame");
            } else if (original) {
                const double factor = std::min(static_cast<double>(width) / original->width, static_cast<double>(height) / original->height);
                const int scaled_width = std::max(2, static_cast<int>(original->width * factor) & ~1);
                const int scaled_height = std::max(2, static_cast<int>(original->height * factor) & ~1);
                const int x = ((width - scaled_width) / 2) & ~1, y = ((height - scaled_height) / 2) & ~1;
                uint8_t* planes[4] = {canvas->data[0] + y * canvas->linesize[0] + x,
                    canvas->data[1] + (y / 2) * canvas->linesize[1] + x / 2,
                    canvas->data[2] + (y / 2) * canvas->linesize[2] + x / 2, nullptr};
                scaler = sws_getCachedContext(scaler, original->width, original->height, static_cast<AVPixelFormat>(original->format), scaled_width, scaled_height, encoder->pix_fmt, SWS_BILINEAR, nullptr, nullptr, nullptr);
                if (!scaler) { av_frame_free(&original); throw std::bad_alloc(); }
                result = sws_scale(scaler, original->data, original->linesize, 0, original->height, planes, canvas->linesize);
                av_frame_free(&original);
                if (result <= 0) throw std::runtime_error("Cannot convert frame");
            }
            canvas->pts = i;
            if ((result = avcodec_send_frame(encoder, canvas)) < 0 || (result = drain()) < 0) throw std::runtime_error("Cannot encode frame");
        }
        if ((result = avcodec_send_frame(encoder, nullptr)) < 0 || (result = drain()) < 0 || (result = av_write_trailer(output)) < 0) throw std::runtime_error("Cannot finish output");
        std::cout << "frames=" << count << '\n';
    } catch (const UnsupportedNativeFeature& error) { std::cerr << error.what() << '\n'; result = -3; }
      catch (const std::exception& error) { std::cerr << error.what() << '\n'; result = -1; }
    sws_freeContext(scaler); av_frame_free(&canvas); av_packet_free(&packet); avcodec_free_context(&encoder);
    if (output && output->pb && !(output->oformat->flags & AVFMT_NOFILE)) avio_closep(&output->pb);
    avformat_free_context(output);
    return result == -3 ? 3 : result < 0 ? 1 : 0;
}
