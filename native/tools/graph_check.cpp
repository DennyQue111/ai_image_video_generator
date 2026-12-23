#define __STDC_CONSTANT_MACROS
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>

extern "C" {
#include <libavfilter/avfilter.h>
#include <libavutil/error.h>
}

int main(int argc, char** argv) {
    if (argc != 2) {
        std::cerr << "Usage: graph_check <graph-file>\n";
        return 2;
    }
    std::ifstream input(argv[1], std::ios::binary);
    if (!input) {
        std::cerr << "Cannot open graph file\n";
        return 2;
    }
    const std::string graph_text((std::istreambuf_iterator<char>(input)), {});
    AVFilterGraph* graph = avfilter_graph_alloc();
    if (!graph) return 2;
    AVFilterInOut* inputs = nullptr;
    AVFilterInOut* outputs = nullptr;
    const int result = avfilter_graph_parse2(graph, graph_text.c_str(), &inputs, &outputs);
    if (result < 0) {
        char error[AV_ERROR_MAX_STRING_SIZE];
        av_strerror(result, error, sizeof(error));
        std::cerr << error << '\n';
    } else {
        int input_count = 0, output_count = 0;
        for (auto* item = inputs; item; item = item->next) ++input_count;
        for (auto* item = outputs; item; item = item->next) ++output_count;
        std::cout << "inputs=" << input_count << " outputs=" << output_count << '\n';
    }
    avfilter_inout_free(&inputs);
    avfilter_inout_free(&outputs);
    avfilter_graph_free(&graph);
    return result < 0 ? 1 : 0;
}
