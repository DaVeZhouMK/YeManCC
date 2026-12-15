#include "input_signal_activity_log_scope.h"
#include <iostream>
#include <string>

int main(int argc,char** argv) {
    using namespace ymcc::inputActivityLogScope;
    const bool heldReplay=argc==2&&std::string(argv[1])=="--held-counts";
    if(argc!=1&&!heldReplay)return 2;
    unsigned rows=0, packed=0;
    size_t inlineBytes=0, packedBytes=0, heldBytes=0, heldRows=0;
    for(std::string line;std::getline(std::cin,line);){
        const auto original=nlohmann::json::parse(line);
        if(!original.is_object()||original.value("event",std::string{})!="input-signal-activity")return 2;
        auto fullOriginal=original;
        ++rows;
        const bool wasHeld=fullOriginal.erase(HeldCountsMarker)!=0;
        if(wasHeld){
            if(!original.at(HeldCountsMarker).is_number_integer()||original.at(HeldCountsMarker)!=1)return 3;
            for(auto& item:fullOriginal.at("eventRows"))for(auto key:heldZeroCounts){
                if(item.contains(key))return 3;
                item[key]=0;
            }
        }
        if(!fullOriginal.contains("keyStateEvidence")){
            if(wasHeld||fullOriginal.contains(ActivityProofMarker))return 3;
            continue;
        }
        if(fullOriginal.erase(ActivityProofMarker)){
            for(const auto& flag:activityProofFlags)if(fullOriginal.contains(flag.field))return 3;
            if(!original.at(ActivityProofMarker).is_number_integer()||original.at(ActivityProofMarker)!=1)return 3;
            fullOriginal.update(activityProofDefaults());
        }
        auto& originalLedger=fullOriginal.at("keyStateEvidence");
        if(originalLedger.contains(KeyStateLedgerMarker)){
            if(!originalLedger.at(KeyStateLedgerMarker).is_number_integer()||originalLedger.at(KeyStateLedgerMarker)!=1)return 3;
            originalLedger.erase(KeyStateLedgerMarker);
            for(const auto& copy:keyStateLedgerCopies){
                if(originalLedger.contains(copy.nested))return 3;
                originalLedger[copy.nested]=fullOriginal.at(copy.outer);
            }
        }
        auto encoded=fullOriginal;
        compactSteadyKeyStateLedger(encoded);
        if(wasHeld&&encoded!=original)return 4;
        if(encoded.contains(HeldCountsMarker)){
            const auto size=encoded.dump().size();
            if(encoded.at(HeldCountsMarker)!=1)return 3;
            encoded.erase(HeldCountsMarker);
            for(auto& item:encoded.at("eventRows"))for(auto key:heldZeroCounts){
                if(item.contains(key))return 3;
                item[key]=0;
            }
            const auto expandedSize=encoded.dump().size();
            if(expandedSize<=size)return 3;
            heldBytes+=expandedSize-size;
            ++heldRows;
        }
        if(heldReplay&&!wasHeld&&encoded!=original)return 4;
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
        if(restored!=fullOriginal)return 3;
        ++packed;
        inlineBytes+=inlineProof.dump().size();
        packedBytes+=encoded.dump().size();
    }
    if(!std::cin.eof()||!rows)return 2;
    if(heldReplay){
        std::cout<<nlohmann::json{{"rows",rows},{"heldRows",heldRows},{"heldBytesSaved",heldBytes}}.dump()<<'\n';
        return 0;
    }
    std::cout<<nlohmann::json{{"rows",rows},{"packed",packed},{"inlineProofBytes",inlineBytes},
        {"packedBytes",packedBytes},{"bytesSaved",inlineBytes-packedBytes}}.dump()<<'\n';
    return 0;
}
