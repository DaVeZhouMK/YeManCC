#ifndef UNICODE
#define UNICODE
#endif
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

static std::string resource;
static constexpr int IDR_HTML = 101;
static HRSRC resourceFind(HMODULE, LPCWSTR, LPCWSTR) { return reinterpret_cast<HRSRC>(&resource); }
static HGLOBAL resourceLoad(HMODULE, HRSRC) { return reinterpret_cast<HGLOBAL>(&resource); }
static DWORD resourceSize(HMODULE, HRSRC) { return static_cast<DWORD>(resource.size()); }
static LPVOID resourceLock(HGLOBAL) { return resource.data(); }
#define FindResourceW resourceFind
#define LoadResource resourceLoad
#define SizeofResource resourceSize
#define LockResource resourceLock
#include "embedded_pak_production.inc"

template<class T> static void integer(T value) {
    resource.append(reinterpret_cast<const char*>(&value), sizeof(value));
}
static void start(std::uint16_t count) {
    g_pakEntries.clear();
    resource.assign("QQ");
    integer(count);
}
static size_t member(std::string_view path, std::string_view bytes) {
    integer(static_cast<std::uint16_t>(path.size()));
    const size_t offset = resource.size();
    resource.append(path);
    integer(static_cast<std::uint32_t>(bytes.size()));
    resource.append(bytes);
    return offset;
}

int main() {
    start(4);
    constexpr std::string_view path = "assets/long-filename-that-would-allocate-on-the-heap.js";
    const auto offset = member(path, "one");
    member("index.html", "");
    member(path, "duplicate");
    const std::string_view binaryPath("a\0b", 3);
    member(binaryPath, "binary-path");
    loadPak();
    const auto* first = findPakEntry(path);
    if (g_pakEntries.size() != 4 || !first || first != &g_pakEntries.front() ||
        first->path.data() != resource.data() + offset ||
        first->data != resource.data() + offset + path.size() + sizeof(std::uint32_t) ||
        std::string_view(first->data, first->size) != "one") return 1;
    if (!findPakEntry("index.html") || findPakEntry("index.html")->size != 0 ||
        !findPakEntry(binaryPath) || findPakEntry("a") || findPakEntry("INDEX.HTML") || findPakEntry("absent")) return 2;

    for (const auto& tail : {std::string("\2", 1), std::string("\2\0a", 3), std::string("\0\0\1", 3),
                             std::string("\0\0\xff\xff\xff\xff", 6)}) {
        start(2);
        member("index.html", "kept");
        resource.append(tail);
        loadPak();
        if (g_pakEntries.size() != 1 || !findPakEntry("index.html")) return 3;
    }
    start(1);
    resource.front() = 'X';
    loadPak();
    if (!g_pakEntries.empty()) return 4;
    std::cout << "PASS: zero-copy path and payload, exact lookup, duplicates, empty data, invalid header and four truncated tails\n";
}
