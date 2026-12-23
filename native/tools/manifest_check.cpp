#include <fstream>
#include <filesystem>
#include <iostream>
#include <string>
#include <nlohmann/json.hpp>
extern "C" {
#include <libavformat/avformat.h>
}

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    if (argc != 2 && argc != 3) { std::cerr << "Usage: manifest_check <manifest.json> [--probe-media]\n"; return 2; }
#ifdef _WIN32
    const bool probe_media = argc == 3 && std::wstring(argv[2]) == L"--probe-media";
#else
    const bool probe_media = argc == 3 && std::string(argv[2]) == "--probe-media";
#endif
    if (argc == 3 && !probe_media) { std::cerr << "Unknown option\n"; return 2; }
    try {
        std::ifstream file(std::filesystem::path(argv[1]), std::ios::binary);
        if (!file) throw std::runtime_error("Cannot open manifest");
        const auto task = nlohmann::json::parse(file);
        if (task.at("version").get<int>() != 1) throw std::runtime_error("Unsupported manifest version");
        const std::string mode = task.at("mode").get<std::string>();
        if (mode != "video" && mode != "audio") throw std::runtime_error("Unsupported mode");
        const double fps = task.at("frame_rate").get<double>();
        const double start = task.at("timeline_start").get<double>();
        const double end = task.at("timeline_end").get<double>();
        if (!(fps >= 1 && fps <= 120 && end > start)) throw std::runtime_error("Invalid timeline range");
        const auto& clips = task.at("clips");
        if (!clips.is_array() || clips.empty()) throw std::runtime_error("No clips");
        for (const auto& clip : clips) {
            const std::string type = clip.at("type").get<std::string>();
            if (type != "video" && type != "audio" && type != "image") throw std::runtime_error("Invalid clip type");
            const std::string source = clip.at("source").get<std::string>();
            if (source.empty()) throw std::runtime_error("Missing media source");
            if (probe_media) {
                AVFormatContext* media = nullptr;
                int status = avformat_open_input(&media, source.c_str(), nullptr, nullptr);
                if (status >= 0) status = avformat_find_stream_info(media, nullptr);
                if (status >= 0) status = av_find_best_stream(media, type == "audio" ? AVMEDIA_TYPE_AUDIO : AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
                avformat_close_input(&media);
                if (status < 0) throw std::runtime_error("Cannot read required media stream");
            }
        }
        std::cout << "version=1 mode=" << mode << " clips=" << clips.size() << " fps=" << fps << '\n';
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "Invalid manifest: " << error.what() << '\n';
        return 1;
    }
}
