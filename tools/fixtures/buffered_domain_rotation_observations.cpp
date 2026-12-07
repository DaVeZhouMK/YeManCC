#include <iostream>
#include <mutex>
#include <stdexcept>
#include "log_export_evidence.h"

#ifdef YMCC_ROTATION_EXPORT_FIXTURE
using json = ymcc::logexport::EvidenceJson;
static std::mutex g_domainLogMx, g_tdpObservationMx;
static ymcc::logging::BufferedDomainLog g_domainLogStreams[5], g_tdpObservationStreams[2];
static json capturedAvailability() {
    json availability;
    #include "buffered_domain_export_statement.inc"
    return availability;
}
#endif

int wmain(int argc, wchar_t** argv) {
    if (argc != 2 || std::filesystem::exists(argv[1])) return 1;
    const std::filesystem::path path(argv[1]);
    const auto backup = path.wstring() + L".1";
    const auto keep = [](const auto&, auto) {};
    const auto move = [&](const auto& active, auto) { std::filesystem::rename(active, backup); };
    const auto fail = [](const auto&, auto) { throw std::runtime_error("fixture callback failure"); };
#ifdef YMCC_ROTATION_EXPORT_FIXTURE
    auto& writer = g_domainLogStreams[4];
#else
    ymcc::logging::BufferedDomainLog writer;
#endif
    constexpr auto limit = 3ULL;
    if (!writer.append(path.wstring(), "{}", 100, true, limit, keep) ||
        writer.evidenceSnapshot().rotation.attempts != 0) return 2;
    if (!writer.append(path.wstring(), "{}", 200, true, limit, keep) ||
        !writer.append(path.wstring(), "{}", 201, true, limit, keep) ||
        writer.evidenceSnapshot().rotation.attempts != 1) return 3;
    if (!writer.append(path.wstring(), "{}", 1200, true, limit, move) ||
        std::filesystem::file_size(backup) != 9 || std::filesystem::file_size(path) != 3) return 4;
    try { writer.append(path.wstring(), "{}", 1201, true, limit, fail); return 5; }
    catch (const std::runtime_error&) {}
    writer.close();
    const auto evidence = ymcc::logexport::bufferedLogEvidence("virtual-gamepad-samples.log", writer.evidenceSnapshot());
    const auto& counts = evidence.at("rotationObservationsV1");
    if (counts.at("attempts") != 3 || counts.at("reopenedBelowLimit") != 1 ||
        counts.at("reopenedAtOrAboveLimit") != 1 ||
        evidence.at("first").at("stage") != "rotation-size-still-at-limit" ||
        evidence.at("last").at("stage") != "append-exception") return 6;
#ifdef YMCC_ROTATION_EXPORT_FIXTURE
    const auto before = GetTickCount64();
    const auto availability = capturedAvailability();
    const auto after = GetTickCount64();
    const auto& wrapper = availability.at("bufferedNativeLogEvidence");
    const auto tick = std::stoull(wrapper.at("domainSnapshotTickMs").get<std::string>());
    const auto& slots = wrapper.at("sinks");
    if (tick < before || tick > after || wrapper.at("writerPid") != GetCurrentProcessId() ||
        slots.size() != 7 || slots.at(6) != evidence ||
        slots.at(1).at("rotationObservationsV1").at("attempts") != 0) return 7;
    std::cout << availability.dump() << '\n';
#else
    std::cout << evidence.dump() << '\n';
#endif
}
