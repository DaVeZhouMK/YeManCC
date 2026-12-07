#include "input_signal_activity_log_scope.h"
#include <iostream>
#include <string>

int main() {
    using namespace ymcc::inputActivityLogScope;
    unsigned rows=0, packed=0;
    size_t inlineBytes=0, packedBytes=0;
    for(std::string line;std::getline(std::cin,line);){
        const auto original=nlohmann::json::parse(line);
        if(!original.is_object()||original.value("event",std::string{})!="input-signal-activity")return 2;
        auto encoded=original;
        compactSteadyKeyStateLedger(encoded);
        ++rows;
        if(!encoded.contains(ActivityProofMarker))continue;

        auto inlineProof=encoded;
        if(inlineProof.at(ActivityProofMarker)!=1)return 3;
        inlineProof.erase(ActivityProofMarker);
        inlineProof.update(activityProofDefaults());
        const auto& compactLedger=inlineProof.at("keyStateEvidence");
        for(const auto& copy:keyStateLedgerCopies){
            if(compactLedger.contains(copy.nested))return 3;
        }
        auto restored=inlineProof;
        auto& fullLedger=restored.at("keyStateEvidence");
        fullLedger.erase(KeyStateLedgerMarker);
        for(const auto& copy:keyStateLedgerCopies)fullLedger[copy.nested]=restored.at(copy.outer);
        auto fullOriginal=original;
        auto& originalLedger=fullOriginal.at("keyStateEvidence");
        if(originalLedger.erase(KeyStateLedgerMarker)){
            for(const auto& copy:keyStateLedgerCopies){
                if(originalLedger.contains(copy.nested))return 3;
                originalLedger[copy.nested]=fullOriginal.at(copy.outer);
            }
        }
        if(restored!=fullOriginal)return 3;
        ++packed;
        inlineBytes+=inlineProof.dump().size();
        packedBytes+=encoded.dump().size();
    }
    if(!std::cin.eof()||!rows)return 2;
    std::cout<<nlohmann::json{{"rows",rows},{"packed",packed},{"inlineProofBytes",inlineBytes},
        {"packedBytes",packedBytes},{"bytesSaved",inlineBytes-packedBytes}}.dump()<<'\n';
    return 0;
}
