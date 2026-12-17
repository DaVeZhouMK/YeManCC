#pragma once
#include "json.hpp"
#include <mutex>
#include <atomic>
#include <string_view>

namespace ymcc::adaptlog {
// Fixed number of optional in-memory receipts. Never retain arbitrary IPC payloads.
class FeedbackWitnesses {
    using J=nlohmann::json;
    std::mutex gate;
    J samples=J::object();
    std::atomic<unsigned> missed{0};
public:
    void observe(std::string_view event,const J& detail,unsigned long long tick) noexcept {
        try {
            const bool caps=event=="gamepad.feedbackCaps";
            if(!caps&&event!="gamepad-setLed"&&event!="gamepad-vibrate-request")return;
            J row={{"tickMs",tick},{"physicalEffectVerified",false}};
            for(const char* key:{"ok","attempted","enabled","brightness","speed","requestedDurationMs",
                 "requestedStrength","vibrationAvailable","ledAvailable","brightnessAvailable","presetImplemented",
                 "lightingBackendImplemented","lightSetterPresent","oemRestoreAvailable","sharedChargeIndicatorDeclared",
                 "ownershipRequestCompleted","ownershipReadbackAvailable"}){
                auto it=detail.find(key);
                if(it!=detail.end()&&(it->is_boolean()||it->is_number_integer()))row[key]=*it;
            }
            for(const char* key:{"deviceClass","vibrationBackend","lightingBackend","vibrationReason","ledReason",
                 "requestSource","backend","mode","ownership","reason","presetId","requestedColor","requestedColor2"}){
                auto it=detail.find(key);
                if(it==detail.end()||!it->is_string())continue;
                const auto& text=it->get_ref<const std::string&>();
                if(text.size()<=128&&text.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.:#")==std::string::npos)
                    row[key]=text;
            }
            auto ok=detail.find("ok");
            const char* status=ok==detail.end()||!ok->is_boolean()?"unknown":ok->get<bool>()?"accepted":"failed";
            std::unique_lock lock(gate,std::try_to_lock);
            if(!lock){++missed;return;}
            if(caps)samples["capabilities"]=std::move(row);
            else samples[event=="gamepad-setLed"?"lighting":"vibration"][status]=std::move(row);
        }catch(...){++missed;}
    }
    J snapshot(){
        std::unique_lock lock(gate,std::try_to_lock);
        return {{"available",lock.owns_lock()},{"missed",missed.load()},
            {"scope","last retained receipt per outcome;missing means unknown;not physical confirmation"},
            {"observations",lock?samples:J(nullptr)}};
    }
};
inline FeedbackWitnesses& feedbackWitnesses(){static FeedbackWitnesses value;return value;}
inline nlohmann::json handheldEvidenceIndex(const nlohmann::json& files){
    using J=nlohmann::json;
    J result={{"scope","discovery only;check ZIP members and writer identity;missing is unknown"}};
    auto domain=[&](const char* name,std::initializer_list<const char*> names){
        for(const auto file:names){
            bool present=false;
            for(const auto& row:files){
                auto it=row.find("name");
                if(it!=row.end()&&*it==file&&row.value("present",false)){present=true;break;}
            }
            result["domains"][name][present?"found":"notConfirmed"].push_back(file);
        }
    };
    domain("oemKeysAndRear",{"model-adaptation-session.jsonl","model-adaptation-signals-session.jsonl","keyboard-device-origins.json","focus-trace.log"});
    domain("physicalInput",{"input-capture.jsonl","controller-axis-calibration-evidence.json","external-controller-priority-return-v1.json","controller-pnp-veto-evidence.json"});
    domain("virtualOutput",{"virtual-adaptation-session.jsonl","virtual-gamepad.log","virtual-gamepad-samples.log","input-host-signal.log","input-host-rejects.log"});
    domain("lightingAndVibration",{"native-lifecycle.log","native-detail.log"});
    domain("motion",{"gyro-motion.log","gyro-motion-samples.log","controller-motion-evidence.json","controller-sensor-banks-evidence.json","windows-sensor-devices.json","windows-sensor-evidence.json"});
    domain("touch",{"screen-touchpads-export-state.json","steam-touchpad-consumer.json"});
    domain("fan",{"fan-api.log","fan-lifecycle.log","yeman-fan-host-runtime.log"});
    domain("chargeLimit",{"battery-charge-host.log","battery-charge-client.log","battery-charge.settings.json"});
    domain("power",{"tdp-export-coverage.json","tdp-runtime-identity.json","tdp.log","tdp-detail.log"});
    return result;
}
inline nlohmann::json snapshotIndex(const nlohmann::json& operation,const nlohmann::json& facts,
                                    const nlohmann::json& signals,const nlohmann::json& virtualFacts) {
    using J=nlohmann::json;
    auto entry=[](const J& receipt){
        const bool saved=receipt.value("saved",false);
        const bool available=saved && receipt.value("snapshotAvailable",false);
        J item={{"status",!saved?"not-saved":!available?"unavailable":
            !receipt.value("retainedSnapshotRowsComplete",false)?"partial":
            receipt.at("writtenFacts")==0?"empty":"retained-rows-complete"}};
        if(available)for(const auto key:{"writtenFacts","omittedFacts","copiedJournalBudgetOmitted"})
            item[key]=receipt.contains(key)?receipt.at(key):J(nullptr);
        if(receipt.contains("reason"))item["reason"]=receipt.at("reason");
        return item;
    };
    return {{"schema",1},{"exportOperation",operation},{"scope","pre-archive;retained-witnesses-only"},
        {"catalogAndFacts",entry(facts)},{"signals",entry(signals)},{"virtualFacts",entry(virtualFacts)}};
}
// Only called on explicit export. Each nibble is a set of observed states,
// not a trace: even matching states can come from different presses.
inline nlohmann::json exportSummary(nlohmann::json machine, int profile, bool miniProfile,
                                    unsigned states, unsigned leftRoute, unsigned rightRoute) {
    using J = nlohmann::json;
    J result={{"schema","ymcc.model-adaptation-summary/1"},{"profileId",profile},
        {"machine",std::move(machine)},{"scope","current-native-process;not-a-single-test"},
        {"catalogAndFacts","model-adaptation-session.jsonl"},{"signals","model-adaptation-signals-session.jsonl"},
        {"virtualFacts","virtual-adaptation-session.jsonl"},{"miniRear",nullptr}};
    if(!miniProfile || !result["machine"].value("resolved",false) ||
       result["machine"].value("deviceClass","")!="HandheldCompanion.Devices.OneXPlayerX2MiniPro")
        return result;
    J rear={{"steamConsumptionProven",false},{"scope","累计观察，非次数或先后顺序；未观察到不代表不支持。宿主接受不代表 Steam 已使用。"}};
    const char* stages[]={"keyboard","vendor","deckMapped","deckFrame","deckAccepted","deckRejected"};
    for(unsigned i=0;i<6;++i)rear["processStates"][stages[i]]=(states>>(4*i))&15u;
    rear["stateBits"]="1=neutral,2=left,4=right,8=both;0=unknown";
    // Values accumulate independently per slot across the process. Each
    // witness compares all relevant stages in one submitted Deck frame.
    rear["sameFrameSlots"]={{"mappedMissingFromFrame",(states>>24)&3u},
        {"frameMissingFromEffective",(states>>26)&3u},{"mappedAndAccepted",(states>>28)&3u},
        {"mappedAndRejected",(states>>30)&3u},{"slotBits","1=L5,2=R5,0=unobserved"},
        {"physicalKeyProven",false},{"steamConsumptionProven",false}};
    auto side=[&](unsigned mask,unsigned route){
        J seen=J::array();
        for(unsigned i=0;i<6;++i)if((states>>(4*i))&mask)seen.push_back(stages[i]);
        return J{{"routeAtExport",route==1?"keyboard":route==2?"vendor":"unknown"},{"observed",seen},
            {"hostEvidence",((states>>16)&mask)?(((states>>20)&mask)?"accepted-and-rejected":"accepted"):
                ((states>>20)&mask)?"rejected":"unknown"}};
    };
    rear["left"]=side(2u|8u,leftRoute);
    rear["right"]=side(4u|8u,rightRoute);
    result["miniRear"]=std::move(rear);
    return result;
}
}
