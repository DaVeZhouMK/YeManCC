#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include "game_process_inventory.h"
#include "log_snapshot_state.h"
#include <fstream>
#include <iostream>

namespace evidence = ymcc::gameInventory::fallbackEvidence;
using nlohmann::json;

int main(int argc, char** argv) {
    const auto compactBirth=ymcc::logging::compactMonitorInventoryProcessBirth;
    constexpr auto event="monitor-inventory-detail-fallback";
    if (argc == 2 && std::string_view(argv[1])=="--birth") {
        for (std::string line; std::getline(std::cin,line);) {
            auto row=json::parse(line);
            const auto rowEvent=row.value("event",std::string{});
            compactBirth(rowEvent.c_str(),row);
            std::cout << row.dump() << '\n';
        }
        std::cout.flush();
        return std::cin.eof() && std::cout ? 0 : 2;
    }
    if (argc == 3) {
        std::ifstream input(argv[1], std::ios::binary);
        std::ofstream output(argv[2], std::ios::binary);
        if (!input || !output) return 1;
        for (std::string line; std::getline(input, line);) {
            auto value = json::parse(line);
            evidence::Row row;
            row.mandatory = value.at("mandatory").get<bool>();
            row.basicValid = value.at("basicValid").get<bool>();
            row.foreground = value.at("foreground").get<bool>();
            row.selective = value.at("selective").get<bool>();
            row.topologyChanged = value.at("topologyChanged").get<bool>();
            row.workingSetDue = value.at("workingSetDue").get<bool>();
            row.available = value.at("available").get<bool>();
            for (const auto* key : {"mandatory","basicValid","foreground","selective","topologyChanged","workingSetDue","available"})
                value.erase(key);
            value["fallbackFlagsV1"] = evidence::flagsV1(row);
            output << value.dump() << '\n';
        }
        output.flush();
        return input.eof() && output ? 0 : 2;
    }
    for (unsigned i = 0; i < 128; ++i) {
        evidence::Row row;
        row.mandatory = (i & 1u) != 0;
        row.basicValid = (i & 2u) != 0;
        row.foreground = (i & 4u) != 0;
        row.selective = (i & 8u) != 0;
        row.topologyChanged = (i & 16u) != 0;
        row.workingSetDue = (i & 32u) != 0;
        row.available = (i & 64u) != 0;
        if (evidence::flagsV1(row) != i) return 3;
    }
    const json original={{"processBirth","18446744073709551615"},{"writerProcessCreation100ns","18446744073709551615"},
                         {"firstFailureStage",1},{"firstFailureCode",5},{"dropped",2}};
    auto packed=original;
    compactBirth(event,packed);
    auto expected=original;
    expected.erase("processBirth"); expected["birthFromWriterV1"]=1;
    if(packed!=expected)return 4;
    compactBirth(event,packed);
    if(packed!=expected)return 5;
    for(const auto& bad:{json(""),json("0"),json("01"),json("+1"),json("18446744073709551616"),json(nullptr),json(42)}) {
        auto row=original;
        row["processBirth"]=bad;row["writerProcessCreation100ns"]=bad;
        const auto before=row;
        compactBirth(event,row);
        if(row!=before)return 6;
    }
    auto unrelated=original;
    compactBirth("monitor-data-snapshot",unrelated);
    if(unrelated!=original)return 7;
    for(const auto& fields:{json{{"processBirth","12"}},json{{"birthFromWriterV1",true}},
                           json{{"producerWriterProcessCreation100ns","12"}}}) {
        auto row=original;row.update(fields);
        const auto before=row;
        compactBirth(event,row);
        if(row!=before)return 8;
    }
    return 0;
}
