#pragma once
#include <algorithm>
#include <cmath>
#include <sstream>
#include <stdexcept>
#include <nlohmann/json.hpp>
extern "C" {
#include <libavfilter/avfilter.h>
#include <libavfilter/buffersink.h>
#include <libavfilter/buffersrc.h>
}

// Per-clip spatial and color filters, driven one frame at a time.
class TimelineVideoFilter {
public:
    TimelineVideoFilter(const nlohmann::json& clip, const AVFrame* frame, int width, int height, int rotation_metadata) {
        graph_ = avfilter_graph_alloc(); if (!graph_) throw std::bad_alloc();
        graph_->nb_threads = 1;
        try {
            auto grade = clip.value("grade", nlohmann::json::object());
            auto motion = clip.value("motion", nlohmann::json::object());
            if (!grade.is_object()) grade = nlohmann::json::object();
            if (!motion.is_object()) motion = nlohmann::json::object();
            const double brightness = std::clamp(grade.value("brightness", 100.0) / 100.0, 0.0, 2.0);
            const double contrast = std::clamp(grade.value("contrast", 100.0) / 100.0, 0.0, 2.0);
            const double saturation = std::clamp(grade.value("saturation", 100.0) / 100.0, 0.0, 2.0);
            const double warmth = std::clamp(grade.value("warmth", 0.0) / 100.0, -.2, .2);
            const double hue = std::clamp(grade.value("hue", 0.0), -30.0, 30.0);
            const double scale = std::clamp(motion.value("scale", 100.0), 10.0, 300.0) / 100;
            const double rotation = std::clamp(motion.value("rotation", 0.0), -180.0, 180.0) * 3.141592653589793 / 180;
            const int x = static_cast<int>(std::round(std::clamp(motion.value("x", 0.0), -100.0, 100.0) * width / 100));
            const int y = static_cast<int>(std::round(std::clamp(motion.value("y", 0.0), -100.0, 100.0) * height / 100));
            std::ostringstream args, spec;
            args << "video_size=" << frame->width << "x" << frame->height << ":pix_fmt=" << frame->format << ":time_base=1/1000000:pixel_aspect=1/1";
            check(avfilter_graph_create_filter(&source_, avfilter_get_by_name("buffer"), "source", args.str().c_str(), nullptr, graph_));
            check(avfilter_graph_create_filter(&sink_, avfilter_get_by_name("buffersink"), "sink", nullptr, nullptr, graph_));
            spec << "[in]";
            if (rotation_metadata == 90) spec << "transpose=cclock,";
            else if (rotation_metadata == -90) spec << "transpose=clock,";
            else if (rotation_metadata == 180) spec << "hflip,vflip,";
            spec << "lutrgb=r='val*" << brightness << "':g='val*" << brightness << "':b='val*" << brightness
                 << "',eq=contrast=" << contrast << ":saturation=" << saturation << ",hue=h=" << hue;
            if (warmth) spec << ",colorchannelmixer=rr=" << 1+warmth << ":bb=" << 1-warmth;
            spec << ",scale=" << width << ":" << height << ":force_original_aspect_ratio=decrease:force_divisible_by=2"
                 << ",pad=" << width << ":" << height << ":(ow-iw)/2:(oh-ih)/2:color=black,setsar=1"
                 << ",scale=" << width * scale << ":" << height * scale << ":flags=lanczos"
                 << ",rotate=" << rotation << ":ow=" << width << ":oh=" << height << ":c=black"
                 << ",pad=" << width + 2*std::abs(x) << ":" << height + 2*std::abs(y) << ":" << std::abs(x) << ":" << std::abs(y) << ":black"
                 << ",crop=" << width << ":" << height << ":" << std::abs(x)-x << ":" << std::abs(y)-y << ",format=yuv420p[out]";
            AVFilterInOut *inputs = nullptr, *outputs = nullptr;
            int status = avfilter_graph_parse2(graph_, spec.str().c_str(), &inputs, &outputs);
            if (status >= 0 && inputs && !inputs->next && outputs && !outputs->next) status = avfilter_link(source_, 0, inputs->filter_ctx, inputs->pad_idx);
            else if (status >= 0) status = AVERROR(EINVAL);
            if (status >= 0) status = avfilter_link(outputs->filter_ctx, outputs->pad_idx, sink_, 0);
            avfilter_inout_free(&inputs); avfilter_inout_free(&outputs); check(status);
            check(avfilter_graph_config(graph_, nullptr));
        } catch (...) { avfilter_graph_free(&graph_); throw; }
    }
    TimelineVideoFilter(const TimelineVideoFilter&) = delete;
    ~TimelineVideoFilter() { avfilter_graph_free(&graph_); }
    void apply(AVFrame* input, AVFrame* output) {
        input->pts = pts_++;
        check(av_buffersrc_add_frame_flags(source_, input, AV_BUFFERSRC_FLAG_KEEP_REF));
        check(av_buffersink_get_frame(sink_, output));
    }
private:
    static void check(int status) {
        if (status < 0) { char detail[AV_ERROR_MAX_STRING_SIZE]; av_strerror(status, detail, sizeof(detail)); throw std::runtime_error(std::string("Video filter: ") + detail); }
    }
    AVFilterGraph* graph_ = nullptr;
    AVFilterContext *source_ = nullptr, *sink_ = nullptr;
    int64_t pts_ = 0;
};
