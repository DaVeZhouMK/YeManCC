#pragma once
#include <string>
#include <string_view>

namespace custom_steam_library {
// Repair the unambiguous Latin-1 two-byte patterns seen in legacy PE titles.
// Do not transcode the whole string or interpret arbitrary HTML entities.
inline std::wstring repairLegacyTitleText(std::wstring_view input) {
    std::wstring result;
    result.reserve(input.size());
    for (size_t i = 0; i < input.size(); ++i) {
        const auto ch = input[i];
        if ((ch == 0xC2 || ch == 0xC3) && i + 1 < input.size() && input[i + 1] >= 0xA0 && input[i + 1] <= 0xBF) {
            const auto decoded = ((ch & 0x1F) << 6) | (input[++i] & 0x3F);
            // Do not introduce characters that could be decoded again.
            if (decoded != 0xC2 && decoded != 0xC3) {
                result += decoded == 0xA0 ? L' ' : static_cast<wchar_t>(decoded);
                continue;
            }
            --i;
        }
        result += ch;
    }
    for (;;) {
        const auto last = result.find_last_not_of(L" \t\r\n\u00A0");
        result.resize(last == std::wstring::npos ? 0 : last + 1);
        bool removed = false;
        for (std::wstring_view suffix : {L"&#x20;", L"&#X20;", L"&#32;", L"&#160;", L"&nbsp;"}) {
            if (result.ends_with(suffix)) { result.resize(result.size() - suffix.size()); removed = true; break; }
        }
        if (!removed) return result;
    }
}
} // namespace custom_steam_library
