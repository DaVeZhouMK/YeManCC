#pragma once
#include <cmath>
#include <cstdint>
#include <limits>
#include "monitor_text_fold.h"

namespace ymcc::monitorunits {
constexpr std::uint32_t power = 5;
inline double watts(const MonitorFoldedText& unit, double value, std::uint32_t type = 0) {
    if (type != 0 && type != power) return std::numeric_limits<double>::quiet_NaN();
    if (unit == "w" || unit == "watt" || unit == "watts") return value;
    if (unit.bytes() == "mW" || unit == "milliwatt" || unit == "milliwatts") return value / 1000.;
    return std::numeric_limits<double>::quiet_NaN();
}
inline double clockMHz(const MonitorFoldedText& unit, double value) {
    if (unit == "mhz" && unit.bytes() != "mHz") return value;
    if (unit == "ghz") return value * 1000.;
    if (unit == "khz") return value / 1000.;
    return std::numeric_limits<double>::quiet_NaN();
}
}
