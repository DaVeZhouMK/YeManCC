#pragma once
#include <algorithm>
#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>
#include "sleep_power_state.h"

namespace ymcc {
using ShortcutActionJson = nlohmann::json;
inline bool shortcutDeliveryPowerMatches(const ShortcutActionJson& data,sleeppower::Reader reader,
                                         bool exactPublication) noexcept {
    const auto scope=data.find("powerScope");
    if(scope==data.end()||!scope->is_array()||scope->size()!=3)return false;
    for(const auto& value:*scope)if(!value.is_number_unsigned())return false;
    sleeppower::SharedPowerV1 live;
    if(!sleeppower::capturePower(reader,live)||(*scope)[0]!=live.generation||
        (*scope)[1]!=live.suspendSerial||(*scope)[2]!=live.observedNotificationSequence)return false;
    if(!exactPublication)return true;
    const auto revision=data.find("powerPublicationRevision");
    return revision!=data.end()&&revision->is_number_unsigned()&&*revision==live.publicationRevision;
}
// This mailbox can drain after a notification without a generation change.
inline bool shortcutActionDeliveryCurrent(std::string_view event,const ShortcutActionJson& data,
                                          sleeppower::Reader reader) noexcept {
    const bool tdp=event=="gamepad.tdp-delta";
    const bool frontendButton=event=="input.frontendButton";
    const bool feedback=event=="input.shortcutFeedback";
    const bool exactFeedback=feedback&&data.contains("powerPublicationRevision");
    if(!tdp&&!frontendButton&&!feedback&&event!="input.shortcutAction"&&event!="gamepad.brightness")return true;
    if(feedback){
        const auto scope=data.find("powerScope"),generation=data.find("powerGeneration");
        if(scope==data.end()||!scope->is_array()||scope->size()!=3||generation==data.end()||
            !generation->is_number_unsigned()||*generation!=(*scope)[0])return false;
    }
    return shortcutDeliveryPowerMatches(data,reader,tdp||frontendButton||exactFeedback);
}
inline bool shortcutUiAction(const std::string& id) {
    return id=="os.switchProgram" || id=="monitor.toggle" || id=="display.frameRateControl" || id=="fan.switchPreset" || id=="app.launchQuickApp";
}
inline bool shortcutUiParams(const std::string& id,const ShortcutActionJson& raw,ShortcutActionJson& result) {
    if(!shortcutUiAction(id)||!raw.is_object())return false;
    const auto text=[&](const char* key,const char* fallback)->std::string {
        const auto at=raw.find(key);return at==raw.end()?std::string(fallback):at->is_string()?at->get<std::string>():std::string();
    };
    result=ShortcutActionJson::object();
    if(id=="os.switchProgram")return true;
    if(id=="monitor.toggle") {
        const auto operation=text("operation","toggle");if(operation!="toggle"&&operation!="show"&&operation!="hide")return false;
        result["operation"]=operation;return true;
    }
    if(id=="display.frameRateControl") {
        const auto operation=text("operation","toggle"),fps=text("fps","60");
        static const std::vector<std::string> choices={"15","20","25","30","40","45","50","60","72","90","120","144","165","200","240","300"};
        if((operation!="toggle"&&operation!="set")||std::find(choices.begin(),choices.end(),fps)==choices.end())return false;
        result={{"operation",operation},{"fps",fps}};return true;
    }
    if(id=="fan.switchPreset") {
        const auto preset=text("preset","next");if(preset!="next"&&preset!="soft"&&preset!="balanced"&&preset!="aggressive")return false;
        result["preset"]=preset;return true;
    }
    const auto app=text("appPath","");if(app.empty()||app.size()>8192)return false;
    for(unsigned char c:app)if(c<32)return false;
    result["appPath"]=app;return true;
}
inline bool shortcutFeedbackState(const std::string& state) {
    return state=="applied"||state=="saved"||state=="pending"||state=="failed";
}
inline bool shortcutFeedbackText(const ShortcutActionJson& value,size_t max) {
    if(!value.is_string())return false;const auto text=value.get<std::string>();if(text.empty()||text.size()>max)return false;
    for(unsigned char c:text)if(c<32)return false;return true;
}

// At most 16 pending one-shot requests. No worker, hook or timer. Only the
// original serial dispatcher issues requests; claims and results recheck its guard.
class ShortcutActionMailbox {
public:
    struct PowerScope {
        uint64_t generation=0,suspendSerial=0,notificationSequence=0;
        bool operator==(const PowerScope&) const = default;
    };
private:
    struct Entry { ShortcutActionJson wire; uint64_t deadline=0; std::function<bool()> current; bool claimed=false; };
    std::mutex mutex_;
    std::unordered_map<std::string,Entry> pending_;
    uint64_t sequence_=0;
    PowerScope power_;
    std::string session_;
public:
    explicit ShortcutActionMailbox(std::string session):session_(std::move(session)){}
private:
    ShortcutActionJson issueNormalized(const std::string& action,ShortcutActionJson params,PowerScope power,uint64_t revision,uint64_t tick,int64_t unixMs,std::function<bool()> current,bool publishPowerScope,uint64_t publicationRevision=0) {
        std::lock_guard<std::mutex> lock(mutex_);
        if(power!=power_) {
            // An older issuer that passed its guard before the boundary must
            // not evict tickets already issued in the newer public scope.
            if(power.generation<power_.generation||power.suspendSerial<power_.suspendSerial||
               power.notificationSequence<power_.notificationSequence)return {};
            pending_.clear();
            power_=power;
        }
        for(auto it=pending_.begin();it!=pending_.end();)if(it->second.deadline<=tick)it=pending_.erase(it);else ++it;
        if(pending_.size()>=16)return {};
        const std::string id=session_+":"+std::to_string(++sequence_);
        ShortcutActionJson wire={{"schemaVersion",1},{"id",id},{"actionId",action},{"params",std::move(params)},
            {"powerGeneration",power.generation},{"inputRevision",revision},{"issuedAtUnixMs",unixMs},{"expiresAtUnixMs",unixMs+30000}};
        if(publishPowerScope)wire["powerScope"]=ShortcutActionJson::array({power.generation,power.suspendSerial,power.notificationSequence});
        if(publicationRevision)wire["powerPublicationRevision"]=publicationRevision;
        pending_.emplace(id,Entry{wire,tick+30000,std::move(current),false});return wire;
    }
    ShortcutActionJson issueUi(const std::string& action,const ShortcutActionJson& raw,PowerScope power,uint64_t revision,uint64_t tick,int64_t unixMs,std::function<bool()> current,bool publishPowerScope) {
        ShortcutActionJson params;if(!shortcutUiParams(action,raw,params))return {};
        return issueNormalized(action,std::move(params),power,revision,tick,unixMs,std::move(current),publishPowerScope);
    }
public:
    ShortcutActionJson issue(const std::string& action,const ShortcutActionJson& raw,PowerScope power,uint64_t revision,uint64_t tick,int64_t unixMs,std::function<bool()> current) {
        return issueUi(action,raw,power,revision,tick,unixMs,std::move(current),true);
    }
    ShortcutActionJson issue(const std::string& action,const ShortcutActionJson& raw,uint64_t generation,uint64_t revision,uint64_t tick,int64_t unixMs,std::function<bool()> current) {
        return issueUi(action,raw,PowerScope{generation},revision,tick,unixMs,std::move(current),false);
    }
    ShortcutActionJson issueResultTicket(const std::string& action,PowerScope power,uint64_t revision,uint64_t tick,int64_t unixMs,std::function<bool()> current,uint64_t publicationRevision=0) {
        if(action!="power.tdpAdjust")return {};
        return issueNormalized(action,ShortcutActionJson::object(),power,revision,tick,unixMs,std::move(current),true,publicationRevision);
    }
    ShortcutActionJson claim(const std::string& id,uint64_t tick) {
        std::function<bool()> current;
        {std::lock_guard<std::mutex> lock(mutex_);const auto at=pending_.find(id);if(at==pending_.end()||at->second.deadline<=tick)return {};current=at->second.current;}
        if(!current||!current())return {};
        std::lock_guard<std::mutex> lock(mutex_);const auto at=pending_.find(id);if(at==pending_.end()||at->second.deadline<=tick)return {};
        at->second.claimed=true;return at->second.wire;
    }
    ShortcutActionJson complete(const std::string& id,const ShortcutActionJson& outcome,uint64_t tick,int64_t unixMs) {
        if(!outcome.is_object()||!outcome.contains("state")||!outcome["state"].is_string()||!shortcutFeedbackState(outcome["state"].get<std::string>())||
            !outcome.contains("title")||!shortcutFeedbackText(outcome["title"],192)||!outcome.contains("message")||!shortcutFeedbackText(outcome["message"],768))return {};
        Entry entry;
        {std::lock_guard<std::mutex> lock(mutex_);const auto at=pending_.find(id);if(at==pending_.end()||!at->second.claimed||at->second.deadline<=tick)return {};
            entry=at->second;pending_.erase(at);}
        if(!entry.current||!entry.current())return {};
        const auto state=outcome["state"].get<std::string>();
        ShortcutActionJson feedback={{"schemaVersion",1},{"id",id+":result"},{"actionId",entry.wire["actionId"]},{"origin","controller-shortcut"},
            {"state",state},{"title",outcome["title"]},{"message",outcome["message"]},{"occurredAtUnixMs",unixMs},
            {"expiresAtUnixMs",unixMs+(state=="failed"?5000:2500)},{"powerGeneration",entry.wire["powerGeneration"]},
            {"presentation",{{"fullscreen",true},{"leftMonitor",true}}}};
        for(const auto* field:{"powerScope","powerPublicationRevision"})
            if(const auto at=entry.wire.find(field);at!=entry.wire.end())feedback[field]=*at;
        if(outcome.contains("value")&&outcome["value"].is_object()&&outcome["value"].contains("text")&&shortcutFeedbackText(outcome["value"]["text"],288)) {
            const auto& raw=outcome["value"];ShortcutActionJson value={{"text",raw["text"]}};
            if(raw.contains("number")&&raw["number"].is_number())value["number"]=raw["number"];
            if(raw.contains("unit")&&shortcutFeedbackText(raw["unit"],48))value["unit"]=raw["unit"];
            if (entry.wire["actionId"] == "power.tdpAdjust" && raw.contains("min") && raw["min"].is_number() &&
                raw.contains("max") && raw["max"].is_number() && value.contains("number") && value.value("unit", "") == "W") {
                const double min = raw["min"].get<double>(), max = raw["max"].get<double>();
                const double level = value["number"].get<double>();
                if (min >= 0 && min < max && max <= 150 && level >= min && level <= max) {
                    value["min"] = min;
                    value["max"] = max;
                }
            }
            feedback["value"]=std::move(value);
        }
        return feedback;
    }
    size_t size(){std::lock_guard<std::mutex> lock(mutex_);return pending_.size();}
};
}
