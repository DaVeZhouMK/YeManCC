#pragma once
// 195 §4（R2）：传感器"名称/单位"的**惰性折叠视图**（产品与隔离 harness 同源引用）。
//
// 背景：`monitorReadHWiNFO` 每轮为每一行构造两个小写副本（`ascii_lower(label)` /
// `ascii_lower(unit)`）再做相等/子串比较 ⇒ 每行两次 `std::string` 构造（**注意：短串走
// SSO 内联存储，通常不产生堆分配**；单位串多为 1–3 字节，因此"省下 N 次构造"不等于
// "省下 N 次堆分配"）。本视图不再构造字符串，只在比较发生时做 ASCII 大小写不敏感
// 扫描——**代价是比较时重新扫描文本**，其收益由 195 裁定的"实际匹配循环新旧短比较"决定
// （记录见 Batches\R195\bench\）。
//
// 等价性（与 `ascii_lower(x) == "lit"` / `ascii_lower(x).find("lit") != npos`）：
//   · 两处都只折 ASCII 字母（原实现用 std::tolower，进程为默认 "C" 区域 ⇒ 非 ASCII
//     字节保持不变）；
//   · `find` 返回与"先整体小写再 find"相同的下标，失败返回 std::string::npos。
//   · 既有规则（同名传感器聚合、温度优先级 tctl > package、历史最大/平均值语义）
//     不在本头内，未受本改动影响。
//
// 验证：`Patches/Tests/monitor_text_fold_verify.cpp`（同一头，对语料逐一与
// "先小写再比较"的 oracle 对拍）。
#if defined(_M_X64)
#include <emmintrin.h>
#include <intrin.h>
#endif
#include <cstring>
#include <string>
#include <string_view>

// Borrow only the parser's bounded, immutable scratch copy; never a live mapping.
inline std::string_view monitorTextFieldView(const void* data, size_t bytes) {
    if (!data || !bytes) return {};
    const auto* begin = static_cast<const char*>(data);
#if defined(_M_X64)
    if (bytes == 16 || bytes == 128) {
        // These fixed SM2 fields consist only of complete 16-byte blocks.
        const auto zero = _mm_setzero_si128();
        for (size_t i = 0; i < bytes; i += 16) {
            const auto block = _mm_loadu_si128(reinterpret_cast<const __m128i*>(begin + i));
            const auto mask = static_cast<unsigned long>(_mm_movemask_epi8(_mm_cmpeq_epi8(block, zero)));
            unsigned long first;
            if (_BitScanForward(&first, mask)) return {begin, i + first};
        }
        return {begin, bytes};
    }
#endif
    const auto* end = static_cast<const char*>(std::memchr(begin, 0, bytes));
    return {begin, end ? static_cast<size_t>(end - begin) : bytes};
}

inline std::string_view monitorTrimUnit(std::string_view unit) {
    while (!unit.empty() && (unit.front() == ' ' || unit.front() == '\t')) unit.remove_prefix(1);
    while (!unit.empty() && (unit.back() == ' ' || unit.back() == '\t')) unit.remove_suffix(1);
    return unit;
}

