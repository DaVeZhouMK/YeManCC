#pragma once
#include <algorithm>
#include <cmath>

namespace ymcc::customtouch {
template<class Ink>
inline void drawStickArtwork(int width, int height, Ink&& ink) {
    const int side = (std::min)(width, height);
    const double cx = width * .5, cy = height * .5, radius = side * 73 / 150.0;
    // Half-pixel coordinates are symmetric even for odd or rectangular images.
    for (int y = 0; y <= (height - 1) / 2; ++y) {
        for (int x = 0; x <= (width - 1) / 2; ++x) {
            const auto alpha = static_cast<unsigned>(std::lround(std::clamp(
                1.0 - std::abs(std::hypot(x + .5 - cx, y + .5 - cy) - radius), 0.0, 1.0) * 255));
            if (!alpha) continue;
            const int right = width - 1 - x, bottom = height - 1 - y;
            ink(x, y, alpha);
            if (right != x) ink(right, y, alpha);
            if (bottom != y) {
                ink(x, bottom, alpha);
                if (right != x) ink(right, bottom, alpha);
            }
        }
    }
    const int inset = (std::max)(1, static_cast<int>(std::lround(side * 17 / 150.0)));
    const auto cross = [&](int x, int y) {
        const auto ring = static_cast<unsigned>(std::lround(std::clamp(
            1.0 - std::abs(std::hypot(x + .5 - cx, y + .5 - cy) - radius), 0.0, 1.0) * 255));
        ink(x, y, (std::max)(ring, 127u));
    };
    for (int y = inset; y < height - inset; ++y) cross(width / 2, y);
    for (int x = inset; x < width - inset; ++x) cross(x, height / 2);
}
}
