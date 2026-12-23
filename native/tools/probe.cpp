#include <cstdio>

extern "C" {
#include <libavcodec/avcodec.h>
#include <libavfilter/avfilter.h>
#include <libavformat/avformat.h>
}

int main() {
    std::printf("libavformat=%u libavfilter=%u libavcodec=%u\n",
                avformat_version(), avfilter_version(), avcodec_version());
    return 0;
}
