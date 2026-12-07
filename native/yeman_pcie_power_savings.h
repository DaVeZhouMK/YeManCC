#pragma once
#include "sleep_wake_password.h"

namespace ymcc::yeman_pcie_power_savings {
inline constexpr DWORD DefaultLevel = 2;
inline constexpr GUID Subgroup = {0x501a4d13, 0x42af, 0x4429, {0x9f, 0xd1, 0xa8, 0x21, 0x8c, 0x26, 0x8e, 0x20}};
inline constexpr GUID Setting = {0xee12f906, 0xd277, 0x404b, {0xb6, 0xda, 0xe5, 0xfa, 0x1a, 0x57, 0x6d, 0xf5}};
inline std::mutex transactionMutex;

struct WindowsPowerApi : sleep_wake_password::WindowsPowerApi {
    using sleep_wake_password::WindowsPowerApi::WindowsPowerApi;
    DWORD read(bool ac, DWORD& value) {
        return ac ? PowerReadACValueIndex(nullptr, &sleep_wake_password::Scheme, &Subgroup, &Setting, &value)
                  : PowerReadDCValueIndex(nullptr, &sleep_wake_password::Scheme, &Subgroup, &Setting, &value);
    }
    DWORD write(bool ac, DWORD value) {
        return ac ? PowerWriteACValueIndex(nullptr, &sleep_wake_password::Scheme, &Subgroup, &Setting, value)
                  : PowerWriteDCValueIndex(nullptr, &sleep_wake_password::Scheme, &Subgroup, &Setting, value);
    }
};

template<class Api>
auto apply(Api& api, DWORD level, bool explicitChange, const std::function<bool()>& current = {}) {
    return sleep_wake_password::applyIndex(api, level, 2, explicitChange, current);
}
} // namespace ymcc::yeman_pcie_power_savings
