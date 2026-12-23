#pragma once
#include <algorithm>
#include <cmath>
#include <limits>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

inline double timeline_source_time(const nlohmann::json& clip, double timeline_time) {
    const double start = clip.value("start", 0.0);
    const double position = clip.value("timelineStart", 0.0);
    const double raw_speed = clip.value("speed", 1.0);
    const double speed = raw_speed > 0 ? raw_speed : 1.0;
    double result = start + std::max(0.0, timeline_time - position) * speed;
    if (clip.contains("sourceDuration") && clip["sourceDuration"].is_number()) result = std::min(result, clip["sourceDuration"].get<double>());
    else if (clip.contains("end") && clip["end"].is_number()) result = std::min(result, clip["end"].get<double>());
    return result;
}

inline double timeline_volume_db(const nlohmann::json& clip, double timeline_time) {
    const double base = clip.value("volumeDb", 0.0);
    const auto raw = clip.value("volumeKeyframes", nlohmann::json::array());
    if (!raw.is_array() || raw.empty()) return base;
    std::vector<std::pair<double, double>> points;
    for (const auto& item : raw) if (item.is_object() && item.contains("time") && item.contains("value")) points.emplace_back(item.at("time").get<double>(), item.at("value").get<double>());
    if (points.empty()) return base;
    std::stable_sort(points.begin(), points.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    const double local = std::max(0.0, timeline_time - clip.value("timelineStart", 0.0));
    if (local <= points.front().first) return points.front().second;
    for (size_t i = 1; i < points.size(); ++i) if (local <= points[i].first) {
        const auto& left = points[i - 1]; const auto& right = points[i];
        const double ratio = (local - left.first) / std::max(0.000001, right.first - left.first);
        return left.second + (right.second - left.second) * ratio;
    }
    return points.back().second;
}

// Index the manifest using the same half-open frame ranges as timeline preview.
class TimelineIndex {
public:
    explicit TimelineIndex(const nlohmann::json& task) : fps_(task.at("frame_rate").get<double>()) {
        const auto tracks = task.value("tracks", nlohmann::json::array());
        int video_order = 0;
        for (const auto& track : tracks) {
            if (track.value("type", "") == "video") video_tracks_.push_back(track.value("id", ""));
            if (track.value("type", "") == "audio" && track.value("muted", false)) muted_audio_tracks_.push_back(track.value("id", ""));
        }
        const auto& clips = task.at("clips");
        for (size_t i = 0; i < clips.size(); ++i) {
            const auto& clip = clips[i];
            const double start = clip.value("timelineStart", 0.0);
            const double fallback = clip.value("end", 0.0) - clip.value("start", 0.0);
            const double duration = clip.value("timelineDuration", fallback);
            const std::string type = clip.at("type").get<std::string>();
            const std::string track = clip.value("trackId", type == "audio" ? "audio-1" : "video-1");
            if (type == "audio" && std::find(muted_audio_tracks_.begin(), muted_audio_tracks_.end(), track) != muted_audio_tracks_.end()) continue;
            auto found = std::find(video_tracks_.begin(), video_tracks_.end(), track);
            video_order = found == video_tracks_.end() ? std::numeric_limits<int>::max() : static_cast<int>(found - video_tracks_.begin());
            entries_.push_back({i, type == "audio", std::llround(start * fps_), std::llround((start + duration) * fps_), video_order, start, start + duration});
        }
    }
    int video_at(double time) const {
        const long long frame = std::llround(time * fps_);
        const Entry* best = nullptr;
        for (const auto& entry : entries_) if (!entry.audio && frame >= entry.start && frame < entry.end &&
            (!best || entry.track_order < best->track_order || (entry.track_order == best->track_order && entry.start_seconds > best->start_seconds))) best = &entry;
        return best ? static_cast<int>(best->index) : -1;
    }
    std::vector<size_t> audio_at(double time) const {
        std::vector<size_t> active;
        for (const auto& entry : entries_) if (entry.audio && time >= entry.start_seconds && time < entry.end_seconds) active.push_back(entry.index);
        return active;
    }
private:
    struct Entry { size_t index; bool audio; long long start, end; int track_order; double start_seconds, end_seconds; };
    double fps_;
    std::vector<std::string> video_tracks_;
    std::vector<std::string> muted_audio_tracks_;
    std::vector<Entry> entries_;
};
