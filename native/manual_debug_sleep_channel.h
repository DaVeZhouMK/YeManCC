#pragma once
#include "manual_debug_sleep_study.h"
#include <memory>

namespace ymcc::manualdebug {
// Per-session only. No persistent grant, raw command dispatcher or power actions.
// The owner must recheck lifetime and serialize the complete compare-and-save.
class SleepStudyPort {
public:
    using State=SleepStudyEdit::State;
    using J=nlohmann::json;
    virtual ~SleepStudyPort()=default;
    // Called once on last reference, never on an ordinary per-command pipe disconnect.
    virtual void retire()noexcept {}
    virtual State read()=0;
    virtual State apply(const State& expected,const J& patch,bool restoring)=0;
    virtual std::uint64_t now()=0;
    virtual std::uint64_t expires()const=0;
    virtual std::uint64_t grantId()const=0;
    virtual bool active()const=0;
};
class SleepStudyChannel {
    using J=nlohmann::json;
    std::shared_ptr<SleepStudyPort> port;
    std::unique_ptr<SleepStudyEdit> edit;
    bool uncertain=false;
    static J denied(){return {{"ok",false},{"error","study-unavailable"}};}
public:
    explicit SleepStudyChannel(std::shared_ptr<SleepStudyPort> p):port(std::move(p)){}
    SleepStudyChannel(const SleepStudyChannel&)=delete;
    SleepStudyChannel& operator=(const SleepStudyChannel&)=delete;
    ~SleepStudyChannel(){if(port&&(edit||uncertain))port->retire();}
    // Called only by the session's single worker, after session authentication.
    J request(const J& req){
        if(!port||!port->active()||uncertain)return denied();
        const auto op=req.at("op").get<std::string>();
        const bool restore=op=="study.restore",set=op=="study.set";
        if((!set&&!restore&&op!="study.read")||req.size()!=(set?5u:restore?4u:2u))return denied();
        auto s=port->read();
        if(!s.awake||!s.birth||!s.revision||!s.grant||s.grant!=port->grantId()||
           s.runtime!=s.saved||!s.runtime.is_object())return denied();
        if(!restore&&(!port->now()||port->now()>=port->expires()))return denied();
        if(set||restore){
            if(req.value("revision",J())!=std::to_string(s.revision)||
               req.value("grant",J())!=std::to_string(s.grant))return denied();
            if(set){
                if(edit||!req.contains("patch"))return denied();
                edit=std::make_unique<SleepStudyEdit>(s,req.at("patch"),port->expires());
            }else if(!edit)return denied();
            const auto patch=set?edit->stage(s,port->now()):edit->restore(s);
            // A thrown save may have persisted. Never replay on ambiguous receipt.
            uncertain=true;
            s=port->apply(s,patch,restore);
            if(set)edit->acknowledge(s);
            else {edit->finish(s);edit.reset();}
            uncertain=false;
        }
        return {{"ok",true},{"grant",std::to_string(s.grant)},{"revision",std::to_string(s.revision)},
                {"settings",s.runtime},{"pendingRestore",bool(edit)}};
    }
};
}
