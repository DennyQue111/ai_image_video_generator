#pragma once
#include <cmath>
#include <stdexcept>
extern "C" {
#include <libavcodec/codec_par.h>
#include <libavcodec/packet.h>
#include <libavutil/display.h>
}

class UnsupportedNativeFeature : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

inline int media_rotation(const AVCodecParameters* parameters) {
    const AVRational aspect = parameters->sample_aspect_ratio;
    if (aspect.num > 0 && aspect.den > 0 && av_cmp_q(aspect, AVRational{1, 1}) != 0)
        throw UnsupportedNativeFeature("Non-square pixel aspect ratios are not supported");
    const auto* side = av_packet_side_data_get(parameters->coded_side_data, parameters->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX);
    if (!side || side->size < 9 * sizeof(int32_t)) return 0;
    const auto* matrix = reinterpret_cast<const int32_t*>(side->data);
    const double angle = av_display_rotation_get(matrix);
    if (!std::isfinite(angle)) throw UnsupportedNativeFeature("Unsupported singular display matrix");
    const double determinant = static_cast<double>(matrix[0]) * matrix[4] - static_cast<double>(matrix[1]) * matrix[3];
    if (determinant < 0) throw UnsupportedNativeFeature("Mirrored display matrices are not supported");
    int rotation = static_cast<int>(std::lround(angle / 90.0)) * 90;
    if (std::abs(angle - rotation) > 0.25) throw UnsupportedNativeFeature("Non-right-angle display rotation is not supported");
    if (rotation == -180) rotation = 180;
    return rotation;
}
