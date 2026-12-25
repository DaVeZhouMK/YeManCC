#include <iostream>
#include <mutex>
#include <stdexcept>
#include "log_export_evidence.h"

#ifdef YMCC_ROTATION_EXPORT_FIXTURE
using json = ymcc::logexport::EvidenceJson;
static std::mutex g_domainLogMx, g_tdpObservationMx;
static ymcc::logging::BufferedDomainLog g_domainLogStreams[6], g_tdpObservationStreams[2];
static json capturedAvailability() {
    json availability;
    #include "buffered_domain_export_statement.inc"
    return availability;
}
#endif

int wmain(int argc, wchar_t** argv) {
    const bool clearTest=argc==3 && std::wstring_view(argv[2])==L"--clear-roundtrip";
    if ((!clearTest && argc != 2) || std::filesystem::exists(argv[1])) return 1;
    const std::filesystem::path path(argv[1]);
    const auto backup = path.wstring() + L".1";
    const auto keep = [](const auto&, auto) {};
    const auto move = [&](const auto& active, auto) { std::filesystem::rename(active, backup); };
    const auto fail = [](const auto&, auto) { throw std::runtime_error("fixture callback failure"); };
    if(clearTest){
        ymcc::logging::BufferedDomainLog local;
        for(unsigned i=0;i<3;++i)
            if(!local.append(path.wstring(),"{}",100+i,false,4096,keep))return 23;
        local.close();
        if(!std::filesystem::remove(path))return 24;
        local.activeFileDeleted();
        if(!local.append(path.wstring(),"{}",105,true,4096,keep))return 25;
        ymcc::logging::SampleOpenActivity opening;
        if(!opening.observe([](const auto& capture){capture();return true;},[]{},local))return 26;
        const auto receipt=opening.asJson<ymcc::logexport::EvidenceJson>(1);
        if(receipt.at("activeFileDeletesV1").at("count")!=1 ||
           receipt.at("activeFileDeletesV1").at("acceptedAtLast")!=3 ||
           receipt.at("streamAcceptedLines")!=4)return 27;
        local.close();
        std::cout<<ymcc::logexport::bufferedLogEvidence("virtual-gamepad-samples.log",local.evidenceSnapshot()).dump()<<'\n';
        return 0;
    }
#ifdef YMCC_ROTATION_EXPORT_FIXTURE
    auto& writer = g_domainLogStreams[4];
#else
    ymcc::logging::BufferedDomainLog writer;
#endif
    constexpr auto limit = 3ULL;
    if (writer.evidenceSnapshot().appendCalls || writer.evidenceSnapshot().acceptedLines) return 8;
    if (!writer.append(path.wstring(), "{}", 100, true, limit, keep,4096) ||
        writer.evidenceSnapshot().rotation.attempts != 0) return 2;
    if (!writer.append(path.wstring(), "{}", 200, true, limit, keep) ||
        !writer.append(path.wstring(), "{}", 201, true, limit, keep) ||
        writer.evidenceSnapshot().rotation.attempts != 1) return 3;
    if (!writer.append(path.wstring(), "{}", 1200, true, limit, move) ||
        std::filesystem::file_size(backup) != 9 || std::filesystem::file_size(path) != 3) return 4;
    try { writer.append(path.wstring(), "{}", 1201, true, limit, fail,4096); return 5; }
    catch (const std::runtime_error&) {}
    writer.close();
    const auto evidence = ymcc::logexport::bufferedLogEvidence("virtual-gamepad-samples.log", writer.evidenceSnapshot());
    const auto& counts = evidence.at("rotationObservationsV1");
    const auto& activity = evidence.at("appendActivityV1");
    if(activity.at("batch4096Calls")!=2) return 22;
    if (activity.at("calls") != 5 || activity.at("streamAcceptedLines") != 4) return 9;
    ymcc::logging::SampleOpenActivity sample;
    unsigned captures = 0;
    const auto capture = [&] { ++captures; };
    const auto sync = [](const auto& cb) { cb(); return true; };
    if (!sample.observe(sync,capture,writer) || !sample.observed || captures != 1) return 14;
    const auto atOpen = sample.asJson<ymcc::logexport::EvidenceJson>(63);
    const auto gyroOpen = sample.asJson<ymcc::logexport::EvidenceJson>(64,ymcc::logging::SampleOpenActivity::Lane::Gyro);
    if(gyroOpen.at("scope")!="gyro-motion-samples.log;writer-cumulative-after-source-open;not-durability" ||
       gyroOpen.at("listIndex")!=64 || gyroOpen.at("calls")!=5 || gyroOpen.at("scope")==atOpen.at("scope")) return 21;
    if (atOpen.at("rotationAtOpenV1") != counts || gyroOpen.at("rotationAtOpenV1") != counts) return 28;
    if (atOpen.at("streamAcceptedLines") != 4 || atOpen.at("calls") != 5 ||
        atOpen.at("listIndex") != 63 || atOpen.at("flushReturned") != true) return 15;
    if (sample.observe([](const auto& cb){cb(); return false;},capture,writer) ||
        !sample.observed || sample.flushed || captures != 2) return 16;
    if (sample.observe([](const auto&){return false;},capture,writer) || sample.observed ||
        captures != 2) return 17;
    if (counts.at("attempts") != 3 || counts.at("reopenedBelowLimit") != 1 ||
        counts.at("reopenedAtOrAboveLimit") != 1 ||
        evidence.at("first").at("stage") != "rotation-size-still-at-limit" ||
        evidence.at("last").at("stage") != "append-exception") return 6;
#ifdef YMCC_ROTATION_EXPORT_FIXTURE
    // Give every sink a distinct count so a swapped export index is observable.
    ymcc::logging::BufferedDomainLog* others[] = {
        &g_domainLogStreams[0], &g_domainLogStreams[1], &g_domainLogStreams[2],
        &g_tdpObservationStreams[0], &g_tdpObservationStreams[1], &g_domainLogStreams[3], &g_domainLogStreams[5]};
    constexpr unsigned expected[] = {1,2,3,6,7,8,9};
    constexpr const char* names[] = {"gyro-motion.log", "virtual-gamepad.log", "focus-trace.log",
        "tdp.log", "tdp-detail.log", "gyro-motion-samples.log","virtual-gamepad-frames.log"};
    for (size_t i=0; i<std::size(others); ++i) {
        const auto sinkPath = path.wstring() + L".slot-" + std::to_wstring(i);
        if (std::filesystem::exists(sinkPath)) return 10;
        for (unsigned j=0; j<expected[i]; ++j)
            if (!others[i]->append(sinkPath, "{}", 100+j, false, 4096, keep)) return 11;
    }
    const auto before = GetTickCount64();
    const auto availability = capturedAvailability();
    const auto after = GetTickCount64();
    const auto& wrapper = availability.at("bufferedNativeLogEvidence");
    const auto tick = std::stoull(wrapper.at("domainSnapshotTickMs").get<std::string>());
    const auto& slots = wrapper.at("sinks");
    if (tick < before || tick > after || wrapper.at("writerPid") != GetCurrentProcessId() ||
        slots.size() != 8 || slots.at(6) != evidence ||
        slots.at(1).at("rotationObservationsV1").at("attempts") != 0) return 7;
    for (size_t i=0; i<std::size(others); ++i) {
        const auto& slot = slots.at(i==6?7:i);
        const auto& counters = slot.at("appendActivityV1");
        if (slot.at("file") != names[i] || counters.at("calls") != expected[i] ||
            counters.at("streamAcceptedLines") != expected[i] || slot.at("pendingRows") != expected[i])
            return 12;
        others[i]->close();
    }
    const auto closed = capturedAvailability();
    const auto& finalSlots = closed.at("bufferedNativeLogEvidence").at("sinks");
    for (size_t i=0; i<std::size(others); ++i) {
        const auto index=i==6?7:i;
        if (finalSlots.at(index).at("pendingRows") != 0 ||
            finalSlots.at(index).at("appendActivityV1") != slots.at(index).at("appendActivityV1")) return 13;
    }
    std::cout << availability.dump() << '\n';
#else
    std::cout << evidence.dump() << '\n';
#endif
}
