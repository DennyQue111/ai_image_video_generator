#pragma once
#include "timeline_index.hpp"
#include "video_reader.hpp"
#include <map>
#include <memory>

// Supplies the active timeline frame to a renderer. A null frame represents
// a black timeline gap. Effects and audio are handled by later pipeline stages.
class TimelineVideoSource {
public:
    explicit TimelineVideoSource(const nlohmann::json& task) : task_(task), index_(task_) {}

    int frame_at(double timeline_time, AVFrame** frame, int* clip_index = nullptr, int* rotation = nullptr) {
        if (!frame) return AVERROR(EINVAL);
        *frame = nullptr;
        const int active = index_.video_at(timeline_time);
        if (clip_index) *clip_index = active;
        if (active < 0) return 0;
        const auto& clip = task_.at("clips").at(active);
        const std::string path = clip.at("source").get<std::string>();
        auto found = readers_.find(path);
        if (found == readers_.end()) {
            // Bound open decoders for long projects with many distinct files.
            if (readers_.size() >= 8) {
                const auto oldest = std::min_element(readers_.begin(), readers_.end(), [](const auto& a, const auto& b) { return a.second.age < b.second.age; });
                readers_.erase(oldest);
            }
            auto reader = std::make_unique<VideoReader>();
            const int status = reader->open(path.c_str());
            if (status < 0) return status;
            found = readers_.emplace(path, Reader{std::move(reader), 0}).first;
        }
        found->second.age = ++clock_;
        if (rotation) *rotation = found->second.reader->rotation();
        const double source_time = clip.at("type") == "image" ? 0.0 : timeline_source_time(clip, timeline_time);
        return found->second.reader->frame_at(source_time, frame);
    }
private:
    nlohmann::json task_;
    TimelineIndex index_;
    struct Reader { std::unique_ptr<VideoReader> reader; uint64_t age; };
    std::map<std::string, Reader> readers_;
    uint64_t clock_ = 0;
};
