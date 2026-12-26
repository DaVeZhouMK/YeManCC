#pragma once
// One-shot policy. No Windows APIs, threads, timers or implicit startup actions.
// The write-ahead journal is REQUIRED recovery evidence, never a verbose-log gate.
#include "json.hpp"
#include <algorithm>
#include <cstdint>
#include <functional>
#include <iterator>
#include <set>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace ymcc { namespace staticwake {
using Json = nlohmann::json;
struct SoftwareSnapshotFailure {std::string error;std::uint64_t attempts=0;Json nameMismatch;};
// Explicit global-query failure scope. An ordinary item validation/write failure
// must not trip this circuit. Never retains successful values. No clock/thread.
class SoftwareSnapshotCircuit {
    SoftwareSnapshotFailure state_;
    bool stopped_=false;
public:
    void reset() {state_={};stopped_=false;}
    bool failure(SoftwareSnapshotFailure& out) const {if(!stopped_)return false;out=state_;return true;}
    // REQUIRED ordinary end-of-operation evidence; never performs a query or reset.
    Json evidence() const {
        // Retirement still blocks reuse; it is not a failed global query.
        const bool retired=stopped_&&(state_.error=="operation-canceled"||state_.error=="operation-deadline-180s");
        Json out={{"loadAttempts",state_.attempts},{"stoppedOnGlobalFailure",stopped_&&!retired},
            {"attemptScope","loader-invocations-including-caller-validation;not-powercfg-process-count"}};
        if(retired)out["operationStop"]=state_.error;
        else if(stopped_)out["firstFailure"]=state_.error;
        return out;
    }
    template<class Load> bool query(Load load,std::string& error) {
        if(stopped_){error=state_.error;return false;}
        ++state_.attempts;std::string why;
        if(load(why)){error.clear();return true;}
        stopped_=true;state_.error=why.empty()?"global-software-snapshot-unavailable":std::move(why);
        error=state_.error;return false;
    }
};
struct Ports {
    // Missing file returns a null document; any other read/parse error fails closed.
    std::function<bool(Json&, std::string&)> load;
    // Atomically replace + flush. Returning true promises durable bytes.
    std::function<bool(const Json&, std::string&)> persist;
    std::function<bool(Json&, Json&, Json&, std::string&)> collect;
    std::function<bool(const Json&, Json&, std::string&)> read;
    std::function<bool(const Json&, const Json&, std::string&)> write;
    std::function<std::uint64_t()> monotonicMs;
    std::function<std::uint64_t()> epoch;
    std::function<bool()> sourceReady;
    std::function<bool()> canceled; // optional, cheap read-only generation/sleep predicate
    // Planning only. Never substitutes for fresh prewrite/readback or OFF reads.
    std::function<bool(const Json&, Json&, std::string&)> observe;
    std::function<void()> beginOperation; // invalidates observations + failure circuit
    // Explicitly global snapshot failures only; absent means ordinary item errors.
    std::function<bool(SoftwareSnapshotFailure&)> softwareSnapshotFailure;
    // Optional same durable write when only scan metadata changed since the last save.
    std::function<bool(const Json&, std::string&)> persistScanProgress;
    std::function<void(const Json&)> beforeRestore;
    std::function<void(Json&)> prioritizeReopened;
    // Same durable save, only the last scan entry was appended or replaced.
    std::function<bool(const Json&, std::string&)> persistScanTail;
    // One existing entry changed. Still commit the complete journal.
    std::function<bool(const Json&, std::string&,std::size_t)> persistScanRow;
};
// Bounded observations, with no timer, worker or state shared across operations.
// By default, values and failures may be reused for up to 64 items / 1000ms.
// The caller must still obtain a fresh read before and after every write.
// Kept here so the injected mock and native ports consume the same cache code.
template<class T> class ObservationCache {
    T value_{};
    std::string error_;
    std::uint64_t sampledAt_=0;
    unsigned uses_=0;
    bool present_=false,ok_=false;
public:
    static constexpr std::uint64_t maxAgeMs=1000;
    static constexpr unsigned maxUses=64;
    void invalidate() {present_=false;ok_=false;uses_=0;value_=T{};error_.clear();}
    template<class Load> bool refresh(std::uint64_t now,Load load,std::string& error) {
        invalidate();T next{};std::string why;
        const bool ok=load(next,why);
        value_=std::move(next);error_=std::move(why);sampledAt_=now;uses_=1;present_=true;ok_=ok;
        if(!ok_&&error_.empty())error_="observation-snapshot-unavailable";
        error=ok_?std::string{}:error_;return ok_;
    }
    template<class Load> bool observe(std::uint64_t now,Load load,std::string& error,
        std::uint64_t ageMs=maxAgeMs,unsigned limit=maxUses) {
        if(!present_||now<sampledAt_||now-sampledAt_>=ageMs||uses_>=limit)return refresh(now,std::move(load),error);
        ++uses_;error=ok_?std::string{}:error_;return ok_;
    }
    const T& value() const {return value_;}
};
inline bool callerMatches(std::string_view name,std::string_view expected) noexcept {
    if(name.size()!=expected.size())return false;
    for(std::size_t i=0;i<name.size();++i){
        char c=name[i];
        if(c>='A'&&c<='Z')c=static_cast<char>(c-'A'+'a');
        if(c!=expected[i])return false;
    }
    return true;
}
inline bool fanHostProcessName(std::string_view name) {
    return callerMatches(name,"yemanfanhost.exe");
}
inline std::string_view callerField(const Json& object,const char* key) {
    const auto it=object.find(key);
    if(it==object.end())return {};
    // Preserve value() type errors for malformed fields.
    if(!it->is_string())(void)object.value(key,std::string{});
    return it->get_ref<const std::string&>();
}
inline bool protectedFanProcess(const Json& item) {
    if(!item.is_object()||callerField(item,"kind")!="software")return false;
    const auto target=item.find("target");
    return target!=item.end()&&target->is_object()&&callerField(*target,"type")=="PROCESS"&&
        fanHostProcessName(callerField(*target,"name"));
}
// Ordering only: keep every existing caller, readback and ownership gate.
// Timers/devices lead; Steam precedes the large ordinary software tail so it
// cannot be starved by process enumeration order within the one-shot budget.
inline bool preferredSoftwareCaller(const Json& item) {
    if(!item.is_object()||callerField(item,"kind")!="software")return false;
    const auto target=item.find("target");
    if(target==item.end()||!target->is_object())return false;
    const auto type=callerField(*target,"type"),name=callerField(*target,"name");
    return type=="PROCESS"?(callerMatches(name,"steam.exe")||callerMatches(name,"steamwebhelper.exe")||callerMatches(name,"steamservice.exe")):
        type=="SERVICE"&&callerMatches(name,"steam client service");
}
inline void orderScanCandidates(Json& items) {
    const auto afterTimers=std::stable_partition(items.begin(),items.end(),[](const Json& item){return item.value("kind",std::string{})=="timers";});
    const auto afterDevices=std::stable_partition(afterTimers,items.end(),[](const Json& item){return item.value("kind",std::string{})=="devices";});
    std::stable_partition(afterDevices,items.end(),preferredSoftwareCaller);
}
inline Json emptyJournal() {
    return {{"schema",1},{"owner","ymcc.static-wake.v1"},{"enabled",false},
        {"lastScanEpoch",0},{"scanInProgress",false},{"entries",Json::array()},{"history",Json::array()},
        {"protectedDevices",Json::array()},{"protectedSoftware",Json::array()},{"scanErrors",Json::array()}};
}
inline bool valueValidForKind(std::string_view kind,const Json& value) {
    if(kind=="devices")return value.is_boolean();
    if(kind=="timers")return value.is_number_unsigned() ? value.get<std::uint64_t>()<=0xffffffffULL : (value.is_number_integer() && value.get<std::int64_t>()>=0 && value.get<std::int64_t>()<=0xffffffffLL);
    if(kind!="software"||!value.is_array()||value.size()>3)return false;
    unsigned seen=0;
    for(const auto& v:value) {
        if(!v.is_string())return false;
        const auto& flag=v.get_ref<const std::string&>();
        const unsigned bit=flag=="AWAYMODE"?1u:flag=="DISPLAY"?2u:flag=="SYSTEM"?4u:0u;
        if(!bit||(seen&bit))return false;
        seen|=bit;
    }
    return true;
}
inline bool valueValid(const Json& item,const Json& value) {
    return valueValidForKind(item.value("kind",std::string{}),value);
}
// Only a spelling check. The original name and instance must still pass a
// fresh device read, including unique-label resolution, before any retry.
inline bool sameDeviceTargetCasing(const Json& saved,const Json& found) {
    if(!saved.is_object()||!found.is_object()||saved.size()!=2||found.size()!=2)return false;
    const auto fold=[](unsigned char c){return c>='A'&&c<='Z'?c-'A'+'a':c;};
    for(const char* field:{"name","instanceId"}) {
        const auto a=saved.find(field),b=found.find(field);
        if(a==saved.end()||b==found.end()||!a->is_string()||!b->is_string())return false;
        const auto& x=a->get_ref<const std::string&>();
        const auto& y=b->get_ref<const std::string&>();
        if(x.empty()||x.size()!=y.size()||x.find('\0')!=std::string::npos||
           !std::equal(x.begin(),x.end(),y.begin(),[&](char l,char r){return fold(l)==fold(r);}))return false;
    }
    return true;
}
inline const std::string* validatedItemFields(const Json* key,const Json* name,const Json* kind,
    const Json* target,const Json* expected,std::string_view* validKey) {
    if(!key||!key->is_string()||key->get_ref<const std::string&>().empty()||
        !name||!name->is_string()||!kind||!kind->is_string()||!target||!target->is_object()||!expected)return nullptr;
    const auto& label=kind->get_ref<const std::string&>();
    if(!valueValidForKind(label,*expected))return nullptr;
    if(validKey)*validKey=key->get_ref<const std::string&>();
    return &label;
}
inline const std::string* validatedItemKind(const Json& item,std::string_view* validKey=nullptr) {
    if(!item.is_object())return nullptr;
    const auto field=[&](const char* name)->const Json* {
        const auto it=item.find(name);
        return it==item.end()?nullptr:&*it;
    };
    return validatedItemFields(field("key"),field("name"),field("kind"),field("target"),field("expected"),validKey);
}
inline bool itemValid(const Json& item) {return validatedItemKind(item)!=nullptr;}
class Policy {
    Ports p_;
    Json j_=emptyJournal();
    std::string error_;
    enum class JournalStop { None, CanceledOrDeadline, PersistFailed };
    bool loaded_=false;
    JournalStop journalStop_=JournalStop::None;
    std::uint64_t deadline_=0;
    std::size_t softwarePlanned_=0;
    std::size_t softwareVisited_=0;
    bool softwareStopped_=false;
    struct ScanPlan {
        enum class Row : unsigned char { InvalidOrDuplicate, Software, Other };
        struct Candidate { Row row; std::size_t retained=std::string_view::npos; };
        struct KeyInfo { std::size_t firstRow; bool software=false; };
        std::vector<Candidate> rows;
        // Views borrow keys from the immutable candidate list, never the mutable journal.
        std::unordered_map<std::string_view,KeyInfo> listed;
    };
    ScanPlan planCandidates(const Json& items,bool ownedOnly=false) {
        softwarePlanned_=0;softwareVisited_=0;softwareStopped_=false;
        ScanPlan plan;
        if(!ownedOnly){plan.rows.reserve(items.size());plan.listed.reserve(items.size());}
        for(const auto& item:items) {
            if(ownedOnly&&!item.value("owned",false))continue;
            std::string_view key;
            const auto* kind=validatedItemKind(item,&key);
            const bool software=kind&&*kind=="software";
            if(ownedOnly&&!software)continue;
            auto row=ScanPlan::Row::InvalidOrDuplicate;
            if(kind) {
                auto [it,first]=plan.listed.try_emplace(key,ScanPlan::KeyInfo{plan.rows.size()});
                // Coverage counts distinct software keys even on a cross-kind collision.
                if(software&&!it->second.software){it->second.software=true;++softwarePlanned_;}
                if(first)row=software?ScanPlan::Row::Software:ScanPlan::Row::Other;
            }
            if(!ownedOnly)plan.rows.push_back({row});
        }
        return plan;
    }
    bool globalSoftwareFailure(const Json& item,const char* phase,const std::string& itemError={}) {
        if(item["kind"]!="software"||!p_.softwareSnapshotFailure)return false;
        SoftwareSnapshotFailure failure;if(!p_.softwareSnapshotFailure(failure))return false;
        if(softwareStopped_)return true;
        softwareStopped_=true;
        const auto unvisited=softwarePlanned_>softwareVisited_?softwarePlanned_-softwareVisited_:0;
        // REQUIRED ordinary recovery/coverage evidence: one global failure record,
        // not one false write-failure and whole-journal flush per affected caller.
        Json aggregate={{"kind","software"},{"scope","global-software-snapshot"},{"error","global-software-snapshot: "+failure.error},
            {"queryAttempts",failure.attempts},{"phase",phase},{"firstAffectedKey",item["key"]},
            {"planned",softwarePlanned_},{"visited",softwareVisited_},{"unvisited",unvisited},{"affected",unvisited+1},
            {"coverage","UNKNOWN"},{"writeFailuresClaimed",false},{"retry","next-independent-operation"}};
        if(failure.nameMismatch.is_object())aggregate["nameMismatchV1"]=failure.nameMismatch;
        if(!itemError.empty())aggregate["itemError"]=itemError;
        appendScanError(std::move(aggregate));
        return true;
    }
    bool time() const {return (!p_.canceled||!p_.canceled())&&p_.monotonicMs()<deadline_;}
    bool requireJournalTime() {
        if(time())return true;
        error_="operation-canceled-or-deadline";journalStop_=JournalStop::CanceledOrDeadline;return false;
    }
    bool persist(const Json& next,bool progressOnly=false,bool scanTail=false,
                 std::size_t changed=std::string::npos) {
        if(!requireJournalTime())return false;
        std::string e;
        const auto& write=scanTail&&p_.persistScanTail?p_.persistScanTail:
            progressOnly&&p_.persistScanProgress?p_.persistScanProgress:p_.persist;
        const bool committed=changed!=std::string::npos&&p_.persistScanRow?
            p_.persistScanRow(next,e,changed):write(next,e);
        if(!committed){
            if(e=="operation-canceled"||e=="operation-deadline-180s"){
                error_=std::move(e);journalStop_=JournalStop::CanceledOrDeadline;
            }else{
                error_="journal-persist: "+e;journalStop_=JournalStop::PersistFailed;
            }
            return false;
        }
        return true;
    }
    bool save(Json next) {
        if(!persist(next))return false;
        j_=std::move(next);return true;
    }
    // This journal is private to one synchronous operation. Keep only the
    // replaced fields alive until the write-ahead snapshot commits.
    class JournalFieldEdit {
        Json& field_;
        Json previous_;
        bool committed_=false;
    public:
        JournalFieldEdit(Json& field,Json replacement) noexcept
            :field_(field),previous_(std::move(replacement)){field_.swap(previous_);}
        JournalFieldEdit(const JournalFieldEdit&)=delete;
        JournalFieldEdit& operator=(const JournalFieldEdit&)=delete;
        ~JournalFieldEdit(){if(!committed_)field_.swap(previous_);}
        void commit() noexcept {committed_=true;}
    };
    bool saveScanProgress(Json errors,Json protectedDevices,Json protectedSoftware) {
        JournalFieldEdit errorEdit(j_["scanErrors"],std::move(errors));
        JournalFieldEdit deviceEdit(j_["protectedDevices"],std::move(protectedDevices));
        JournalFieldEdit softwareEdit(j_["protectedSoftware"],std::move(protectedSoftware));
        if(!persist(j_,true))return false;
        errorEdit.commit();deviceEdit.commit();softwareEdit.commit();
        return true;
    }
    bool beginScanProgress() {
        JournalFieldEdit epoch(j_["lastScanEpoch"],p_.epoch());
        JournalFieldEdit inProgress(j_["scanInProgress"],true);
        if(!saveScanProgress(Json::array(),Json::array(),Json::array()))return false;
        epoch.commit();inProgress.commit();
        return true;
    }
    bool finishScan() {
        // The journal is private to this synchronous operation. Preserve the
        // previous marker unless the replacement has been committed.
        auto& marker=j_["scanInProgress"].get_ref<Json::boolean_t&>();
        const auto previous=marker;
        marker=false;
        try {if(persist(j_,true))return true;}
        catch(...) {marker=previous;throw;}
        marker=previous;return false;
    }
    bool entry(std::size_t i,Json record) {
        // Re-scan unchanged items without another whole-journal disk flush.
        // A changed baseline/intent/result still must be durable before progress.
        if(j_["entries"][i]==record)return requireJournalTime();
        JournalFieldEdit edit(j_["entries"][i],std::move(record));
        const bool scan=j_.value("scanInProgress",false);
        const bool tail=i+1==j_["entries"].size();
        if(!persist(j_,false,scan&&tail,scan&&!tail?i:std::string::npos))return false;
        edit.commit();return true;
    }
    void fail(std::size_t i,const std::string& why,const Json* readback=nullptr) {
        auto r=j_["entries"][i];r["error"]=why;
        const bool verified=readback&&valueValid(r,*readback);
        // A third live value is outside both sides of our transaction. Keep
        // the failure visible, but do not claim it again on a later retry.
        if(verified&&*readback!=r["expected"]&&*readback!=r["baseline"]) {
            r["owned"]=false;r["stage"]="external-change";
        }
        // A failed observation must never erase earlier successful apply proof:
        // later seeing baseline may be an external edit, not permission to retry.
        if(r.value("owned",false)) {
            if((verified&&*readback==r["expected"])||r.value("stage",std::string{})=="applied")r["everApplied"]=true;
            r["stage"]="retry-pending";
        }
        (void)entry(i,std::move(r));
    }
    void appendScanError(Json record) {
        // The synchronous writer borrows this private journal only for persist().
        // Keep the normal full write and undo just this append if it fails.
        auto& errors=j_["scanErrors"].get_ref<Json::array_t&>();
        errors.push_back(std::move(record));
        try {if(persist(j_))return;}
        catch(...) {errors.pop_back();throw;}
        errors.pop_back();
    }
    void scanError(const std::string& why) {
        appendScanError({{"error",why}});
    }
    // A successful disable removes a device from wake_armed. Old uncertain
    // results must still get a fresh read, without treating absence as success
    // or as authority for another write. Preserve baseline/ownership for OFF.
    bool reconcileAbsentOwnedDevices(const ScanPlan& plan) {
        if(journalStop_!=JournalStop::None)return false;
        if(!j_.value("enabled",false))return true;
        for(std::size_t i=0;i<j_["entries"].size();++i) {
            const auto& retained=std::as_const(j_["entries"])[i];
            if(retained["kind"]!="devices"||!retained.value("owned",false))continue;
            const auto stage=retained.value("stage",std::string{});
            if((stage!="retry-pending"&&stage!="prepared")||retained["baseline"]!=true||retained["expected"]!=false)continue;
            if(plan.listed.contains(retained["key"].get_ref<const std::string&>()))continue;
            const auto item=retained;
            if(!time()){error_="scan-canceled-or-deadline";return false;}
            const auto verificationEpoch=p_.epoch();
            Json current;std::string why;const bool read=p_.read(item,current,why);
            if(!time()){error_="scan-canceled-or-deadline";return false;}
            auto checked=item;checked["lastVerificationEpoch"]=verificationEpoch;
            if(!read||!valueValid(item,current)) {
                checked["stage"]="retry-pending";
                checked["error"]="retained-device-read: "+(why.empty()?"unconfirmed-state":why);
                checked["lastVerificationResult"]=read?"invalid-state":"read-failed";
            } else if(current==item["expected"]) {
                checked["stage"]="applied";checked["error"]="";
                checked["lastVerificationResult"]="verified";
            } else {
                checked["stage"]="retry-pending";checked["error"]="retained-device-not-at-expected-state";
                checked["lastVerificationResult"]="mismatch";
            }
            // Same durable result update as before; no extra flush or device
            // write. Newly protected targets retain their original OFF owner.
            if(!entry(i,std::move(checked)))return false;
        }
        return true;
    }
    Json result(bool details) const {auto s=status(details);return {{"ok",s["failed"].get<std::size_t>()==0&&s["restorePending"].get<std::size_t>()==0},{"status",std::move(s)}};}
    // Scoped to a single read-only status request. Nothing survives a scan or restore.
    struct EntrySummary {
        std::size_t devices=0,software=0,timers=0,failed=0,pending=0;
        const std::string* lastError=nullptr;
        void add(const std::string& kind,const std::string& stage,const std::string& error,bool owned,bool enabled) {
            if(!error.empty()){++failed;lastError=&error;}
            if(owned&&(!enabled||stage!="applied"))++pending;
            if(stage=="applied"||stage=="preexisting")++(kind=="devices"?devices:kind=="software"?software:timers);
        }
    };
    Policy(Ports p,EntrySummary* summary):p_(std::move(p)) {
        try {
            Json doc;std::string e;
            if(!p_.load(doc,e)){error_="journal-load: "+e;return;}
            if(doc.is_null()){loaded_=true;return;}
            if(!doc.is_object()||doc.value("schema",0)!=1||doc.value("owner",std::string{})!="ymcc.static-wake.v1"||
                !doc.contains("enabled")||!doc["enabled"].is_boolean()||!doc.contains("lastScanEpoch")||!doc["lastScanEpoch"].is_number_integer()||
                !doc.contains("entries")||!doc["entries"].is_array()||!doc.contains("history")||!doc["history"].is_array()||
                !doc.contains("protectedDevices")||!doc["protectedDevices"].is_array()||!doc.contains("scanErrors")||!doc["scanErrors"].is_array()) {
                error_="invalid-journal-schema";return;
            }
            if(!doc.contains("protectedSoftware"))doc["protectedSoftware"]=Json::array();
            if(!doc["protectedSoftware"].is_array()){error_="invalid-journal-software-protection";return;}
            if(!doc.contains("scanInProgress"))doc["scanInProgress"]=false;
            if(!doc["scanInProgress"].is_boolean()){error_="invalid-journal-scan-marker";return;}
            static constexpr std::string_view stages[]={"observed","prepared","applied","preexisting",
                "retry-pending","external-change","restore-prepared","restored"};
            // The loaded document owns these keys until validation finishes.
            std::unordered_set<std::string_view> keys;
            const bool enabled=summary&&doc["enabled"].get<bool>();
            keys.reserve((std::min)(doc["entries"].size(),std::size_t{4096}));
            for(const auto& r:doc["entries"]) {
                if(!r.is_object()){error_="invalid-journal-entry";return;}
                // The default JSON object orders keys. Walk the row once, allowing
                // extra fields and the optional everApplied flag in old journals.
                const auto& fields=r.get_ref<const Json::object_t&>();
                auto it=fields.begin();
                const auto take=[&](std::string_view field)->const Json* {
                    // Bound the walk for oversized rows with many extension fields.
                    if(fields.size()>32) {
                        const auto found=fields.find(field);
                        return found==fields.end()?nullptr:&found->second;
                    }
                    while(it!=fields.end()&&it->first<field)++it;
                    if(it==fields.end()||it->first!=field)return nullptr;
                    return &(it++)->second;
                };
                const auto baseline=take("baseline"),error=take("error"),applied=take("everApplied");
                const auto expected=take("expected"),id=take("key"),type=take("kind"),name=take("name");
                const auto owned=take("owned"),stage=take("stage"),target=take("target");
                std::string_view key;
                const auto* kind=validatedItemFields(id,name,type,target,expected,&key);
                if(!kind||!baseline||!valueValidForKind(*kind,*baseline)||
                    !owned||!owned->is_boolean()||!stage||!stage->is_string()||
                    (applied&&!applied->is_boolean())||
                    std::find(std::begin(stages),std::end(stages),stage->get_ref<const std::string&>())==std::end(stages)||
                    !error||!error->is_string()||!keys.insert(key).second){error_="invalid-journal-entry";return;}
                if(summary)summary->add(*kind,stage->get_ref<const std::string&>(),
                    error->get_ref<const std::string&>(),owned->get<bool>(),enabled);
            }
            j_=std::move(doc);loaded_=true;
        }catch(const std::exception& e){error_=std::string("journal-exception: ")+e.what();}
    }
public:
    explicit Policy(Ports p):Policy(std::move(p),nullptr) {}
    static Json loadStatus(Ports p,Json* document=nullptr) {
        EntrySummary summary;
        Policy policy(std::move(p),&summary);
        // Ignore partial counts and borrowed strings when any entry failed validation.
        auto status=policy.makeStatus(false,policy.loaded_?&summary:nullptr);
        if(document)*document=std::move(policy).takeLoadedJournal();
        return status;
    }
    // Only the just-read status policy is consumed. The scan validates it again.
    Json takeLoadedJournal() && {return loaded_ ? std::move(j_) : Json{};}
    Json status(bool details=true) const {return makeStatus(details,nullptr);}
private:
    Json makeStatus(bool details,const EntrySummary* summary) const {
        const bool enabled=j_.value("enabled",false);
        const auto& scanErrors=j_["scanErrors"];
        Json s={{"enabled",enabled},{"phase","idle"},{"lastScanEpoch",j_.value("lastScanEpoch",std::uint64_t{0})},
            {"devices",Json::array()},{"software",Json::array()},{"timers",Json::array()},
            {"protectedDevices",details?j_["protectedDevices"]:Json::array()},{"failed",details?scanErrors:Json::array()},{"restorePending",Json::array()},
            {"protectedSoftwareDetails",details?j_["protectedSoftware"]:Json::array()},{"diagnosticSourceReady",p_.sourceReady?p_.sourceReady():false},{"lastError",error_},{"externalChanges",Json::array()}};
        std::size_t devices=0,software=0,timers=0,failures=scanErrors.size(),pending=0;
        const std::string* lastEntryError=nullptr;
        if(summary) {
            devices=summary->devices;software=summary->software;timers=summary->timers;
            failures+=summary->failed;pending=summary->pending;lastEntryError=summary->lastError;
        } else for(const auto& r:j_["entries"]) {
            const auto& kind=r["kind"].get_ref<const std::string&>();
            const auto& stage=r["stage"].get_ref<const std::string&>();
            if(details)s[kind].push_back(r);
            const auto& entryError=r["error"].get_ref<const std::string&>();
            if(!entryError.empty()) {
                if(details)s["failed"].push_back({{"key",r["key"]},{"error",r["error"]}});
                else {++failures;lastEntryError=&entryError;}
            }
            if(r["owned"].get<bool>()&&(!enabled||stage!="applied")) {
                if(details)s["restorePending"].push_back(r["key"]);
                else ++pending;
            }
            if(details&&stage=="external-change")s["externalChanges"].push_back(r["key"]);
            if(stage=="applied"||stage=="preexisting")++(kind=="devices"?devices:kind=="software"?software:timers);
        }
        const bool inProgress=j_.value("scanInProgress",false);
        constexpr auto interrupted="scan-incomplete-or-interrupted";
        if(details) {
            if(inProgress)s["failed"].push_back({{"error",interrupted}});
            if(!error_.empty())s["failed"].push_back({{"error",error_}});
            failures=s["failed"].size();pending=s["restorePending"].size();
        } else failures+=static_cast<std::size_t>(inProgress)+static_cast<std::size_t>(!error_.empty());
        if(pending)s["phase"]=enabled?"partial":"restore-pending";
        else if(failures)s["phase"]="partial";
        else if(enabled)s["phase"]="applied";
        if(error_.empty()&&failures) {
            if(details)s["lastError"]=s["failed"].back().value("error",std::string{});
            else if(inProgress)s["lastError"]=interrupted;
            else if(lastEntryError)s["lastError"]=*lastEntryError;
            else s["lastError"]=scanErrors.back().value("error",std::string{});
        }
        if(!details){
            s["devices"]=devices;s["software"]=software;s["timers"]=timers;
            s["failed"]=failures;s["restorePending"]=pending;
            s["protectedDevices"]=j_["protectedDevices"].size();
            return s;
        }
        Json items=Json::object();
        for(const auto* kind:{"devices","software","timers"})items[kind]=std::move(s[kind]);
        s["devices"]=devices;s["software"]=software;s["timers"]=timers;
        s["items"]=std::move(items);
        s["failures"]=std::move(s["failed"]);s["failed"]=s["failures"].size();
        s["restorePendingItems"]=std::move(s["restorePending"]);s["restorePending"]=s["restorePendingItems"].size();
        s["protectedDeviceDetails"]=std::move(s["protectedDevices"]);s["protectedDevices"]=s["protectedDeviceDetails"].size();
        return s;
    }
public:
    Json scan(std::uint64_t budgetMs=180000,bool details=true) {
        deadline_=p_.monotonicMs()+budgetMs;
        if(!loaded_)return result(details);
        if(!time()){error_="scan-canceled-or-deadline";return result(details);}
        if(p_.beginOperation)p_.beginOperation();
        // OFF failures must settle before a fresh ownership generation starts.
        const bool reopening=!j_.value("enabled",false);
        if(reopening) {
            for(const auto& r:j_["entries"])if(r.value("owned",false)){error_="restore-pending: retry OFF before new scan";return result(details);}
            auto next=j_;
            if(!next["entries"].empty())next["history"].push_back({{"lastScanEpoch",next["lastScanEpoch"]},{"entries",next["entries"]}});
            next["entries"]=Json::array();next["enabled"]=true;next["scanInProgress"]=true;
            if(!save(std::move(next)))return result(details);
        }
        if(!beginScanProgress())return result(details);
        // The coordinator may revoke the scan while the start marker is committed.
        if(!time()){error_="scan-canceled-or-deadline";return result(details);}
        Json items=Json::array(),protectedItems=Json::array(),errors=Json::array();std::string e;
        const bool complete=p_.collect(items,protectedItems,errors,e);
        if(!time()){error_="scan-canceled-or-deadline";return result(details);}
        Json protectedDevices=Json::array(),protectedSoftware=Json::array(),filtered=Json::array();
        for(const auto& protectedItem:protectedItems)(protectedItem.value("kind",std::string{})=="software"?protectedSoftware:protectedDevices).push_back(protectedItem);
        for(auto& item:items) {
            if(protectedFanProcess(item))protectedSoftware.push_back({{"kind","software"},{"name",item.value("name",std::string{})},{"reason","ymcc-fanhost-owner"}});
            else filtered.push_back(std::move(item));
        }
        items=std::move(filtered);
        if(reopening && p_.prioritizeReopened)p_.prioritizeReopened(items);
        if(!complete)errors.push_back({{"error",e.empty()?"incomplete-snapshot":e}});
        if(!saveScanProgress(std::move(errors),std::move(protectedDevices),std::move(protectedSoftware)))return result(details);
        auto plan=planCandidates(items);
        if(!reconcileAbsentOwnedDevices(plan))return result(details);
        // Match the journal to the first valid candidate for each key. Only array
        // positions survive persistence. No strings are borrowed from the journal.
        std::vector<std::size_t> absentSoftware;
        const auto& retainedSource=j_["entries"];
        for(std::size_t i=0;i<retainedSource.size();++i) {
            const auto match=plan.listed.find(retainedSource[i]["key"].get_ref<const std::string&>());
            if(match!=plan.listed.end())plan.rows[match->second.firstRow].retained=i;
            else {
                const auto& saved=retainedSource[i];
                if(saved["kind"]=="software"&&saved["owned"]==true&&
                   (saved["stage"]=="prepared"||saved["stage"]=="retry-pending")&&
                   !protectedFanProcess(saved))absentSoftware.push_back(i);
            }
        }
        softwarePlanned_+=absentSoftware.size();
        std::size_t rowIndex=0;
        for(auto& item:items) {
            if(journalStop_!=JournalStop::None)break;
            if(!time()){scanError("scan-canceled-or-deadline");break;}
            const auto [row,retained]=plan.rows[rowIndex++];
            if(row==ScanPlan::Row::InvalidOrDuplicate){scanError("invalid-or-duplicate-candidate");continue;}
            if(row==ScanPlan::Row::Software) {if(softwareStopped_)continue;++softwareVisited_;}
            const bool existing=retained!=std::string_view::npos;
            const auto i=existing?retained:j_["entries"].size();
            bool verifyOriginal=false;
            // Process snapshots can change Steam.exe to steam.exe. Neither
            // spelling alone authorizes a retry: both must reproduce the exact
            // same normalized key, then the saved caller gets a fresh read.
            if(existing&&row==ScanPlan::Row::Software){
                const auto& saved=std::as_const(j_["entries"])[i];
                if(saved["kind"]=="software"&&saved["expected"]==item["expected"]&&
                   saved["target"]!=item["target"]&&saved["key"]==item["key"]){
                    const auto key=callerField(item,"key");
                    const auto matches=[&](const Json& record){
                        const auto& target=record["target"];
                        if(!target.is_object()||target.size()!=2||callerField(target,"type")!="PROCESS"||
                           !key.starts_with("PROCESS\n")||key.size()<=8)return false;
                        const auto name=callerField(target,"name");
                        return name==callerField(record,"name")&&callerMatches(name,key.substr(8))&&
                            name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._- ")==std::string_view::npos;
                    };
                    if(matches(saved)&&matches(item)){
                        item["target"]=saved["target"];
                        item["name"]=saved["name"];
                        verifyOriginal=true;
                    }
                }
            }
            // A vanished caller found back at baseline may have been changed by
            // the user. Leave relinquished settings alone until OFF and reopen.
            if(row==ScanPlan::Row::Software&&existing) {
                const auto& saved=std::as_const(j_["entries"])[i];
                if((saved["stage"]=="external-change"||saved["stage"]=="restored")&&
                   saved["owned"]==false&&saved["kind"]=="software"&&
                   saved["target"]==item["target"]&&saved["expected"]==item["expected"])continue;
            }
            if(existing&&item["kind"]=="devices") {
                const auto& saved=std::as_const(j_["entries"])[i];
                if(saved["kind"]=="devices"&&saved["expected"]==item["expected"]&&
                   saved["target"]!=item["target"]&&sameDeviceTargetCasing(saved["target"],item["target"])) {
                    item["target"]=saved["target"];
                    verifyOriginal=true;
                }
            }
            Json current;
            const bool observed=!verifyOriginal&&p_.observe?p_.observe(item,current,e):p_.read(item,current,e);
            if(!time()){error_="scan-canceled-or-deadline";break;}
            if(!observed||!valueValid(item,current)) {
                if(!observed&&globalSoftwareFailure(item,"scan-observe"))continue;
                if(i<j_["entries"].size())fail(i,"read: "+e);else scanError(item["key"].get<std::string>()+": read: "+e);
                continue;
            }
            if(i==j_["entries"].size()) {
                auto r=item;r["baseline"]=current;r["owned"]=false;r["stage"]="observed";r["error"]="";
                // A new software entry can commit its baseline and intention
                // together. The strict live comparison still precedes every write.
                if(row==ScanPlan::Row::Software) {
                    const bool needsWrite=current!=item["expected"];
                    r["owned"]=needsWrite;
                    r["stage"]=needsWrite?"prepared":"preexisting";
                }
                // The synchronous writer cannot retain this private journal.
                // Roll back only the appended baseline if it does not commit.
                auto& entries=j_["entries"].get_ref<Json::array_t&>();
                entries.push_back(std::move(r));
                bool committed=false;
                try {committed=persist(j_,false,true);}
                catch(...) {entries.pop_back();throw;}
                if(!committed){entries.pop_back();break;} // Baseline must precede EVERY first write.
            }
            const auto& retainedRecord=std::as_const(j_["entries"])[i];
            // Stable identity/expected contract cannot silently change on rescan.
            if(retainedRecord["target"]!=item["target"]||retainedRecord["expected"]!=item["expected"]){fail(i,"candidate-identity-changed");continue;}
            const auto stage=retainedRecord["stage"].get_ref<const std::string&>();
            if(stage=="external-change")continue; // No automatic reacquisition in this generation.
            if(current==retainedRecord["expected"]) {
                const auto settled=retainedRecord["owned"].get<bool>()?"applied":"preexisting";
                if(stage==settled&&retainedRecord["error"].get_ref<const std::string&>().empty()) {
                    // Preserve the same deadline check as entry()'s unchanged path.
                    if(!requireJournalTime())break;
                    continue;
                }
                auto r=retainedRecord;
                r["error"]="";r["stage"]=settled;
                if(!entry(i,std::move(r)))break;
                continue;
            }
            auto r=retainedRecord;
            if((r.value("owned",false)&&(stage=="applied"||r.value("everApplied",false)))||current!=r["baseline"]||stage=="preexisting") {
                r["owned"]=false;r["stage"]="external-change";r["error"]="external-change-preserved";
                if(!entry(i,std::move(r)))break;
                continue;
            }
            if(!time()){scanError("scan-canceled-or-deadline");break;}
            r["owned"]=true;r["stage"]="prepared";r["error"]="";
            if(!entry(i,r))break; // REQUIRED durable intent; readback failure remains retryable.
            // Recheck immediately after durable preparation, including retries.
            Json before;
            if(!time()){error_="scan-canceled-or-deadline";break;}
            const bool prewriteRead=p_.read(item,before,e);
            if(!time()){error_="scan-canceled-or-deadline";break;}
            if(!prewriteRead) {
                if(!globalSoftwareFailure(item,"scan-prewrite"))fail(i,"prewrite-read: "+e);
                continue;
            }
            if(!valueValid(item,before)) {
                fail(i,"prewrite-read: invalid-state");
                continue;
            }
            if(before!=current) {
                r["owned"]=false;r["stage"]="external-change";r["error"]="prewrite-race-preserved";
                if(!entry(i,std::move(r)))break;
                continue;
            }
            if(!time()){fail(i,"scan-canceled-or-deadline");break;}
            const bool wrote=p_.write(item,r["expected"],e);const auto writeError=e;
            if(!time()){error_="scan-canceled-or-deadline";break;} // Durable intent owns any uncertain write.
            Json after;const bool read=p_.read(item,after,e);
            if(!time()){error_="scan-canceled-or-deadline";break;}
            if(!read&&globalSoftwareFailure(item,"scan-readback",wrote?std::string{}:"write: "+writeError))continue;
            // A command can fail after changing the live setting. Keep its error,
            // but a verified effect rules out reapplying over a later user edit.
            const bool verified=read&&valueValid(item,after)&&after==r["expected"];
            if(!wrote||!verified) {
                fail(i,!wrote?"write: "+writeError:(!read?"readback: "+e:"readback-mismatch"),read?&after:nullptr);continue;
            }
            r["stage"]="applied";r["error"]="";if(!entry(i,std::move(r)))break;
        }
        // A per-user service can leave discovery between durable preparation
        // and readback. Only the original override key can settle that intent.
        // Never issue a command to change an unlisted caller.
        for(const auto i:absentSoftware) {
            if(softwareStopped_||journalStop_!=JournalStop::None||!time())break;
            ++softwareVisited_;
            auto saved=j_["entries"][i];
            Json current;std::string why;
            const bool read=p_.read(saved,current,why);
            if(!time()){error_="scan-canceled-or-deadline";break;}
            if(!read||!valueValid(saved,current)) {
                if(!read&&globalSoftwareFailure(saved,"scan-retained-software"))break;
                fail(i,"retained-software-read: "+(why.empty()?"unconfirmed-state":why));
                continue;
            }
            if(current==saved["expected"]) {
                saved["stage"]="applied";saved["error"]="";
            }else {
                const bool baseline=current==saved["baseline"]&&!saved.value("everApplied",false);
                saved["owned"]=false;
                saved["stage"]=baseline?"restored":"external-change";
                saved["error"]=baseline?"":"external-change-preserved";
            }
            if(!entry(i,std::move(saved)))break;
        }
        if(journalStop_==JournalStop::None&&time())(void)finishScan();
        return result(details);
    }
    Json restore(std::uint64_t budgetMs=180000,bool details=true) {
        // Count observations from this invocation, not retained journal entries.
        std::size_t observeRead=0,prewriteRead=0,write=0,readback=0,mismatch=0,softwareSkipped=0;
        const char* stop="none";
        const auto restoreCurrent=[&] {
            if(time())return true;
            stop="canceled-or-deadline";
            error_="restore-canceled-or-deadline";
            return false;
        };
        const auto completed=[&] {
            auto out=result(details);
            out["restoreFailureStages"]={{"observeRead",observeRead},{"prewriteRead",prewriteRead},
                {"write",write},{"readback",readback},{"readbackMismatch",mismatch},
                {"softwareSkippedAfterSnapshotFailure",softwareSkipped},
                {"stop",journalStop_==JournalStop::PersistFailed?"journal-update-stopped":
                    journalStop_==JournalStop::CanceledOrDeadline?"canceled-or-deadline":stop}};
            return out;
        };
        deadline_=p_.monotonicMs()+budgetMs;
        if(!loaded_){stop="journal-unavailable";return completed();}
        if(!time()){stop="canceled-or-deadline";error_="restore-canceled-or-deadline";return completed();}
        if(p_.beginOperation)p_.beginOperation();
        if(j_.value("enabled",false)&&p_.beforeRestore)p_.beforeRestore(j_);
        if(!restoreCurrent())return completed();
        // An already disabled device retry must still commit restore-prepared
        // before any write. Rechecking the same absent device needs no flush.
        const auto deviceRetryOnly=[&] {
            if(j_["enabled"]!=false||j_["scanInProgress"]!=false||!j_["scanErrors"].empty())return false;
            bool pending=false;
            for(const auto& r:j_["entries"]){
                const auto& error=r["error"].get_ref<const std::string&>();
                if(!r.value("owned",false)){if(!error.empty())return false;continue;}
                if(r["kind"]!="devices"||r["stage"]!="retry-pending"||error.rfind("restore-read: ",0)!=0)return false;
                pending=true;
            }
            return pending;
        };
        if(!deviceRetryOnly()){
            auto next=j_;next["enabled"]=false;next["scanInProgress"]=false;next["scanErrors"]=Json::array();
            // Retired diagnostics need no per-target recovery commit.
            for(auto& r:next["entries"])if(!r.value("owned",false)&&!r["error"].get_ref<const std::string&>().empty())r["error"]="";
            if(!save(std::move(next)))return completed();
        }
        // OFF is durable even if the coordinator revoked us during the save.
        if(!restoreCurrent())return completed();
        planCandidates(j_["entries"],true);
        for(std::size_t i=0;i<j_["entries"].size();++i) {
            if(journalStop_!=JournalStop::None)break;
            if(!j_["entries"][i].value("owned",false))continue;
            if(!time()){stop="canceled-or-deadline";error_="restore-canceled-or-deadline";break;}
            auto r=j_["entries"][i];
            const bool software=r["kind"]=="software";
            std::string e;
            if(software) {
                if(softwareStopped_){++softwareSkipped;continue;}++softwareVisited_;
            }else{
                Json current;
                const bool observed=p_.read(r,current,e);
                if(!restoreCurrent())break;
                if(!observed) {
                    ++observeRead;fail(i,"restore-read: "+e);continue;
                }
                if(!valueValid(r,current)) {
                    ++observeRead;
                    fail(i,"restore-read: invalid-state");
                    continue;
                }
                if(current!=r["expected"]) {
                    r["owned"]=false;r["stage"]=current==r["baseline"]?"restored":"external-change";
                    r["error"]="";if(!entry(i,std::move(r)))break;continue;
                }
            }
            // Software already has a durable baseline and ownership. Prepare
            // before its single fresh full-list comparison, not between two.
            if(software&&r["stage"]=="applied")r["everApplied"]=true;
            r["stage"]="restore-prepared";r["error"]="";
            if(!entry(i,r))break;
            Json before;
            if(!time()){stop="canceled-or-deadline";error_="restore-canceled-or-deadline";break;}
            const bool prewriteOk=p_.read(r,before,e);
            if(!restoreCurrent())break;
            if(!prewriteOk) {
                ++prewriteRead;
                if(!globalSoftwareFailure(r,"restore-prewrite"))fail(i,"restore-prewrite-read: "+e);
                continue;
            }
            if(!valueValid(r,before)) {
                ++prewriteRead;
                fail(i,"restore-prewrite-read: invalid-state");
                continue;
            }
            if(before!=r["expected"]) {
                r["owned"]=false;r["stage"]=before==r["baseline"]?"restored":"external-change";
                if(!entry(i,std::move(r)))break;continue;
            }
            if(!time()){stop="canceled-or-deadline";fail(i,"restore-canceled-or-deadline");break;}
            const bool wrote=p_.write(r,r["baseline"],e);const auto writeError=e;
            if(!wrote)++write;
            if(!time()){stop="canceled-or-deadline";error_="restore-canceled-or-deadline";break;}
            Json after;const bool read=p_.read(r,after,e);
            if(!restoreCurrent())break;
            if(!read)++readback;
            if(!read&&globalSoftwareFailure(r,"restore-readback",wrote?std::string{}:"restore-write: "+writeError))continue;
            if(read&&!valueValid(r,after)) {
                ++readback;
                fail(i,wrote?"restore-readback: invalid-state":"restore-write: "+writeError);
                continue;
            }
            // Verified state settles the debt; command failures remain counted above.
            if(!read||after!=r["baseline"]) {
                if(wrote&&read)++mismatch;
                fail(i,!wrote?"restore-write: "+writeError:(!read?"restore-readback: "+e:"restore-readback-mismatch"),
                     read?&after:nullptr);continue;
            }
            r["owned"]=false;r["stage"]="restored";r["error"]="";if(!entry(i,std::move(r)))break;
        }
        return completed();
    }
};
}} // namespace ymcc::staticwake
