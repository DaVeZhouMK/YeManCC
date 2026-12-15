#pragma once
#include "diagnostic_log_epoch.h"
#include <windows.h>
#include <bcrypt.h>
#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string_view>
#pragma comment(lib,"bcrypt.lib")

namespace ymcc::logging {
struct LogRotationResult {
    enum class State { BelowLimit, Replaced, SizeError, ReplaceError };
    State state;
    DWORD code=0;
};

inline LogRotationResult rotateLogHistory(const std::wstring& path,unsigned long long maxBytes) {
    using State=LogRotationResult::State;
    std::error_code ec;
    const auto size=std::filesystem::file_size(path,ec);
    if(ec)return {State::SizeError,static_cast<DWORD>(ec.value())};
    if(size<maxBytes)return {State::BelowLimit};
    // A reader may deny renaming the active file. Do not unlink history first.
    const auto backup=path+L".1";
    if(!MoveFileExW(path.c_str(),backup.c_str(),MOVEFILE_REPLACE_EXISTING))
        return {State::ReplaceError,GetLastError()};
    return {State::Replaced};
}

struct JsonLineTailWitness {
    static constexpr std::size_t limit=256;
    std::array<unsigned char,32> sha256{};
    std::size_t bytes=0;
};
// At stream-open only: retain an interrupted previous writer's bytes, but keep
// its unfinished tail from swallowing this writer's first complete JSON row.
// No timer, whole-file scan, truncation, parsing, or per-row filesystem probe.
inline bool openJsonLineAppend(std::ofstream& output, const std::filesystem::path& path,
                               std::uint64_t* flushedSeparatorOffset = nullptr,
                               const char** failureStage = nullptr,
                               JsonLineTailWitness* witness = nullptr,
                               std::streamsize bufferBytes = 0,
                               std::uint64_t* openedBytes = nullptr) {
    if (flushedSeparatorOffset) *flushedSeparatorOffset = 0;
    if (witness) *witness = {};
    if (failureStage) *failureStage = "stream-open";
    output.clear();
    output.open(path, std::ios::binary | std::ios::app);
    if (!output) return false;
    // MSVC filebuf requests CRT-owned storage after open, before the first write.
    // This is a hint: a declined buffer must not suppress the original record.
    if (bufferBytes > 0) output.rdbuf()->pubsetbuf(nullptr, bufferBytes);
    if (failureStage) *failureStage = "tail-read";
    std::ifstream previous(path, std::ios::binary | std::ios::ate);
    const auto end = previous.tellg();
    if (!previous || end < std::streampos(0)) { output.close(); return false; }
    bool separated=false;
    if (end > std::streampos(0)) {
        previous.seekg(-1, std::ios::end);
        char last = 0;
        if (!previous.get(last)) { output.close(); return false; }
        if (last != '\n') {
            if (witness) {
                std::array<unsigned char,JsonLineTailWitness::limit> suffix{};
                const auto size=static_cast<std::streamoff>(end);
                const auto count=size<static_cast<std::streamoff>(suffix.size()) ? size : static_cast<std::streamoff>(suffix.size());
                previous.seekg(end-count);
                if (previous.read(reinterpret_cast<char*>(suffix.data()),count) &&
                    BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,suffix.data(),static_cast<ULONG>(count),
                        witness->sha256.data(),static_cast<ULONG>(witness->sha256.size())) >= 0)
                    witness->bytes=static_cast<std::size_t>(count);
            }
            if (failureStage) *failureStage = "tail-separator-flush";
            output.put('\n'); output.flush();
            separated=output.good();
            if (!output && witness) *witness = {};
            if (output && flushedSeparatorOffset)
                *flushedSeparatorOffset = static_cast<std::uint64_t>(static_cast<std::streamoff>(end));
        }
    }
    if (output.good() && failureStage) *failureStage = nullptr;
    if (output.good() && openedBytes)
        *openedBytes=static_cast<std::uint64_t>(static_cast<std::streamoff>(end))+(separated?1u:0u);
    return output.good();
}

// One-row writers can repair the tail and append through the same handle.
inline bool appendJsonLine(const std::filesystem::path& path, std::string_view line) {
    constexpr auto mode = std::ios::binary | std::ios::in | std::ios::out | std::ios::app | std::ios::ate;
    std::fstream file(path, mode);
    if (!file) {
        std::error_code error;
        if (!std::filesystem::create_directories(path.parent_path(), error) || error) return false;
        file.clear();
        file.open(path, mode);
        if (!file) return false;
    }
    const auto end = file.tellg();
    if (end < std::streampos(0)) return false;
    if (end != std::streampos(0)) {
        file.seekg(-1, std::ios::end);
        char last = 0;
        if (!file.get(last)) return false;
        file.seekp(0, std::ios::end);
        if (last != '\n') file.put('\n');
    }
    file.write(line.data(), static_cast<std::streamsize>(line.size()));
    file.put('\n');
    file.flush();
    return file.good();
}
}
