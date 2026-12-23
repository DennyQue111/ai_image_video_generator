#define __STDC_CONSTANT_MACROS
#include "timeline_index.hpp"
#include "video_reader.hpp"
#include <filesystem>
#include <fstream>
#include <iostream>

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    if (argc != 3) { std::cerr << "Usage: timeline_frame_probe <manifest> <time>\n"; return 2; }
    try {
        std::ifstream file(std::filesystem::path(argv[1]), std::ios::binary);
        if (!file) throw std::runtime_error("Cannot open manifest");
        const auto task = nlohmann::json::parse(file);
#ifdef _WIN32
        const double time = std::stod(std::wstring(argv[2]));
#else
        const double time = std::stod(std::string(argv[2]));
#endif
        TimelineIndex index(task);
        const int active = index.video_at(time);
        if (active < 0) { std::cout << "black\n"; return 0; }
        const auto& clip = task.at("clips").at(active);
        const bool image = clip.at("type") == "image";
        VideoReader reader;
        int result = reader.open(clip.at("source").get<std::string>().c_str());
        AVFrame* frame = nullptr;
        if (result >= 0) result = reader.frame_at(image ? 0.0 : timeline_source_time(clip, time), &frame);
        if (result < 0) { char error[AV_ERROR_MAX_STRING_SIZE]; av_strerror(result, error, sizeof(error)); throw std::runtime_error(error); }
        std::cout << "clip=" << active << " width=" << frame->width << " height=" << frame->height << " pts=" << frame->best_effort_timestamp << '\n';
        av_frame_free(&frame);
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n'; return 1;
    }
}
