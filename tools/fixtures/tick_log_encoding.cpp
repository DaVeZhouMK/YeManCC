#include "../../deps/json/json.hpp"
#include "../../native/tick_log_encoding.h"
#include <iostream>
using Json = nlohmann::json;
int main() {
    std::string line;
    unsigned count=0, longRows=0, previousMissing=0;
    while(std::getline(std::cin,line)) {
        Json row=Json::parse(line);
        const auto before=row.dump();
        const auto encoded=ymcc::logging::encodeDomainRow(row,row.at("event").get<std::string>());
        if(row.dump()!=before || encoded.size()!=before.size() || Json::parse(encoded)!=row) return 2;
        if(row.at("event")!="input-capture-tick-cost") {
            if(before!=encoded) return 3;
            continue;
        }
        ++count;
        if(encoded.size()>=4096) {
            ++longRows;
            if(before.substr(0,4096).find("writerProcessCreation100ns")==std::string::npos) ++previousMissing;
        }
        for(auto key:{"event","time","writerEnvelopeSchema","writerPid","writerProcessCreation100ns"}) {
            auto pair=Json(key).dump()+":"+row.at(key).dump();
            if(encoded.substr(0,256).find(pair)==std::string::npos) return 4;
        }
    }
    std::cout<<"tick="<<count<<" long="<<longRows<<" oldMissing="<<previousMissing<<'\n';
    return count ? 0 : 5;
}
