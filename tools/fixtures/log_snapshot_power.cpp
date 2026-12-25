#define NOMINMAX
#include "steam_log_export.h"
#include "log_export_evidence.h"
#include "log_ai_index.h"
#include <fstream>
#include <iostream>
#include <stdexcept>

int wmain(int argc, wchar_t** argv) {
    namespace fs = std::filesystem;
    using namespace ymcc::logexport;
    try {
        if (argc == 2 && std::wstring_view(argv[1]) == L"--boot-evidence-stdin") {
            std::string input;
            while (std::getline(std::cin, input)) {
                if (input.size() > 2048) throw std::runtime_error("oversized boot observation");
                EvidenceJson report = EvidenceJson::object();
                addBootModeStartupEvidence(report, EvidenceJson::parse(input));
                std::cout << report.dump() << '\n';
            }
            return 0;
        }
        if (argc != 2 || !fs::create_directory(argv[1])) throw std::runtime_error("expected a fresh fixture directory");
        const auto root = fs::path(argv[1]);
        const auto source = root / L"source.log", dest = root / L"copy.log";
        const std::string payload(3 * 65536, 'x');
        { std::ofstream file(source, std::ios::binary); file << payload; }
        unsigned checks = 0;
        const auto need = [&](bool ok, const char* message) { ++checks; if (!ok) throw std::runtime_error(message); };
        const EvidenceJson startup={{"schema",1},{"attempt",1},{"publication",27},{"mode","xbox-steam"},
            {"sourceRevision",859},{"claim","confirmed"},{"outcome","power-retired"},
            {"stage","module:monitor:apply"},{"elapsedMs",1200},{"stageMs",200}};
        const auto project=[](const EvidenceJson& observation) {
            EvidenceJson report={{"existing",true}};
            addBootModeStartupEvidence(report,{{"bootModeStartup",observation}});
            return report;
        };
        auto projected=project(startup).at("bootModeStartup");
        need(projected.erase("scope")==1 && projected==startup,"renderer startup evidence changed");
        auto early=startup;
        early.update({{"stage","identity"},{"mode",nullptr},{"sourceRevision",nullptr},{"claim","none"},{"outcome","running"}});
        need(project(early).contains("bootModeStartup"),"pre-claim startup evidence missing");
        auto incomplete=startup;
        incomplete.update({{"stage","claim:active-unconfirmed"},{"outcome","already-claimed"},{"claim","none"},{"sourceRevision",0}});
        if(!project(incomplete).contains("bootModeStartup"))throw std::runtime_error("unconfirmed prior claim missing");
        incomplete["outcome"]="active-marked";
        if(project(incomplete).contains("bootModeStartup"))throw std::runtime_error("inconsistent prior claim accepted");
        const EvidenceJson original={{"existing",true}};
        for(const auto& patch:std::vector<EvidenceJson>{
            {{"schema",2}},{{"stage","module:path:apply"}},{{"outcome","unknown"}},{{"mode","custom-title"}},
            {{"elapsedMs",86400001}},{{"stageMs",1201}},{{"attempt",0}},{{"claim","untrusted"}},
            {{"sourceRevision",1.5}},{{"publication",-1}},{{"path","private"}}
        }){
            auto bad=startup;bad.update(patch);
            need(project(bad)==original,"malformed boot evidence affected the archive");
        }
        need(project(nullptr)==original,"empty startup evidence affected the archive");
        DWORD error = 0;
        SnapshotCopyEvidence evidence;
        const auto copy = [&](const std::function<bool()>& cancel, const SnapshotSourceSync* sync = nullptr) {
            return snapshotSharedLog(source, dest, error, 0, &evidence, sync, "monitorWriterBoundary", cancel);
        };
        need(!copy([] { return true; }) && error == ERROR_CANCELLED && !evidence.destinationCreated && !fs::exists(dest), "retired work opened destination");
        bool retired = false;
        const SnapshotSourceSync sync = [&](const auto& capture) { capture(); retired = true; return true; };
        need(!copy([&] { return retired; }, &sync) && error == ERROR_CANCELLED && evidence.sourceSizeKnown && !fs::exists(dest), "retired work passed writer boundary");
        need(!copy([&] { return evidence.successfulReadBytes != 0; }) && error == ERROR_CANCELLED &&
            evidence.successfulWriteBytes == 0 && !fs::exists(dest), "retired bytes were written after read");
        need(!copy([&] { return evidence.successfulWriteBytes != 0; }) && error == ERROR_CANCELLED &&
            evidence.successfulWriteBytes == 65536 && !evidence.copyComplete && !fs::exists(dest), "retired copy continued after first write");
        need(!copy([&]() -> bool { if (evidence.destinationCreated) throw std::runtime_error("predicate fault"); return false; }) &&
            error == ERROR_CANCELLED && !fs::exists(dest), "faulted predicate did not return ownership");
        { std::ofstream file(dest, std::ios::binary); file << "existing"; }
        need(!copy({}) && error == ERROR_FILE_EXISTS && fs::file_size(dest) == 8 && !evidence.destinationCreated, "existing file was overwritten or deleted");
        const auto validDest = root / L"valid.log";
        need(snapshotSharedLog(source, validDest, error, 0, &evidence) && evidence.copyComplete && fs::file_size(validDest) == payload.size(), "legacy call failed");
        need(fs::file_size(source) == payload.size(), "source was modified");
        const auto inspectionStart = checks;
        const auto inspectionFile = root / L"native-lifecycle.log";
        { std::ofstream file(inspectionFile, std::ios::binary); for (int i = 0; i < 200; ++i) file << "{}\n"; }
        const auto inspect = [&](const std::function<bool()>& cancel) {
            return stagedFileEvidence(inspectionFile, "native-lifecycle.log", cancel);
        };
        need(inspect([] { return true; }).is_null(), "retired work entered inspection");
        unsigned polls = 0;
        need(inspect([&] { return ++polls == 3; }).is_null() && polls == 3, "read boundary returned inspection evidence");
        polls = 0;
        need(inspect([&] { return ++polls == 5; }).is_null() && polls == 5, "retired scan published partial row counts");
        need(inspect([]() -> bool { throw std::runtime_error("predicate fault"); }).is_null(), "faulted predicate was reported as file failure");
        const auto intact = inspect({});
        need(intact.value("validJsonRows", 0) == 200 && intact.value("invalidJsonRows", 1) == 0 && fs::file_size(inspectionFile) == 600,
            "normal inspection changed count or file");
        const auto indexStart = checks;
        unsigned hashPolls = 0;
        const std::function<bool()> cancelHash = [&] { return ++hashPolls >= 4; };
        ArchiveIndexSha256 canceledDigest(nullptr, &cancelHash);
        need(canceledDigest(source.wstring()).empty() && hashPolls == 4, "retired file hash returned a digest");
        hashPolls = 0;
        need(canceledDigest.matchingDigest(source.wstring(), validDest.wstring(), payload.size()).empty() && hashPolls == 4,
            "retired alias comparison returned a digest");
        ArchiveIndexSha256 normalDigest;
        const auto originalDigest = normalDigest(source.wstring());
        need(originalDigest.size() == 64 && normalDigest.matchingDigest(source.wstring(), validDest.wstring(), payload.size()) == originalDigest,
            "normal file and alias digests differ");
        const std::vector<std::pair<std::wstring,std::wstring>> entries{{root.wstring(), L"native-lifecycle.log"}};
        IndexWorkEvidence work;
        need(!writeArchiveAiLogIndex(root/L"denied", entries, &work, nullptr, nullptr, [] { return true; }) && !fs::exists(root/L"denied"),
            "retired work created index files");
        bool retiredByDigest = false;
        const auto indexText = [](const fs::path& path) {
            std::ifstream file(path, std::ios::binary); return std::string(std::istreambuf_iterator<char>(file), {});
        };
        need(!writeAiLogIndex(root/L"interrupted", entries, [&](const auto&) { retiredByDigest = true; return originalDigest; },
            &work, nullptr, nullptr, [&] { return retiredByDigest; }) && !work.ok &&
            indexText(root/L"interrupted"/L"ai-log-index.jsonl").find("bundle_end") == std::string::npos,
            "retired index recorded completion");
        need(writeArchiveAiLogIndex(root/L"committed", entries, &work) && work.ok &&
            indexText(root/L"committed"/L"ai-log-index.jsonl").find("bundle_end") != std::string::npos, "valid archive index failed");
        std::cout << "{\"passed\":true,\"checks\":" << checks << ",\"indexChecks\":" << checks-indexStart << "}\n";
        return 0;
    } catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 1; }
}
