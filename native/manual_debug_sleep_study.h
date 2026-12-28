#pragma once
#include <json.hpp>
#include <cstdint>
#include <stdexcept>

namespace ymcc::manualdebug {
// No pipe or IPC dispatch here. Caller holds the settings owner's write lock
// across validation and commit. Revisions must advance on human edits, even ABA.
class SleepStudyEdit {
    using J=nlohmann::json;
    using Tick=std::uint64_t;
public:
    struct State {
        Tick birth, grant, revision;
        J runtime, saved;
        bool awake;
    };
private:
    State base;
    Tick deadline;
    J desired, undo=J::object();
    Tick committed=0;
    bool closed=false;
    static void check(bool ok){if(!ok)throw std::logic_error("sleep-study-conflict");}
    static bool valid(const std::string& k,const J& v){
        if(k=="mode")return v=="custom"||v=="off";
        if(k=="sleepBluetooth")return v=="temporary"||v=="keep"||v=="off";
        return v.is_boolean()&&(k=="retryOnEntryFailure"||k=="retryOnSleepTimeout"||
            k=="retryOnNonUserWake"||k=="pauseGameOnSleep");
    }
    void owner(const State& s)const{
        check(!closed&&s.awake&&s.birth==base.birth&&s.grant==base.grant&&s.runtime==s.saved);
    }
public:
    SleepStudyEdit(const State& s,const J& patch,Tick until):base(s),deadline(until),desired(s.runtime){
        check(s.birth&&s.grant&&s.revision&&s.runtime.is_object()&&patch.is_object()&&!patch.empty());
        owner(s);
        for(const auto& [k,v]:patch.items()){
            check(valid(k,v)&&desired.contains(k)&&valid(k,desired.at(k)));
            if(v!=desired.at(k)){undo[k]=desired.at(k);desired[k]=v;}
        }
        check(!undo.empty());
    }
    SleepStudyEdit(const SleepStudyEdit&)=delete;
    SleepStudyEdit& operator=(const SleepStudyEdit&)=delete;
    J stage(const State& s,Tick now)const{
        owner(s);
        check(!committed&&now&&now<deadline&&s.revision==base.revision&&s.runtime==base.runtime);
        J patch=J::object();
        for(const auto& i:undo.items())patch[i.key()]=desired.at(i.key());
        return patch;
    }
    void acknowledge(const State& s){
        owner(s);
        check(!committed&&s.revision>base.revision&&s.runtime==desired);
        committed=s.revision;
    }
    // Expiry cannot authorize new edits; the original owner may still roll back.
    J restore(const State& s)const{
        owner(s);
        check(committed&&s.revision==committed&&s.runtime==desired);
        return undo;
    }
    void finish(const State& s){
        owner(s);
        check(committed&&s.revision>committed&&s.runtime==base.runtime);
        closed=true;
    }
};
}

