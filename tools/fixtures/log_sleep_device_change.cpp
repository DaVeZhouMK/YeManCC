#include <cassert>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <vector>
#include "json.hpp"
#include "log_frequency_policy.h"

using json = nlohmann::json;
namespace fspath = std::filesystem;
static std::wstring SG_FACT_LOG;
static std::mutex g_sgFactMx;
static std::deque<std::string> g_sgFacts;
static constexpr size_t SG_FACT_HISTORY_LIMIT = 1024;
static bool detailEnabled;
static std::vector<json> offers, observed;
static bool domainLogEnabled(const char* name) { assert(std::strcmp(name, "virtual") == 0); return detailEnabled; }
static std::string sgFactTimestamp() { return "fixture"; }
static unsigned currentPowerGeneration() { return 7; }
namespace ymcc::sleepfactlog {
static void decorateRecord(json& row, unsigned generation) { row["fixtureGeneration"] = generation; }
}
static void sgSleepActivityOnFact(const char* event, const json& detail) {
    assert(std::strcmp(event, "device-change") == 0);
    observed.push_back(detail);
}
static void appendNativeLifecycleLog(const char* event, const json& detail) {
    assert(std::strcmp(event, "sleep-device-tree-sample") == 0);
    offers.push_back(detail); // Count all offers, even if the detail port is closed.
}
#include "sleep-device-change-extracted.h"

int wmain(int argc, wchar_t** argv) {
    assert(argc == 2);
    SG_FACT_LOG = argv[1];
    assert(!fspath::exists(SG_FACT_LOG));
    std::vector<json> facts;
    for (const bool enabled : {false, true}) {
        detailEnabled = enabled;
        for (const auto code : {7ULL, 32768ULL, 32772ULL, 999ULL})
            for (const auto age : {0ULL, 35ULL})
                for (unsigned mask = 0; mask < 32; ++mask) {
                    const bool standby = (mask & 1) != 0, eligible = (mask & 2) != 0;
                    const bool guard = (mask & 4) != 0, resleep = (mask & 8) != 0, retry = (mask & 16) != 0;
                    const json full = {{"code", code}, {"userStandby", standby}, {"standbyAgeMs", age},
                        {"standbyAgeEligible", eligible}, {"guardEnabled", guard}, {"resleepEnabled", resleep},
                        {"retryCandidate", retry}};
                    const auto n = offers.size(), f = facts.size();
                    sgRecordDeviceChange(code, standby, age, eligible, guard, resleep, retry);
                    if (code == 7 && !standby && !eligible) {
                        assert(observed.size() == f && g_sgFacts.size() == f);
                        assert(offers.size() == n + (enabled ? 1u : 0u));
                        if (enabled) {
                            // Compare the offered JSON with the original generic producer.
                            sgRecordFact("device-change", full);
                            assert(offers.size() == n + 2 && offers[n] == offers.back());
                            const json compact = {{"idleDetailsV2", 1}};
                            const json inlineRow = {{"factEvent", "device-change"}, {"details", full}};
                            const bool defaults = age == 0 && guard && !resleep && retry;
                            assert(offers[n] == (defaults ? compact : inlineRow));
                            offers.pop_back();
                        }
                    } else {
                        facts.push_back(full);
                        assert(offers.size() == n && observed.size() == f + 1 && observed.back() == full);
                        assert(g_sgFacts.size() == f + 1 && json::parse(g_sgFacts.back()).at("details") == full);
                    }
                }
    }
    std::ifstream disk(fspath::path(SG_FACT_LOG), std::ios::binary);
    std::string line;
    for (size_t i = 0; i < facts.size(); ++i) {
        assert(std::getline(disk, line));
        const auto row = json::parse(line);
        assert(row.at("event") == "device-change" && row.at("details") == facts[i]);
        assert(row.at("writerSequence") == i + 1);
    }
    assert(!std::getline(disk, line) && disk.eof());
    assert(facts.size() == 480 && offers.size() == 16);
    std::cout << "SLEEP_DEVICE_CHANGE_VERIFIED: 512 inputs, 16 detail offers, 480 resident facts\n";
}
