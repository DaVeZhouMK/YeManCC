#pragma once
// This generation can identify its executing native literal. Earlier versions
// cannot. The first VERIFIED running marked build is the one-time migration
// boundary; no old updater fields or fabricated predecessor SHA are needed.
// Caller verifies actual code + sealed installed artifact. JSON policy alone
// never trusts a public buildId, a version string or a disk-only receipt.
#include "decky_build_recovery_contract.h"
namespace ymcc::deckyupgrade::running {
using Json=nlohmann::json;
struct Build {std::string id,sha256,version;};
inline bool build(const Build& b){detail::Version v{};return detail::hash(b.id)&&detail::hash(b.sha256)&&detail::version(b.version,v);}
inline bool valid(const Json& history) {
    try {
        if (!detail::keys(history, {"schema", "owner", "exePath", "current", "maximumVersion", "builds"}) ||
            history.at("schema") != 1 || history.at("owner") != "YMCC.DeckyRunningBuildRecovery") return false;
        const auto& exe = history.at("exePath").get_ref<const std::string&>();
        const auto& current = history.at("current").get_ref<const std::string&>();
        const auto& builds = history.at("builds");
        if (!detail::text(exe, 32768) || !builds.is_object() || builds.empty() || !builds.contains(current)) return false;

        detail::Version maximum{}, observed{};
        if (!detail::version(history.at("maximumVersion").get_ref<const std::string&>(), maximum)) return false;
        for (auto it = builds.begin(); it != builds.end(); ++it) {
            const auto& entry = it.value();
            detail::Version version{};
            if (!detail::keys(entry, {"sha256", "version", "granted", "retired", "steamTicket", "page", "bpm"}) ||
                !detail::hash(it.key()) || !detail::hash(entry.at("sha256").get_ref<const std::string&>()) ||
                !detail::version(entry.at("version").get_ref<const std::string&>(), version) ||
                !entry.at("granted").is_boolean() || !entry.at("retired").is_boolean()) return false;
            if (version > observed) observed = version;
            if (it.key() != current && entry.at("retired") != true) return false;

            const auto& steam = entry.at("steamTicket").get_ref<const std::string&>();
            if (!steam.empty() && !detail::ticket(steam)) return false;
            for (bool reopen : {false, true}) {
                const auto& slot = entry.at(reopen ? "bpm" : "page");
                if (slot.is_null()) continue;
                if (entry.at("granted") != true || steam.empty() || !detail::reservation(slot, reopen, steam)) return false;
            }
            if (steam.empty() != (entry.at("page").is_null() && entry.at("bpm").is_null())) return false;
        }
        return observed == maximum;
    } catch (...) {
        return false;
    }
}
// True only when observing this build would leave a valid history unchanged.
inline bool alreadyObserved(const Json& history, const Build& current, const std::string& exe) {
    try {
        if (history.at("current") != current.id || history.at("exePath") != exe) return false;
        const auto& row = history.at("builds").at(current.id);
        if (row.at("sha256") != current.sha256 || row.at("version") != current.version) return false;
        // Valid history retires every other row and has a canonical maximum.
        // A rollback observation would also retire its own row.
        return (row.at("retired") == true || history.at("maximumVersion") == current.version) && valid(history);
    } catch (...) {
        return false;
    }
}
inline Json observe(Json h,const Build& b,const std::string& exe){try{
    if(!build(b)||!detail::text(exe,32768))return nullptr;
    const bool initial=h.is_object()&&h.empty();
    if(!initial&&(!valid(h)||h.at("exePath")!=exe))return nullptr;
    if(initial)h={{"schema",1},{"owner","YMCC.DeckyRunningBuildRecovery"},{"exePath",exe},{"current",b.id},{"maximumVersion",b.version},{"builds",Json::object()}};
    detail::Version incoming{},highest{};detail::version(b.version,incoming);detail::version(h.at("maximumVersion").get<std::string>(),highest);
    auto& builds=h["builds"];const bool seen=builds.contains(b.id);bool knownDigest=false;
    for(auto it=builds.begin();it!=builds.end();++it){
        if(it.value().at("sha256")==b.sha256)knownDigest=true;
        if(it.key()!=b.id)it.value()["retired"]=true;
    }
    if(seen){if(builds[b.id].at("sha256")!=b.sha256||builds[b.id].at("version")!=b.version)return nullptr;}
    else builds[b.id]={{"sha256",b.sha256},{"version",b.version},{"granted",!knownDigest&&incoming>=highest},
        {"retired",incoming<highest},{"steamTicket",""},{"page",nullptr},{"bpm",nullptr}};
    if(incoming<highest)builds[b.id]["retired"]=true;
    if(incoming>highest)h["maximumVersion"]=b.version;
    h["current"]=b.id;
    if(!valid(h))return nullptr;
    return h;
}catch(...){return nullptr;}}
inline Json reserve(Json h,const Build& b,const std::string& exe,bool reopen,const std::string& steam,const Json& prior,const Json& next){try{
    if(!valid(h)||!build(b)||h.at("exePath")!=exe||h.at("current")!=b.id||!detail::ticket(steam)||!detail::ledgers(prior,next,reopen,steam))return nullptr;
    auto& x=h["builds"][b.id];const auto bound=x.at("steamTicket").get<std::string>();
    if(x.at("sha256")!=b.sha256||x.at("version")!=b.version||x.at("granted")!=true||x.at("retired")!=false||
       (!bound.empty()&&bound!=steam)||!x.at(reopen?"bpm":"page").is_null())return nullptr;
    x["steamTicket"]=steam;x[reopen?"bpm":"page"]={{"steamTicket",steam},{"priorLedger",prior},{"reservedLedger",next}};
    return valid(h)?h:Json(nullptr);
}catch(...){return nullptr;}}
// Both files carry the whole permanent history. A partial publish may leave one
// older copy; merge only monotonic facts (seen ids, retired and consumed slots).
// Never infer a fresh grant from a missing/corrupt/conflicting side.
inline Json reconcile(const Json& a,const Json& b,const Build& current,const std::string& exe){try{
    const bool ma=a.is_object()&&a.empty(),mb=b.is_object()&&b.empty();
    if(ma&&mb)return Json::object();
    if((!ma&&(!valid(a)||a.at("exePath")!=exe))||(!mb&&(!valid(b)||b.at("exePath")!=exe)))return nullptr;
    if(ma)return b;if(mb)return a;
    Json h=a;
    for(auto it=b.at("builds").begin();it!=b.at("builds").end();++it){
        if(!h["builds"].contains(it.key())){h["builds"][it.key()]=it.value();continue;}
        auto& left=h["builds"][it.key()];const auto& right=it.value();
        for(const auto* key:{"sha256","version","granted"})if(left.at(key)!=right.at(key))return nullptr;
        left["retired"]=left.at("retired").get<bool>()||right.at("retired").get<bool>();
        const auto ls=left.at("steamTicket").get<std::string>(),rs=right.at("steamTicket").get<std::string>();
        if(!ls.empty()&&!rs.empty()&&ls!=rs)return nullptr;
        if(ls.empty())left["steamTicket"]=rs;
        for(const auto* slot:{"page","bpm"}){
            if(!left.at(slot).is_null()&&!right.at(slot).is_null()&&left.at(slot)!=right.at(slot))return nullptr;
            if(left.at(slot).is_null())left[slot]=right.at(slot);
        }
    }
    if(h["builds"].contains(current.id))h["current"]=current.id;
    detail::Version maximum{};std::string highest;
    for(auto it=h["builds"].begin();it!=h["builds"].end();++it){
        detail::Version v{};detail::version(it.value().at("version").get<std::string>(),v);
        if(highest.empty()||v>maximum){maximum=v;highest=it.value().at("version").get<std::string>();}
        if(it.key()!=h.at("current").get_ref<const std::string&>())it.value()["retired"]=true;
    }
    h["maximumVersion"]=highest;
    if(!valid(h))return nullptr;
    return h;
}catch(...){return nullptr;}}
} // namespace ymcc::deckyupgrade::running