class MonitorFoldedText {
public:
    static constexpr size_t kNotFound = std::string::npos;
    // Preserve the old lvalue-string view behavior, including later string edits.
    explicit MonitorFoldedText(const std::string& raw) : string_(&raw) {}
    // New zero-copy path: the caller owns the immutable bounded bytes.
    explicit MonitorFoldedText(std::string_view raw) : raw_(raw) {}
    // 195 R2 复核（临时视图生命周期边界）：视图**只引用**调用方的字符串，必须活得比它短。
    // 显式删除右值构造 ⇒ 绑到临时对象（悬垂引用）在编译期被拒绝。
    MonitorFoldedText(std::string&&) = delete;
    MonitorFoldedText(const MonitorFoldedText&) = default;
    bool operator==(const char* literal) const {
        const auto raw = view();
        // Exact matches cannot succeed at different byte lengths. Literals in
        // sensor classifiers have compile-time lengths; reject before folding
        // the same name prefix for every unrelated alias. Dynamic C strings
        // retain the original NUL-terminated comparison semantics.
        if (raw.size() != std::strlen(literal)) return false;
        for (size_t i = 0; i < raw.size(); ++i)
            if (monitorAsciiFold(raw[i]) != literal[i]) return false;
        return true;
    }
    // Bounded classification hint only; exact matches still decide admission.
    char asciiAt(size_t index) const {
        const auto raw = view();
        return index < raw.size() ? monitorAsciiFold(raw[index]) : '\0';
    }
    // Borrow a suffix of this bounded view for one parser classification.
    // The underlying scratch bytes must remain alive and immutable.
    MonitorFoldedText after(size_t count) const {
        const auto raw = view();
        return MonitorFoldedText(count <= raw.size() ? raw.substr(count) : std::string_view{});
    }
    bool startsWith(const char* prefix) const {
        const auto raw = view();
        for (size_t i=0; prefix[i]; ++i)
            if (i>=raw.size() || monitorAsciiFold(raw[i])!=prefix[i]) return false;
        return true;
    }
    bool operator!=(const char* literal) const { return !(*this == literal); }
    std::string_view bytes() const { return view(); }
    size_t find(const char* needle) const {
        const auto raw = view();
        const size_t n = std::strlen(needle);
        if (n == 0) return 0;                     // 与 std::string::find("") 一致
        if (raw.size() < n) return kNotFound;
        // Skip positions whose raw first byte cannot equal the folded needle.
        // ASCII upper-case needles cannot occur in an ASCII-folded source.
        // Remaining bytes keep the original bounded comparison and semantics.
        const char first = needle[0];
        if (first >= 'A' && first <= 'Z') return kNotFound;
        const char upper = first >= 'a' && first <= 'z' ? static_cast<char>(first - ('a' - 'A')) : first;
        size_t start = 0;
#if defined(_M_X64)
        // Only starts whose complete needle is inside the borrowed view.
        // The original tail comparison still decides every candidate match.
        const size_t last = raw.size() - n;
        if (raw.size() >= 16 && last >= 4) {
            const __m128i lowerFirst = _mm_set1_epi8(first);
            const __m128i upperFirst = _mm_set1_epi8(upper);
            const size_t finalLoad = raw.size() - 16;
            for (; start <= last; start += 16) {
                // For the tail, overlap already tested bytes instead of
                // reaching beyond the borrowed view. Mask both boundaries.
                const size_t offsetBase = start <= finalLoad ? start : finalLoad;
                const __m128i bytes = _mm_loadu_si128(reinterpret_cast<const __m128i*>(raw.data() + offsetBase));
                unsigned long mask = static_cast<unsigned long>(_mm_movemask_epi8(_mm_or_si128(
                    _mm_cmpeq_epi8(bytes, lowerFirst), _mm_cmpeq_epi8(bytes, upperFirst))));
                const size_t validLast = last - offsetBase;
                if (validLast < 15) mask &= (1ul << (validLast + 1)) - 1;
                mask &= 0xfffful << (start - offsetBase);
                while (mask) {
                    unsigned long offset = 0;
                    _BitScanForward(&offset, mask);
                    const size_t candidate = offsetBase + offset;
                    size_t k = 1;
                    while (k < n && monitorAsciiFold(raw[candidate + k]) == needle[k]) ++k;
                    if (k == n) return candidate;
                    mask &= mask - 1;
                }
            }
            return kNotFound;
        }
#endif
        for (; start + n <= raw.size(); ++start) {
            const char current = raw[start];
            if (current != first && current != upper) continue;
            size_t k = 1;
            while (k < n && monitorAsciiFold(raw[start + k]) == needle[k]) ++k;
            if (k == n) return start;
        }
        return kNotFound;
    }

private:
    static char monitorAsciiFold(char c) {
        return (c >= 'A' && c <= 'Z') ? static_cast<char>(c - 'A' + 'a') : c;
    }
    std::string_view view() const { return string_ ? std::string_view(*string_) : raw_; }
    const std::string* string_ = nullptr;
    std::string_view raw_;
};
