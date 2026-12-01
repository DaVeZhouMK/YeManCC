#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <streambuf>
#include <string>
#include <string_view>
#include "log_jsonl_boundary.h"

// Inject a bad stream after buffering, without a failing filesystem or device.
#define private public
#include "buffered_domain_log.h"
#undef private

class FailingWriteBuffer : public std::streambuf {
public:
    explicit FailingWriteBuffer(bool failBody) : failBody_(failBody) {}
    unsigned delimiterCalls = 0;
protected:
    std::streamsize xsputn(const char*, std::streamsize size) override { return failBody_ ? size - 1 : size; }
    int_type overflow(int_type) override { ++delimiterCalls; return traits_type::eof(); }
private:
    bool failBody_;
};

int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 1;
    const std::filesystem::path path(argv[1]);
    if (std::filesystem::exists(path)) return 2;
    const auto rotate = [](const auto&, auto) {};
    ymcc::logging::BufferedDomainLog writer;
    if (!writer.flush()) return 8;
    if (!writer.append(path.wstring(), R"({"row":"before"})", 10, false, 1024, rotate) ||
        writer.pendingRows() != 1) return 3;
    writer.stream_.setstate(std::ios::badbit);
    if (writer.flush(11, true) || writer.flush(11, true)) return 9;
    const auto failed = writer.evidenceSnapshot();
    if (!failed.streamOpen || failed.streamGood || failed.failureObservations != 1 ||
        std::string_view(failed.first.stage) != "stream-flush" ||
        failed.first.bufferedRows != 1 || failed.first.tick != 11) return 4;
    if (!writer.append(path.wstring(), R"({"row":"after"})", 12, true, 1024, rotate)) return 5;
    if (!writer.flush(13, true)) return 10;
    const auto recovered = writer.evidenceSnapshot();
    if (!recovered.streamOpen || !recovered.streamGood || recovered.pendingRows ||
        recovered.failureObservations != 2 || std::string_view(recovered.first.stage) != "stream-flush" ||
        std::string_view(recovered.last.stage) != "stream-not-ready") return 6;
    writer.close();
    std::ifstream saved(path, std::ios::binary);
    const std::string data((std::istreambuf_iterator<char>(saved)), std::istreambuf_iterator<char>());
    if (!data.ends_with("{\"row\":\"after\"}\n") || data.find("after") != data.rfind("after")) return 7;
    for (const bool failBody : {true, false}) {
        const auto faultPath = path.wstring() + (failBody ? L".body" : L".lf");
        if (std::filesystem::exists(faultPath)) return 11;
        ymcc::logging::BufferedDomainLog fault;
        if (!fault.append(faultPath, "{}", 20, true, 1024, rotate)) return 12;
        auto& stream = static_cast<std::ostream&>(fault.stream_);
        FailingWriteBuffer buffer(failBody);
        const auto previous = stream.rdbuf(&buffer);
        const bool accepted = fault.append(faultPath, "{}", 21, true, 1024, rotate);
        stream.rdbuf(previous);
        const auto facts = fault.evidenceSnapshot();
        if (accepted || facts.failureObservations != 1 || !facts.first.stage ||
            std::string_view(facts.first.stage) != (failBody ? "stream-write" : "stream-line-delimiter") ||
            buffer.delimiterCalls != (failBody ? 0u : 1u)) return 13;
        if (!fault.append(faultPath, R"({"recovered":true})", 22, true, 1024, rotate)) return 14;
        fault.close();
        std::ifstream got(faultPath, std::ios::binary);
        const std::string savedBytes((std::istreambuf_iterator<char>(got)), {});
        if (savedBytes != "{}\n{\"recovered\":true}\n") return 15;
    }
    std::cout << "Flush recovery, body and delimiter failure stages, and subsequent appends verified\n";
}
