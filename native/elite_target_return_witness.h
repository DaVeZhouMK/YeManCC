#pragma once
#include "win5_ps_return_pnp_timeline.h"
#include "win5_ps_return_owner_observation.h"
#include <cfg.h>

namespace ymcc::targetReturn::eliteWitness {
inline constexpr DEVPROPKEY lastArrivalKey={psPnpTimeline::installTimeSet,102};

struct PresentPair {
    DEVINST root=0,child=0;
    Fingerprint fingerprint;
};

struct SdkOwner {
    std::string token;
    Scope endpoint;
    bool operator==(const SdkOwner&) const=default;
};

namespace ownerRead {
inline bool literal(HKEY key,const wchar_t* field,std::wstring_view expected){
    wchar_t value[64]{};DWORD bytes=sizeof(value);
    return RegGetValueW(key,nullptr,field,RRF_RT_REG_SZ|RRF_NOEXPAND,nullptr,value,&bytes)==ERROR_SUCCESS&&
        bytes==(expected.size()+1)*sizeof(wchar_t)&&value[expected.size()]==L'\0'&&
        std::wstring_view(value,expected.size())==expected;
}
inline DWORD pipeState(std::wstring_view ownerId){
    const auto pipe=std::wstring(L"\\\\.\\pipe\\ProtectedPrefix\\Administrators\\HIDMaestro.Owner.")+std::wstring(ownerId);
    return WaitNamedPipeW(pipe.c_str(),1)?ERROR_SUCCESS:GetLastError();
}
}

// Select only the single controller registered to the exact Host process and birth.
// In the retired case the caller independently proves death and rechecks all
// competing SDK rows while holding the endpoint claims before using the result.
inline std::optional<SdkOwner> observeHostOwner(const ProcessIdentity& host,bool retired) {
    if(!detail::process(host))return {};
    namespace registry=psOwnerEvidence::registry;
    const auto start=GetTickCount64();
    const auto current=[&]{return GetTickCount64()-start<psOwnerEvidence::observationBudgetMs;};
    registry::Key owners;
    if(owners.open(HKEY_LOCAL_MACHINE,L"SOFTWARE\\HIDMaestroOwners")!=ERROR_SUCCESS)return {};
    std::optional<SdkOwner> result;
    for(DWORD i=0;current();++i){
        wchar_t ownerId[33]{};DWORD len=static_cast<DWORD>(std::size(ownerId));
        auto status=RegEnumKeyExW(owners.value,i,ownerId,&len,nullptr,nullptr,nullptr,nullptr);
        if(status==ERROR_NO_MORE_ITEMS)return current()?result:std::nullopt;
        if(status!=ERROR_SUCCESS||i>=psOwnerEvidence::maxOwners||!psOwnerEvidence::validOwnerId({ownerId,len}))return {};
        registry::Key owner;
        if(owner.open(owners.value,ownerId)!=ERROR_SUCCESS)return {};
        DWORD pid=0,bytes=sizeof(pid);
        status=RegGetValueW(owner.value,nullptr,L"Pid",RRF_RT_REG_DWORD,nullptr,&pid,&bytes);
        if(status!=ERROR_SUCCESS||bytes!=sizeof(pid)||!pid)return {};
        if(pid!=host.pid)continue;
        ULONGLONG birth=0;bytes=sizeof(birth);
        if(RegGetValueW(owner.value,nullptr,L"StartTime",RRF_RT_REG_QWORD,nullptr,&birth,&bytes)!=ERROR_SUCCESS||
           bytes!=sizeof(birth)||!birth)return {};
        if(std::to_string(birth)!=host.creationTime)continue;
        if(result||!current())return {};
        registry::Key controllers;
        if(controllers.open(owner.value,L"Controllers")!=ERROR_SUCCESS)return {};
        wchar_t name[64]{};DWORD chars=static_cast<DWORD>(std::size(name));
        if(RegEnumKeyExW(controllers.value,0,name,&chars,nullptr,nullptr,nullptr,nullptr)!=ERROR_SUCCESS)return {};
        wchar_t extra[64]{};DWORD extraLength=static_cast<DWORD>(std::size(extra));
        if(RegEnumKeyExW(controllers.value,1,extra,&extraLength,nullptr,nullptr,nullptr,nullptr)!=ERROR_NO_MORE_ITEMS)return {};
        registry::Key controller;
        if(controller.open(controllers.value,name)!=ERROR_SUCCESS||!ownerRead::literal(controller.value,L"Profile",L"xbox-elite-v2")||
           !ownerRead::literal(controller.value,L"Backend",L"umdf"))return {};
        const auto root=registry::instance(controller.value,status);
        if(status!=ERROR_SUCCESS)return {};
        const auto index=registry::transportIndex(controller.value,L"TransportIndex");
        std::string identity;
        for(wchar_t ch:std::wstring_view(name,chars)){
            if(ch<32||ch>126)return {};
            identity.push_back(static_cast<char>(ch));
        }
        const auto endpoint=index?scope(root,identity,*index):std::nullopt;
        if(!endpoint||!current())return {};
        const auto pipeState=ownerRead::pipeState({ownerId,len});
        if(retired ? pipeState!=ERROR_FILE_NOT_FOUND : (pipeState!=ERROR_SUCCESS&&pipeState!=ERROR_SEM_TIMEOUT))return {};
        std::string token;
        for(const auto ch:std::wstring_view(ownerId,len))token.push_back(static_cast<char>(ch));
        result=SdkOwner{detail::fold(token),*endpoint};
    }
    return {};
}

inline std::optional<SdkOwner> observeCreatingOwner(const ProcessIdentity& host) {
    return observeHostOwner(host,false);
}

class RetiredOwnerCensus {
public:
    RetiredOwnerCensus(const CreateProof& proof,const ProcessIdentity& host) : proof_(proof),host_(host) {}
    bool sameOwner(std::string_view owner,const ProcessIdentity& host) const {
        return detail::fold(owner)==proof_.ownerToken||detail::sameProcess(host_,host);
    }
    bool observe(std::string_view owner,const ProcessIdentity& host,std::string_view token,
                 std::uint32_t index,std::string_view instance,bool eliteUmdf){
        if(invalid_)return false;
        const auto& endpoint=proof_.fingerprint.endpoint;
        const bool sameToken=detail::fold(token)==endpoint.token;
        const bool sameIndex=index==endpoint.index;
        const bool sameRoot=detail::fold(instance)==endpoint.root;
        if(!sameOwner(owner,host)&&!sameToken&&!sameIndex&&!sameRoot)return true;
        if(seen_||detail::fold(owner)!=proof_.ownerToken||!detail::sameProcess(host_,host)||
           !sameToken||!sameIndex||!sameRoot||!eliteUmdf){invalid_=true;return false;}
        seen_=true;
        return true;
    }
    bool complete(bool allRowsRead,DWORD ownerPipe) const noexcept {
        return allRowsRead&&seen_&&!invalid_&&ownerPipe==ERROR_FILE_NOT_FOUND;
    }
private:
    const CreateProof& proof_;
    const ProcessIdentity& host_;
    bool seen_=false,invalid_=false;
};

// The caller must hold the SDK lease and independently prove the old process
// retired. Missing or partial rows do not prove historical ownership.
inline bool observeRetiredOwner(const CreateProof& proof,const ProcessIdentity& host){
    if(!valid(proof)||!detail::process(host))return false;
    namespace registry=psOwnerEvidence::registry;
    const auto start=GetTickCount64();
    const auto within=[&]{return GetTickCount64()-start<psOwnerEvidence::observationBudgetMs;};
    registry::Key owners;
    if(owners.open(HKEY_LOCAL_MACHINE,L"SOFTWARE\\HIDMaestroOwners")!=ERROR_SUCCESS)return false;
    RetiredOwnerCensus seen(proof,host);
    unsigned totalControllers=0;
    for(DWORD i=0;within();++i){
        wchar_t ownerId[33]{};DWORD len=static_cast<DWORD>(std::size(ownerId));
        auto status=RegEnumKeyExW(owners.value,i,ownerId,&len,nullptr,nullptr,nullptr,nullptr);
        if(status==ERROR_NO_MORE_ITEMS){
            const std::wstring old(proof.ownerToken.begin(),proof.ownerToken.end());
            return within()&&seen.complete(true,ownerRead::pipeState(old))&&within();
        }
        if(status!=ERROR_SUCCESS||i>=psOwnerEvidence::maxOwners||!psOwnerEvidence::validOwnerId({ownerId,len}))return false;
        const std::string ownerToken(ownerId,ownerId+len);
        registry::Key owner;
        if(owner.open(owners.value,ownerId)!=ERROR_SUCCESS)return false;
        DWORD pid=0,pidBytes=sizeof(pid);ULONGLONG birth=0;
        DWORD bytes=sizeof(birth);
        if(RegGetValueW(owner.value,nullptr,L"Pid",RRF_RT_REG_DWORD,nullptr,&pid,&pidBytes)!=ERROR_SUCCESS||pidBytes!=sizeof(pid)||!pid||
           RegGetValueW(owner.value,nullptr,L"StartTime",RRF_RT_REG_QWORD,nullptr,&birth,&bytes)!=ERROR_SUCCESS||bytes!=sizeof(birth)||!birth)return false;
        const ProcessIdentity who{pid,std::to_string(birth)};
        registry::Key controllers;
        status=controllers.open(owner.value,L"Controllers");
        if(status==ERROR_FILE_NOT_FOUND&&!seen.sameOwner(ownerToken,who))continue;
        if(status!=ERROR_SUCCESS)return false;
        DWORD j=0;
        for(;;++j){
            if(!within())return false;
            wchar_t name[256]{};DWORD chars=static_cast<DWORD>(std::size(name));
            status=RegEnumKeyExW(controllers.value,j,name,&chars,nullptr,nullptr,nullptr,nullptr);
            if(status==ERROR_NO_MORE_ITEMS)break;
            if(status!=ERROR_SUCCESS||totalControllers++>=psOwnerEvidence::maxControllers)return false;
            std::string token;
            for(wchar_t ch:std::wstring_view(name,chars)){
                if(ch<32||ch>126)return false;
                token.push_back(static_cast<char>(ch));
            }
            registry::Key controller;
            if(!detail::token(token)||controller.open(controllers.value,name)!=ERROR_SUCCESS)return false;
            auto instance=registry::instance(controller.value,status);
            if(status!=ERROR_SUCCESS&&status!=ERROR_FILE_NOT_FOUND)return false;
            const auto index=registry::transportIndex(controller.value,L"TransportIndex");
            if(!index||!seen.observe(ownerToken,who,token,*index,instance,
               ownerRead::literal(controller.value,L"Profile",L"xbox-elite-v2")&&
               ownerRead::literal(controller.value,L"Backend",L"umdf")))return false;
        }
        if(seen.sameOwner(ownerToken,who)&&j!=1)return false;
    }
    return false;
}

struct ProductionReader : psPnpTimeline::ProductionReader {
    std::string id(DEVINST node) const {
        wchar_t value[MAX_DEVICE_ID_LEN]{};
        if(CM_Get_Device_IDW(node,value,MAX_DEVICE_ID_LEN,0)!=CR_SUCCESS)return {};
        std::string result;
        for(const auto ch:std::wstring_view(value)){
            if(ch<32||ch>126)return {};
            result.push_back(static_cast<char>(ch));
        }
        return result;
    }
    bool started(DEVINST node) const noexcept {
        ULONG status=0,problem=0;
        return CM_Get_DevNode_Status(&status,&problem,node,0)==CR_SUCCESS&&
            (status&DN_STARTED)&&!problem;
    }
};

// Bounded read-only census of this exact SWD root. A different or partial
// topology yields no fingerprint; a historical ID is never removal authority.
template<class Reader> inline std::optional<PresentPair> readPresent(Reader& reader,const Scope& endpoint) {
    const auto canonical=scope(endpoint.root,endpoint.token,endpoint.index);
    if(!canonical||*canonical!=endpoint)return {};
    const auto start=reader.now();
    const auto within=[&]{return reader.now()-start<psDriverWatch::observationBudgetMs;};
    std::wstring rootId(endpoint.root.begin(),endpoint.root.end());
    PresentPair pair;
    if(reader.locate(rootId,pair.root)!=CR_SUCCESS||!pair.root||!within()||
       reader.child(pair.root,pair.child)!=CR_SUCCESS||!pair.child||pair.root==pair.child||!within())return {};
    const auto child=detail::fold(reader.id(pair.child));
    if(!within()||!detail::instance(child)||!std::string_view(child).starts_with(childPrefix))return {};
    const std::wstring childId(child.begin(),child.end());
    const auto topology=[&] {
        DEVINST node=0;
        return within()&&reader.exactId(pair.root,rootId)&&within()&&reader.exactId(pair.child,childId)&&
            within()&&reader.parent(pair.child,node)==CR_SUCCESS&&node==pair.root&&
            within()&&reader.child(pair.root,node)==CR_SUCCESS&&node==pair.child&&
            within()&&reader.sibling(pair.child,node)==CR_NO_SUCH_DEVNODE&&
            within()&&reader.child(pair.child,node)==CR_NO_SUCH_DEVNODE&&
            within()&&reader.started(pair.root)&&within()&&reader.started(pair.child)&&within();
    };
    const auto timestamps=[&](DEVINST node)->DeviceTimes {
        if(!within())return {};
        const auto first=reader.stamp(node,psPnpTimeline::firstInstallKey);
        if(first.status!=CR_SUCCESS||!within())return {};
        const auto last=reader.stamp(node,psPnpTimeline::lastInstallKey);
        if(last.status!=CR_SUCCESS||!within())return {};
        const auto arrival=reader.stamp(node,lastArrivalKey);
        if(arrival.status!=CR_SUCCESS||!within())return {};
        return {first.value,last.value,arrival.value};
    };
    if(!topology()||reader.text(pair.root,psPnpTimeline::serviceKey)!="MSHIDUMDF"||!within())return {};
    pair.fingerprint={endpoint,child,timestamps(pair.root),timestamps(pair.child)};
    DEVINST again=0;
    if(!complete(pair.fingerprint)||!within()||reader.locate(rootId,again)!=CR_SUCCESS||again!=pair.root||!topology())return {};
    return pair;
}

// A reused root can retain both install times. Require both arrivals inside
// the authenticated create window; no later query can mint this evidence.
inline bool withinCreate(const Fingerprint& pair,std::uint64_t hostBirth,std::uint64_t dispatch,std::uint64_t sampled) {
    constexpr std::uint64_t minute100ns=60ULL*10'000'000;
    return complete(pair)&&hostBirth&&dispatch>=hostBirth&&sampled>=dispatch&&sampled-dispatch<=minute100ns&&
        pair.rootTime.lastArrival>=dispatch&&pair.rootTime.lastArrival<=sampled&&
        pair.childTime.lastArrival>=dispatch&&pair.childTime.lastArrival<=sampled;
}

// Even an exact match is corroboration only. Callers must also hold the SDK
// claims, verify the owner row and check the current YMCC transaction.
inline bool sameIncarnation(const Fingerprint& saved,const std::optional<PresentPair>& first,
                            const std::optional<PresentPair>& final) {
    return complete(saved)&&first&&final&&first->root&&first->child&&first->root==final->root&&
        first->child==final->child&&saved==first->fingerprint&&saved==final->fingerprint;
}

template<class ReadOwner,class Reader,class Current> inline std::optional<PresentPair> readRetiredPair(
        const CreateProof& proof,ReadOwner&& exactOwner,Reader& reader,Current&& current){
    if(!valid(proof)||!current()||!exactOwner()||!current())return {};
    const auto first=readPresent(reader,proof.fingerprint.endpoint);
    if(!first||first->fingerprint!=proof.fingerprint||!current())return {};
    const auto second=readPresent(reader,proof.fingerprint.endpoint);
    if(!sameIncarnation(proof.fingerprint,first,second)||!current()||!exactOwner()||!current())return {};
    return second;
}

// Old ledgers have no live-create witness. Recover only an exact SDK owner
// row and a pair whose arrival predates this Native process. The caller repeats
// the full collision census and exact PnP reads under the SDK claims before saving.
template<class ReadOwner,class Reader,class Current> inline std::optional<CreateProof> captureRetired(
        ReadOwner&& readOwner,Reader& reader,Current&& current,std::uint64_t hostBirth,
        std::uint64_t currentNativeBirth,const std::string& boot) {
    if(!hostBirth||hostBirth>=currentNativeBirth||!detail::psBootIdentity(boot)||!current())return {};
    const auto owner=readOwner();
    if(!owner||!current())return {};
    const auto pair=readPresent(reader,owner->endpoint);
    if(!pair||!current())return {};
    const auto arrivedDuringHistory=[&](const DeviceTimes& times){
        return times.lastArrival>=hostBirth&&times.lastArrival<currentNativeBirth;
    };
    if(!arrivedDuringHistory(pair->fingerprint.rootTime)||!arrivedDuringHistory(pair->fingerprint.childTime))return {};
    const auto ownerAgain=readOwner();
    if(!ownerAgain||*ownerAgain!=*owner||!current())return {};
    CreateProof proof{pair->fingerprint,owner->token,boot,0,true};
    return valid(proof)?std::optional{proof}:std::nullopt;
}

template<class ReadOwner,class Reader,class Current> inline std::optional<CreateProof> capture(
        ReadOwner&& readOwner,Reader& reader,Current&& current,std::uint64_t birth,std::uint64_t dispatch,
        const std::string& boot,std::uint64_t sequence,auto&& wallTime) {
    if(!sequence||!detail::psBootIdentity(boot)||!current())return {};
    const auto owner=readOwner();if(!owner||!current())return {};
    const auto pair=readPresent(reader,owner->endpoint);
    if(!pair||!current()||!withinCreate(pair->fingerprint,birth,dispatch,wallTime()))return {};
    const auto ownerAgain=readOwner();
    if(!ownerAgain||*ownerAgain!=*owner||!current())return {};
    CreateProof proof{pair->fingerprint,owner->token,boot,sequence};
    if(!valid(proof))return {};
    return proof;
}
}
