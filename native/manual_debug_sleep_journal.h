#pragma once
#include "manual_debug_sleep_study.h"
namespace ymcc::manualdebug {
struct StudyJournal {
    using J=nlohmann::json;
    static constexpr const char* key="temporarySleepStudyV1";
    static J create(const SleepStudyEdit::State& s,const J& patch){
        J before=J::object();
        for(const auto& [k,v]:patch.items()){
            if(s.saved.at(k)==v)throw std::logic_error("study-no-change");
            before[k]=s.saved.at(k);
        }
        return {{"before",before},{"after",patch},{"birth",std::to_string(s.birth)},{"grant",std::to_string(s.grant)}};
    }
    // Validate the whole journal before returning even one field. No paths or
    // IPC commands are interpreted. Manual changes always win.
    static J rollback(const J& saved){
        const auto& record=saved.at(key);
        const auto& before=record.at("before");
        const auto& after=record.at("after");
        if(!record.is_object()||record.size()!=4||!record.at("birth").is_string()||
           !record.at("grant").is_string()||!before.is_object()||!after.is_object()||
           before.size()!=after.size()||before.size()>6)throw std::logic_error("study-journal");
        SleepStudyEdit validation({1,1,1,before,before,true},after,1);
        J result=J::object();
        for(const auto& [k,v]:after.items()){
            if(before.at(k)==v)throw std::logic_error("study-journal");
            if(saved.contains(k)&&saved.at(k)==v)result[k]=before.at(k);
        }
        return result;
    }
    static void carry(const J& saved,J& next,const J& intent){
        if(!saved.contains(key))return;
        auto record=saved.at(key);
        const auto owned=rollback(saved);
        for(const auto& [k,v]:saved.at(key).at("after").items()){
            if(!owned.contains(k)||intent.contains(k)||!next.contains(k)||next.at(k)!=v){
                record.at("before").erase(k);
                record.at("after").erase(k);
            }
        }
        if(!record.at("after").empty())next[key]=std::move(record);
    }
};
}
