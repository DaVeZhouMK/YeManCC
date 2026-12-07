#pragma once
#include <cmath>
#include <cstdint>
#include <string_view>

namespace ymcc::monitortemperature {
// Reading kind in the HWiNFO SM2 header, independent of the display language.
constexpr std::uint32_t untyped = 0, temperature = 1;
enum class Unit { Unknown, Celsius, Fahrenheit };

enum class CpuReading { None, Excluded, DieAverage, Package, Control };

template<class Text>
inline CpuReading cpuReading(const Text& label) {
    if(label=="cpu package")return CpuReading::Package;
    if(label=="cpu die (average)")return CpuReading::DieAverage;
    constexpr auto missing=std::string_view::npos;
    if(label.find("cpu")==missing||(label.find("tctl")==missing&&label.find("tdie")==missing))return CpuReading::None;
    if(label.find("power")!=missing||label.find("voltage")!=missing||label.find("rpm")!=missing||
       label.find("current")!=missing||label.find("ccd")!=missing||label.find("core")!=missing)
        return CpuReading::Excluded;
    return CpuReading::Control;
}

inline Unit explicitUnit(std::string_view unit) {
    // Compare multibyte symbols before checking ASCII suffixes: Big5 trail
    // bytes may look like ASCII letters, but must not be case-folded.
    if (unit == "\xe2\x84\x83" || unit == "\xa1\xe6" || unit == "\xa2\x4a" ||
        unit == "\x81\x8e" || unit == "\xa1\xc9")
        return Unit::Celsius;
    if (unit == "\xe2\x84\x89" || unit == "\xa8\x48" || unit == "\xa2\x4b" || unit == "\xa2\xb5")
        return Unit::Fahrenheit;
    if (!unit.empty()) {
        const char suffix = unit.back();
        unit.remove_suffix(1);
        if (unit.empty() || unit == "\xc2\xb0" || unit == "\xb0" || unit == "\xa1\xe3" ||
            unit == "\xa2\x58" || unit == "\x81\x8b" || unit == "\xa1\xc6") {
            if (suffix == 'C' || suffix == 'c') return Unit::Celsius;
            if (suffix == 'F' || suffix == 'f') return Unit::Fahrenheit;
        }
    }
    return Unit::Unknown;
}

inline Unit sourceUnit(std::uint32_t type, std::string_view unit) {
    if (type != temperature && type != untyped) return Unit::Unknown;
    if (const auto explicitValue = explicitUnit(unit); explicitValue != Unit::Unknown) return explicitValue;
    // Only a typed temperature can survive an absent or unrecognized display unit.
    return type == temperature ? Unit::Celsius : Unit::Unknown;
}

// The v2 UTF-8 unit field must not accept any legacy code-page aliases.
inline bool knownUtf8Unit(std::string_view unit) {
    return unit=="C"||unit=="c"||unit=="F"||unit=="f"||unit=="\xc2\xb0" "C"||unit=="\xc2\xb0" "c"||
           unit=="\xc2\xb0" "F"||unit=="\xc2\xb0" "f"||unit=="\xe2\x84\x83"||unit=="\xe2\x84\x89";
}

inline double celsius(Unit unit, double value) {
    if (unit == Unit::Unknown || !std::isfinite(value)) return -1.0;
    if (unit == Unit::Fahrenheit) value = (value - 32.0) * (5.0 / 9.0);
    return value >= 0.0 && value <= 150.0 ? value : -1.0;
}
}
