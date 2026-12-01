#pragma once
#include <cmath>
#include <limits>
#include "monitor_text_fold.h"

namespace ymcc::monitorunits {
inline double watts(const MonitorFoldedText& unit, double value) {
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
