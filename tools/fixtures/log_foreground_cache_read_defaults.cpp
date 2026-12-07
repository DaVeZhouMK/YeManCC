#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "log_snapshot_state.h"
#include "log_ai_index.h"
#include <fstream>
#include <iostream>

using Json = ymcc::logging::SnapshotJson;
using Writer = ymcc::logging::ForegroundWaitLogState;

int main(int argc, char** argv) {
    const bool retryReplay = argc == 4 && std::string_view(argv[3]) == "retry";
    const bool overlayReplay = argc == 4 && std::string_view(argv[3]) == "overlay";
    if (argc == 3 || retryReplay || overlayReplay) {
        std::ifstream input(argv[1], std::ios::binary);
        std::ofstream output(argv[2], std::ios::binary);
        if (!input || !output) return 2;
        for (std::string line; std::getline(input, line);) {
            auto row = Json::parse(line);
            if (retryReplay) Writer::compactIdleRetryDefaults(row.value("event", std::string{}).c_str(), row);
            else if (overlayReplay) {
                if (row.value("event", std::string{}) == "game-overlay-surface")
                    Writer::compactInputBoundaryReadDefaults(row, "physical");
            }
            else Writer::compactInputBoundaryReadDefaults(row);
            output << row.dump() << '\n';
        }
        output.flush();
        return input.eof() && output ? 0 : 2;
    }
    const auto native = "native-foreground-isolation";
    const Json fields = {{"live",true},{"readContextStable",true},{"readWindowCurrent",true},{"readAgeMs",0}};
    const Json original = {{"inputBoundary",fields}};
    auto base = original;
    base["inputBoundary"].update({{"captured",true},{"gameReleaseReceiptProven",false},{"sampleSequence",4}});
    auto packed = base;
    for (auto it = fields.begin(); it != fields.end(); ++it) packed["inputBoundary"].erase(it.key());
    packed["inputBoundary"]["cacheReadDefaultsV1"] = 1;
    unsigned checks = 0, failed = 0;
    const auto check = [&](bool pass, const char* name) {
        ++checks;
        if (!pass) { ++failed; std::cerr << name << '\n'; }
    };
    for (const auto* event : {native,"msi-native-foreground-isolation"}) {
        auto row = base;
        Writer::compactReceiptScopes(event,row);
        check(row == packed,"eligible row packs and preserves explicit proof limit");
        Writer::compactReceiptScopes(event,row);
        check(row == packed,"packing is idempotent");
    }
    const auto unchanged = [&](const Json& before, const char* name, const char* event) {
        auto row = before;
        Writer::compactReceiptScopes(event,row);
        check(row == before,name);
    };
    for (auto it = fields.begin(); it != fields.end(); ++it) {
        auto missing = base;
        missing["inputBoundary"].erase(it.key());
        unchanged(missing,"missing field does not pack",native);
        auto changed = base;
        changed["inputBoundary"][it.key()] = it->is_boolean() ? Json(false) : Json(1);
        unchanged(changed,"changed value does not pack",native);
        changed["inputBoundary"][it.key()] = it->is_boolean() ? Json(1) : Json(0.0);
        unchanged(changed,"wrong type does not pack",native);
    }
    auto conflict = base;
    conflict["inputBoundary"]["cacheReadDefaultsV1"] = 1;
    unchanged(conflict,"explicit fields stay even with an existing marker",native);
    unchanged(original,"missing capture does not pack",native);
    unchanged(base,"unrelated event does not pack","controller-isolation-boundary");
    const auto guide = ymcc::logexport::aiReadingGuide().at("foregroundInputBoundaryReadDefaults");
    check(guide.at("markerPath") == "inputBoundary.cacheReadDefaultsV1" && guide.at("defaults") == fields,
          "guide matches wire fields");
    auto overlay = Json{{"physical",base.at("inputBoundary")},{"screenVisibleVerified",false}};
    overlay["physical"].update({{"zeroFieldsV1",3},{"clockCopiesV1",1}});
    auto overlayExpected = overlay;
    for (auto it = fields.begin(); it != fields.end(); ++it) overlayExpected["physical"].erase(it.key());
    overlayExpected["physical"]["cacheReadDefaultsV1"] = 1;
    auto aged = overlay;
    aged["physical"]["readAgeMs"] = 15;
    const auto agedOriginal = aged;
    Writer::compactInputBoundaryReadDefaults(aged, "physical");
    check(aged == agedOriginal,"nonzero age remains explicit");
    Writer::compactInputBoundaryReadDefaults(overlay, "physical");
    check(overlay == overlayExpected,"overlay cache packing preserves independent evidence");
    const Json retry = {{"selfHealMaxAttempts",5},{"selfHealMaxMs",30000},{"selfHealAttempts",0},
        {"selfHealDueTick",0},{"desktopReturnRetryAttempts",0},{"desktopReturnRetryDueTick",0}};
    auto receipt = retry;
    receipt["phase"] = "restore-refresh-unverified";
    receipt["locationPaths"] = Json::array({"hardware-path"});
    receipt["beforeConfigurationEvidence"] = {{"snapshotRead",true},{"selectedHiddenCount",0}};
    auto encoded = receipt;
    for (auto it = retry.begin(); it != retry.end(); ++it) encoded.erase(it.key());
    encoded["foregroundIdleRetryDefaultsV1"] = 1;
    for (const auto* event : {native,"msi-native-foreground-isolation"}) {
        auto row = receipt;
        Writer::compactReceiptScopes(event,row);
        check(row == encoded,"retry packing preserves transition and recovery fields");
        Writer::compactReceiptScopes(event,row);
        check(row == encoded,"retry packing is idempotent");
    }
    for (auto it = retry.begin(); it != retry.end(); ++it) {
        auto row = receipt;
        row.erase(it.key());
        unchanged(row,"missing retry field does not pack",native);
        row = receipt;
        row[it.key()] = it->get<int>() + 1;
        unchanged(row,"nondefault retry field does not pack",native);
        row[it.key()] = it->get<double>();
        Writer::compactReceiptScopes(native,row);
        check(row.at(it.key()).is_number_float() && !row.contains("foregroundIdleRetryDefaultsV1"),
              "float retry field does not pack");
    }
    unchanged(receipt,"unrelated event retains retry fields","controller-isolation-boundary");
    auto retryConflict = receipt;
    retryConflict["foregroundIdleRetryDefaultsV1"] = true;
    unchanged(retryConflict,"existing retry marker preserves explicit fields",native);
    const auto retryGuide = ymcc::logexport::aiReadingGuide().at("foregroundIdleRetryDefaults");
    check(retryGuide.at("markerPath") == "foregroundIdleRetryDefaultsV1" && retryGuide.at("defaults") == retry,
          "retry guide matches wire fields");
    const Json wait = {{"phase","restore-wait"},{"reason","same-cycle-helper-still-live"},
        {"family","gpd"},{"sourceRoot","fixture-root"},{"helperPending",true},{"refreshFailed",false},
        {"virtualContinuationEnded",false},{"helperError",0},{"helperExitCode",259},{"helperFailure",""},
        {"powerGeneration",2},{"edge",1},{"refreshAttemptEdge",1},{"virtualHandoffRequest",0},
        {"currentPowerGeneration",2},{"helperDiagnostic",nullptr},{"deferredVirtualWork",Json::array()},
        {"helperExitQuery",{{"schema",1},{"api","GetExitCodeProcess"},{"attempted",false},
            {"succeeded",nullptr},{"error",nullptr},{"errorDomain",nullptr}}},
        {"nativeRefreshWriter",{{"phase","created-in-exact-job"},{"reserved",true},{"settled",false},
            {"parentPid",37},{"childPid",38},{"error",0},{"reason",""},{"attemptId","fixture-attempt"}}}};
    for (std::size_t event=0;event<2;++event) {
        Writer state;
        ymcc::logging::NativeLogFailureEvidence failures;
        auto row = wait;
        if(event==1)row["family"]="msi";
        const auto detail = [&](const Json& offer,unsigned long long tick){return state.repeated(event,offer,2,37,tick,failures);};
        check(!detail(row,100),"first helper wait stays resident");
        check(detail(row,1099),"exact repeat at 999 ms stays detailed");
        check(!detail(row,1100),"exact repeat at 1000 ms leaves a resident receipt");
        check(detail(row,1101),"repeat after new resident anchor stays detailed");
        check(!detail(row,1100),"offer clock rollback stays resident");
        failures.eventFailurePending.store(true);
        check(!detail(row,1101),"pending resident write loss reoffers the wait");
        failures.eventFailurePending.store(false);
        auto port = row;
        port["reason"]="port-refresh-pending";
        check(!detail(port,1102),"port-launch wait stays resident");
        check(!detail(row,1103),"wait after a distinct phase starts a new anchor");
        auto terminal = row;
        terminal["phase"]="refresh-completed";
        terminal["helperPending"]=false;
        check(!detail(terminal,1104),"terminal receipt stays resident");
        auto deferred = row;
        deferred.update({{"phase","virtual-work-deferred"},{"reason","same-native-ownership-still-unresolved"},
            {"virtualHandoffRequest",7},{"deferredVirtualWork",Json::array({"fixture-deferred"})}});
        check(!detail(deferred,2000)&&detail(deferred,2999)&&!detail(deferred,3000),"virtual wait has the same resident cadence");
        deferred["nativeRefreshWriter"]["childPid"]=39;
        check(!detail(deferred,3001),"owner change stays resident");
    }
    {
        Writer state;
        ymcc::logging::NativeLogFailureEvidence failures;
        const auto sample = [&](unsigned long long tick,unsigned long long sequence){
            auto row = wait;
            row["inputBoundary"]={{"captured",true},{"live",true},{"readContextStable",true},{"readWindowCurrent",true},
                {"inputSource","fixture-cache"},{"scope","existing-canonical-cache-only;no-device-read-or-game-receipt"},
                {"powerGeneration",2},{"currentPowerGeneration",2},{"topologyGeneration",3},{"currentTopologyGeneration",3},
                {"identityGeneration",4},{"currentIdentityGeneration",4},{"captureBeginTick",tick-1},{"captureEndTick",tick},
                {"readStartedTick",tick-2},{"readCompletedTick",tick-1},{"readAgeMs",1},{"sampleSequence",sequence}};
            return row;
        };
        const auto detail = [&](const Json& offer,unsigned long long tick){return state.repeated(0,offer,2,37,tick,failures);};
        check(!detail(sample(100,1),500),"fresh cached wait establishes a resident anchor");
        check(detail(sample(150,2),1000)&&detail(sample(250,3),1499),"cache advances do not reset the resident clock");
        check(!detail(sample(350,4),1500),"cache advancing within its own budget still reaches the offer deadline");
        check(!detail(sample(349,3),1501),"cached observation rollback remains resident even within the offer window");
    }
    std::cout << checks-failed << '/' << checks << " passed\n";
    return failed ? 1 : 0;
}
