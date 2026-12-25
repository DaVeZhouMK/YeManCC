#pragma once
#include "json.hpp"
#include <algorithm>
#include <filesystem>
#include <fstream>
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
                 "effectApplied","brightnessApplied","controlOpen","auraFeatureLen","rogAuraControlOpen",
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
            // Never retain the helper's arbitrary text (serial paths etc.).
            if(event=="gamepad-setLed"){
                if(auto aura=detail.find("auraReceipt");aura!=detail.end()&&aura->is_object()){
                    for(const char* field:{"reopenAttempted","reopened","probeError","win32Error","outputLen","framesCompleted","lastOutputBytes"}){
                        const auto v=aura->find(field);
                        if(v!=aura->end()&&(v->is_boolean()||v->is_number_integer()))row["aura"][field]=*v;
                    }
                }
                const auto note=detail.find("backendNote");
                if(note!=detail.end()&&note->is_string()){
                    const auto& msg=note->get_ref<const std::string&>();
                    constexpr std::string_view prefix="Access to the path 'COM",suffix="' is denied.";
                    if(msg.starts_with("OneX lighting serial port not found")||msg=="onex-serial-port-unavailable")
                        row["failureClass"]="onex-serial-not-found";
                    else if(msg.starts_with(prefix)&&msg.ends_with(suffix)&&msg.size()>prefix.size()+suffix.size()&&
                        msg.find_first_not_of("0123456789",prefix.size())==msg.size()-suffix.size())
                        row["failureClass"]="serial-access-denied";
                    else if(msg=="onex-write-queue-timeout"||msg=="onex-write-queue-failed")
                        row["failureClass"]=msg;
                }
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
    domain("virtualOutput",{"virtual-adaptation-session.jsonl","virtual-gamepad.log","virtual-gamepad-samples.log","virtual-gamepad-frames.log","input-host-signal.log","input-host-rejects.log"});
    domain("lightingAndVibration",{"native-lifecycle.log","native-detail.log"});
    domain("motion",{"gyro-motion.log","gyro-motion-samples.log","controller-motion-evidence.json","controller-sensor-banks-evidence.json","windows-sensor-devices.json","windows-sensor-evidence.json"});
    domain("touch",{"screen-touchpads-export-state.json","steam-touchpad-consumer.json"});
    domain("fan",{"fan-api.log","fan-lifecycle.log","yeman-fan-host-runtime.log"});
    domain("chargeLimit",{"battery-charge-host.log","battery-charge-client.log","battery-charge.settings.json"});
    domain("power",{"tdp-export-coverage.json","tdp-runtime-identity.json","tdp.log","tdp-detail.log"});
    return result;
}
// Export only: bounded tails of existing logs. No device calls, subscriptions,
// permanent journal or file enumeration. The source can rotate before staging.
inline nlohmann::json exportDomainReceipts(const std::filesystem::path& root,const nlohmann::json& operation){
    using J=nlohmann::json;
    const auto pid=operation.value("writerPid",0u);
    const auto birth=operation.value("writerProcessCreation100ns",std::string{});
    J out={{"schema",1},{"exportOperation",operation},{"writerPid",pid},{"writerProcessCreation100ns",birth},
        {"scope","pre-staging tail;last matching row per event/outcome;not complete history or physical verification"},
        {"completeHistory",false},{"hardwareQueryAdded",false},{"bytesPerFile",65536}};
    if(!pid||birth.empty()||birth=="0"||birth.find_first_not_of("0123456789")!=std::string::npos){
        out["status"]="writer-identity-unavailable";return out;
    }
    out["status"]="bounded";
    auto scan=[&](const char* file,std::initializer_list<std::string_view> events){
        auto& stream=out["streams"][file];
        unsigned found=0,unbound=0,malformed=0;
        for(const auto suffix:{".1",""}){
            const auto name=std::string(file)+suffix;
            auto& source=stream["sources"][name];
            source="missing-or-unreadable";
            try {
                std::ifstream in(root/name,std::ios::binary|std::ios::ate);
                const std::streamoff end=in.tellg();
                if(!in||end<0)continue;
                constexpr std::streamoff budget=65536;
                const auto start=end>budget?end-budget:0;
                in.seekg(start);
                std::string data(static_cast<size_t>(end-start),'\0');
                if(!in.read(data.data(),static_cast<std::streamsize>(data.size())))continue;
                source={{"tailOnly",start!=0},{"bytes",data.size()},{"partialEnd",!data.empty()&&data.back()!='\n'}};
                // Never parse a prefix cut by the byte budget or a partial last line.
                size_t pos=0;
                if(start){const auto cut=data.find('\n');if(cut==std::string::npos)continue;pos=cut+1;}
                while(pos<data.size()){
                    const auto eol=data.find('\n',pos);
                    if(eol==std::string::npos)break;
                    const auto line=std::string_view(data).substr(pos,eol-pos);
                    pos=eol+1;
                    if(line.empty())continue;
                    if(line.size()>16384){++malformed;continue;}
                    // Bound nesting before constructing a JSON tree from a damaged log.
                    if(std::count(line.begin(),line.end(),'{')+std::count(line.begin(),line.end(),'[')>128){
                        ++malformed;continue;
                    }
                    const auto record=J::parse(line,nullptr,false);
                    if(!record.is_object()){++malformed;continue;}
                    const auto event=record.find("event");
                    if(event==record.end()||!event->is_string())continue;
                    const auto& key=event->get_ref<const std::string&>();
                    if(std::find(events.begin(),events.end(),key)==events.end())continue;
                    const auto writer=record.find("writerPid"),legacy=record.find("pid"),created=record.find("writerProcessCreation100ns");
                    const auto actual=writer==record.end()?legacy:writer;
                    if(actual==record.end()||!actual->is_number_unsigned()||*actual!=pid||
                       created==record.end()||*created!=birth){++unbound;continue;}
                    const bool charge=key=="request-result";
                    const auto detail=record.find(charge?"detail":"details");
                    if(charge&&(detail==record.end()||!detail->is_object())){++malformed;continue;}
                    const auto& body=detail!=record.end()&&detail->is_object()?*detail:record;
                    J row={{"source",name},{"byteEnd",static_cast<unsigned long long>(start)+pos}};
                    for(const char* field:{"ok","supported","batteryPresent","currentLimit","requestedLimit","target","managed","generation",
                        "powerGeneration","motionEnabled","processorReady","active","completed","deviceClassPresent","status",
                        "requestedW","effectiveW","clampedW","hardwareCommandReturned","readbackMatched","exitCode"}){
                        const auto value=body.find(field);
                        if(value!=body.end()&&(value->is_boolean()||value->is_number()||value->is_null()))row[field]=*value;
                    }
                    for(const char* field:{"operation","verification","kind","sourceFamily","mode","phase","provider","readSource","state"}){
                        const auto value=body.find(field);
                        if(value==body.end()||!value->is_string())continue;
                        const auto& s=value->get_ref<const std::string&>();
                        if(s.size()<=48&&s.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.")==std::string::npos)
                            row[field]=s;
                    }
                    if(charge){
                        const auto why=body.find("reason");
                        if(why!=body.end()&&why->is_string()&&!why->get_ref<const std::string&>().empty()){
                            const auto& msg=why->get_ref<const std::string&>();
                            row["reasonClass"]=msg=="未检测到内置电池"?"battery-absent":
                                msg=="当前 EC 或 BIOS 版本尚未通过充电接口校验"?"firmware-gate":
                                msg.starts_with("未找到厂商接口")?"provider-unavailable":
                                msg.starts_with("写入后回读不一致")?"readback-mismatch":
                                msg.starts_with("此设备暂无")||msg.starts_with("此型号的 Windows")?"no-route":"see-source";
                        }
                    }
                    const auto ok=body.find("ok");
                    const char* outcome=ok==body.end()||!ok->is_boolean()?"observed":ok->get<bool>()?"ok":"failed";
                    // Polls must not displace a one-off manual result.
                    const std::string slot=charge&&body.contains("operation")&&body.at("operation")=="set"?"set":key;
                    stream["last"][slot][outcome]=std::move(row);
                    ++found;
                }
            }catch(...){source="analysis-unavailable";}
        }
        stream["matchedRows"]=found;
        stream["unboundOrOtherWriter"]=unbound;
        stream["malformedOrOversize"]=malformed;
    };
    scan("battery-charge-client.log",{"request-result"});
    scan("fan-lifecycle.log",{"fan-activity-boot","fan-activity-update","fan-host-resume-native-trigger","lifecycle.resume-wait-terminal-failed"});
    scan("fan-api.log",{"lifecycle.state","lifecycle.auto-start-failed","api.transport-failure","coordinator.fan-session-ready"});
    scan("gyro-motion.log",{"gyro-motion-config-changed","sensor-initialised","gyro-calibration-result","gyro-status-second","windows-sensor-device-change"});
    scan("tdp.log",{"tdp.helper-result","tdp.completed","tdp.failed","tdp.unverified"});
    return out;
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
