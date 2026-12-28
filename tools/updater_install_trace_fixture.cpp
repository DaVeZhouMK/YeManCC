#define NOMINMAX
#include "update_install_recovery.h"
#include <iostream>

int wmain(int argc, wchar_t** argv) {
    using namespace ymcc::updateconfig;
    if (argc != 2) return 2;
    const auto root = std::filesystem::path(argv[1]);
    auto readCase = [&](const wchar_t* name) {
        return read((root / name / L"test-journal.json.install-trace.json").wstring(), 4096);
    };
    unsigned passed = 0;
    auto check = [&](bool ok, const char* name) {
        if (!ok) throw std::runtime_error(name);
        ++passed;
    };
    try {
        Json journal = {{"operationId", "private-operation"}, {"version", "0.0.41"},
                        {"sha256", std::string(64, 'A')}, {"authorizedAt", 1000}};
        auto image = readCase(L"early-exit");
        auto out = exportInstallTrace(image, journal);
        check(out.at("status") == "matched" && out.at("step") == "await-handshake" &&
              out.at("errorKind") == "startup-exited" && out.at("exitCode") == 73 &&
              out.at("rollback") == "succeeded" && out.at("relaunch") == "started", "early exit projection");
        auto launch = exportInstallTrace(readCase(L"launch-fails"), journal);
        check(launch.at("errorKind") == "startup-launch" && launch.at("win32Code") == 5, "launch error code");
        check(exportInstallTrace(readCase(L"timeout"), journal).at("errorKind") == "handshake-timeout", "timeout projection");
        check(exportInstallTrace(readCase(L"commit"), journal).at("outcome") == "committed", "commit projection");
        const auto commit = readCase(L"commit");
        // The same program/trace can commit with or without component repair.
        // Only the effective protected journal can report the pending bit.
        auto committed=journal;
        committed["phase"]="committed";
        const Json writable={{"phase","completed"},{"stage","install"},{"version","0.0.41"},
                             {"repairPending",true},{"repairPendingV1",true}};
        const auto clean=exportEvidence(writable,Json::object(),committed);
        check(clean.at("protectedJournal").value("repairPendingV1",true)==false &&
              !clean.at("progress").contains("repairPendingV1"),"clean protected commit distinct from writable hints");
        committed["repairPending"]=true;
        const auto pending=exportEvidence(writable,Json::object(),committed);
        check(pending.at("protectedJournal").value("repairPendingV1",false) &&
              pending.at("protectedJournal").at("phase")=="committed" &&
              pending.dump().find("private-operation")==std::string::npos,"pending repair survives a stale completed display");
        committed["repairPending"]=false;
        check(!exportEvidence({}, {},committed).at("protectedJournal").at("repairPendingV1").get<bool>(),
              "explicit false repair marker");
        committed["repairPending"]="private";
        check(!exportEvidence({}, {},committed).at("protectedJournal").contains("repairPendingV1"),
              "malformed marker cannot be reported as a clean commit");
        committed["phase"]="applying";committed["repairPending"]=true;
        check(!exportEvidence({}, {},committed).at("protectedJournal").contains("repairPendingV1") &&
              !exportEvidence(writable,writable,Json::object()).at("protectedJournal").contains("repairPendingV1"),
              "no committed repair claim for incomplete or missing journal");
        auto warnings=commit;
        const Json known={{"verify-core",1},{"maintenance-refresh",2},{"recover-tdp-intent",3},
            {"clear-directory-intent",4},{"restore-retired-directory",5},{"invalid-rename-intent",6},
            {"recover-forward-directory",7},{"recover-reverse-file",8},{"tdp-cleanup-backup",1}};
        warnings.value["issues"]=known;
        warnings.value["issues"]["private-token"]=1;
        warnings.value["issues"]["apply-input"]=1000001;
        const auto classified=exportInstallTrace(warnings,journal);
        check(classified.at("issues")==known && classified.at("outcome")=="committed" &&
            classified.dump().find("private")==std::string::npos,"post-commit issue counts need fixed names and bounds");
        auto previous=journal;previous["authorizedAt"]=999;
        check(exportInstallTrace(warnings,previous)==Json{{"status","superseded"}},"old retry warnings cannot attach to a new run");
        const auto hint = exportInstallTrace(commit,journal).at("upgradeV1");
        check(hint == Json{{"sourceVersion","0.0.40"},{"sourceBuild","0123456789ab"},
              {"reader","unicode"},{"reason","extract-fallback"},{"archiveMs",321}}, "actual upgrade receipt");
        check(exportInstallTrace(commit,journal).at("residentStopKindV1")=="exit-timeout" &&
              out.at("residentStopKindV1")=="identity-unconfirmed", "classify resident stop without names");
        auto malformed=commit;
        malformed.value["residentStopKindV1"]="private-token";
        malformed.value["upgradeV1"]={{"sourceVersion","private"},{"sourceBuild","zzz"},
              {"reader","tar"},{"reason","private"},{"archiveMs",-1},{"path","private"}};
        const auto sanitized=exportInstallTrace(malformed,journal);
        check(sanitized.at("status")=="matched"&&!sanitized.contains("upgradeV1")&&!sanitized.contains("residentStopKindV1"),"ignore damaged optional receipt");
        auto core=image;
        core.value["step"]="commit";core.value["errorKind"]="core-changed-during-startup";
        check(exportInstallTrace(core,journal).at("errorKind")=="core-changed-during-startup","post-start core mismatch remains diagnosable");
        check(exportInstallTrace(commit,Json::object())==Json{{"status","uncorrelated"}},"never bind archive diagnostics to absent journal");
        auto parent = exportInstallTrace(readCase(L"parent-timeout"), journal);
        check(parent.at("status") == "matched" && parent.at("errorKind") == "parent-exit-unconfirmed" &&
              parent.at("rollback") == "not-required" && parent.at("relaunch") == "not-attempted" &&
              parent.at("issues").at("parent-exit") == 1, "parent exit failure projection");
        image.value["path"] = "C:/private/data";
        image.value["message"] = "https://invalid.example/private-token";
        image.value["repairAuthorized"] = true;
        check(exportInstallTrace(image, journal) == out && !out.contains("operationId") &&
              !out.contains("sha256") && !out.contains("authorizedAt"), "private and authority fields are not exported");
        for (const auto* step : {"recover-ordinary-files", "tdp-stage-ready", "tdp-backup-moved",
                "retry-locked-files", "retry-locked-exe", "retire-old-input-archive",
                "confirm-old-input-archive-retired", "tdp-cleanup-backup"}) {
            auto current = image;
            current.value["step"] = step;
            current.value["issues"] = {{"recover-ordinary-files", 1}, {"restore-file-attributes", 2},
                {"cleanup-ordinary-undo", -1}, {"C:/private/data", 1}};
            const auto projected = exportInstallTrace(current, journal);
            check(projected.value("status", "") == "matched" && projected.at("step") == step &&
                  projected.at("issues") == Json{{"recover-ordinary-files", 1}, {"restore-file-attributes", 2}} &&
                  projected.dump().find("private") == std::string::npos, step);
        }
        auto newer = journal;
        newer["authorizedAt"] = 1001;
        check(exportInstallTrace(image, newer) == Json{{"status", "superseded"}}, "same version and operation retried");
        newer = journal;
        newer["sha256"] = std::string(64, 'B');
        check(exportInstallTrace(image, newer) == Json{{"status", "superseded"}}, "mismatched package");
        check(exportInstallTrace(image, Json::object()) == Json{{"status", "uncorrelated"}}, "journal absent");
        check(exportInstallTrace(readCase(L"missing"), journal) == Json{{"status", "missing"}}, "snapshot absent");
        check(exportInstallTrace(readCase(L"blocked-write"), journal) == Json{{"status", "damaged"}}, "damaged JSON");
        check(exportInstallTrace(Image{}, journal) == Json{{"status", "unavailable"}}, "unreadable snapshot");
        image.value["errorKind"] = "private arbitrary text";
        check(exportInstallTrace(image, journal) == Json{{"status", "damaged"}}, "unknown label not copied");
        std::cout << "PASS: " << passed << " native trace projection checks\n";
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
