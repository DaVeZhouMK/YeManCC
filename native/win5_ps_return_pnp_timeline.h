#pragma once
#include "win5_ps_return_driver_watch.h"

namespace ymcc::targetReturn::psPnpTimeline {
// The WDK installation-time property set, without an INITGUID dependency.
inline constexpr GUID installTimeSet={0x83da6326,0x97a6,0x4088,{0x94,0x53,0xa1,0x92,0x3f,0x57,0x3b,0x29}};
inline constexpr DEVPROPKEY firstInstallKey={installTimeSet,101};
inline constexpr DEVPROPKEY lastInstallKey={installTimeSet,100};
inline constexpr GUID devicePropertySet={0xa45c254e,0xdf1c,0x4efd,{0x80,0x20,0x67,0xd1,0x46,0xa8,0x50,0xe0}};
inline constexpr DEVPROPKEY serviceKey={devicePropertySet,6};
inline constexpr DEVPROPKEY driverKey={devicePropertySet,11};
inline constexpr DEVPROPKEY driverInfKey={{0xa8b865dd,0x2e3d,0x4094,{0xad,0x97,0xe5,0x93,0xa7,0x0c,0x75,0xd6}},5};
struct Stamp { CONFIGRET status=CR_FAILURE; ULONGLONG value=0; };

struct ProductionReader : psDriverWatch::ProductionReader {
    CONFIGRET parent(DEVINST node,DEVINST& parentNode) const noexcept {
        return CM_Get_Parent(&parentNode,node,0);
    }
    Stamp stamp(DEVINST node,const DEVPROPKEY& key) const noexcept {
        FILETIME time{};
        ULONG size=sizeof(time);
        DEVPROPTYPE type=DEVPROP_TYPE_EMPTY;
        const auto status=CM_Get_DevNode_PropertyW(node,&key,&type,reinterpret_cast<PBYTE>(&time),&size,0);
        if(status!=CR_SUCCESS)return {status,0};
        if(type!=DEVPROP_TYPE_FILETIME||size!=sizeof(time))return {CR_INVALID_DATA,0};
        const auto value=(ULONGLONG(time.dwHighDateTime)<<32)|time.dwLowDateTime;
        if(!value)return {CR_INVALID_DATA,0};
        return {CR_SUCCESS,value};
    }
    CONFIGRET child(DEVINST node,DEVINST& result) const noexcept {return CM_Get_Child(&result,node,0);}
    CONFIGRET sibling(DEVINST node,DEVINST& result) const noexcept {return CM_Get_Sibling(&result,node,0);}
    bool exactId(DEVINST node,const std::wstring& expected) const noexcept {
        wchar_t id[MAX_DEVICE_ID_LEN]{};
        return CM_Get_Device_IDW(node,id,MAX_DEVICE_ID_LEN,0)==CR_SUCCESS &&
            CompareStringOrdinal(id,-1,expected.c_str(),-1,TRUE)==CSTR_EQUAL;
    }
    std::string text(DEVINST node,const DEVPROPKEY& key) const {
        wchar_t value[256]{};ULONG size=sizeof(value);DEVPROPTYPE type=DEVPROP_TYPE_EMPTY;
        if(CM_Get_DevNode_PropertyW(node,&key,&type,reinterpret_cast<PBYTE>(value),&size,0)!=CR_SUCCESS ||
            type!=DEVPROP_TYPE_STRING || size<2*sizeof(wchar_t) || size>sizeof(value) || size%sizeof(wchar_t))return {};
        const auto length=size/sizeof(wchar_t)-1;
        if(value[length]!=0)return {};
        std::string text;
        for(size_t i=0;i<length;++i){if(value[i]<32||value[i]>126)return {};text.push_back(static_cast<char>(value[i]));}
        return detail::fold(text);
    }
};

struct Installation {
    ULONGLONG first=0,last=0;
    std::string driver,inf;
    bool complete() const noexcept {return first && last>=first && !driver.empty() && !inf.empty();}
    bool operator==(const Installation&) const=default;
};
struct PairFingerprint {
    Installation root,child;
    std::string rootService;
    bool complete() const noexcept {
        return root.complete() && child.complete() && root.first<=child.first && root.driver!=child.driver &&
            rootService=="MSHIDUMDF" && child.inf=="INPUT.INF" && root.inf!=child.inf;
    }
    bool operator==(const PairFingerprint&) const=default;
};
struct PresentPair {
    DEVINST root=0,child=0;
    PairFingerprint fingerprint;
};

// This read supplies no ownership anchor. Hold the cooperating writer claims
// across both reads and any subsequent write to the device.
template<class Reader> inline std::optional<PresentPair> readExactPair(Reader& reader,const AcceptedPsPin& pin) {
    if(!psDriverWatch::vendorRoot(pin.sdkRootInstanceId)||pin.hidInstanceIds.size()!=1||!detail::pin(pin))return {};
    const auto start=reader.now();
    const auto within=[&]{return reader.now()-start<psDriverWatch::observationBudgetMs;};
    std::wstring root(pin.sdkRootInstanceId.begin(),pin.sdkRootInstanceId.end());
    const auto& hid=pin.hidInstanceIds.front();
    std::wstring child(hid.begin(),hid.end());
    PresentPair result;
    const auto exactTopology=[&](DEVINST r,DEVINST c){
        DEVINST linked=0;
        return within() && r && c && r!=c && reader.exactId(r,root) && within() && reader.exactId(c,child) &&
            within() && reader.parent(c,linked)==CR_SUCCESS && linked==r &&
            within() && reader.child(r,linked)==CR_SUCCESS && linked==c &&
            within() && reader.sibling(c,linked)==CR_NO_SUCH_DEVNODE &&
            within() && reader.child(c,linked)==CR_NO_SUCH_DEVNODE && within();
    };
    if(reader.locate(root,result.root)!=CR_SUCCESS || !within() || reader.locate(child,result.child)!=CR_SUCCESS ||
        !exactTopology(result.root,result.child))return {};
    const auto installation=[&](DEVINST node)->Installation{
        if(!within())return {};
        const auto first=reader.stamp(node,firstInstallKey);
        if(!within()||first.status!=CR_SUCCESS)return {};
        const auto last=reader.stamp(node,lastInstallKey);
        if(!within()||last.status!=CR_SUCCESS)return {};
        auto driver=reader.text(node,driverKey);
        if(!within()||driver.empty())return {};
        auto inf=reader.text(node,driverInfKey);
        if(!within())return {};
        return {first.value,last.value,std::move(driver),std::move(inf)};
    };
    result.fingerprint.root=installation(result.root);
    if(!result.fingerprint.root.complete()||!within())return {};
    result.fingerprint.child=installation(result.child);
    if(!result.fingerprint.child.complete()||!within())return {};
    result.fingerprint.rootService=reader.text(result.root,serviceKey);
    if(!result.fingerprint.complete()||!within())return {};
    DEVINST r=0,c=0;
    if(reader.locate(root,r)!=CR_SUCCESS||r!=result.root||!within()||
        reader.locate(child,c)!=CR_SUCCESS||c!=result.child||!exactTopology(r,c))return {};
    return result;
}

inline bool sameInstallationAcrossReadbacks(const PairFingerprint& expected,const std::optional<PresentPair>& first,
                                            const std::optional<PresentPair>& last) noexcept {
    return expected.complete() && first && last && first->root && first->child &&
        first->root==last->root && first->child==last->child &&
        expected==first->fingerprint && expected==last->fingerprint;
}

// Corroboration captured only while the authenticated create is still current.
// Windows install time is not by itself an immutable device generation ID.
inline std::optional<PsInstallWitness> captureWithinCreate(const PairFingerprint& pair,
        std::uint64_t hostBirth,std::uint64_t dispatch,std::uint64_t sampled) {
    constexpr std::uint64_t minute100ns=60ULL*10'000'000;
    if(!pair.complete()||!hostBirth||dispatch<hostBirth||sampled<dispatch||sampled-dispatch>minute100ns||
       pair.root.first<dispatch||pair.child.first<dispatch||pair.root.last>sampled||pair.child.last>sampled)return {};
    return PsInstallWitness{pair.root.first,pair.root.last,pair.child.first,pair.child.last,
        pair.root.driver,pair.root.inf,pair.child.driver,pair.child.inf};
}

// A FILETIME may corroborate or contradict the historical create window.
// It does not identify a writer or license a PnP operation.
template<class Reader> inline nlohmann::json observe(Reader& reader,const AcceptedPsPin& pin) {
    using J=nlohmann::json;
    const auto result=[](const char* state){return J{{"status",state},{"mutationAuthorized",false},{"generationProven",false}};};
    if(!psDriverWatch::vendorRoot(pin.sdkRootInstanceId)||pin.hidInstanceIds.size()!=1||!detail::pin(pin))
        return result("unsupported-pin");
    const auto start=reader.now();
    const auto expired=[&]{return reader.now()-start>=psDriverWatch::observationBudgetMs;};
    std::wstring root(pin.sdkRootInstanceId.begin(),pin.sdkRootInstanceId.end());
    const auto& historicChild=pin.hidInstanceIds.front();
    std::wstring child(historicChild.begin(),historicChild.end());
    DEVINST r=0,c=0,linked=0;
    const auto rootStatus=reader.locate(root,r);
    if(expired())return result("read-budget-reached");
    if(rootStatus!=CR_SUCCESS||!r)return result(rootStatus==CR_NO_SUCH_DEVNODE?"exact-root-not-located":"root-locate-unknown");
    const auto childStatus=reader.locate(child,c);
    if(expired())return result("read-budget-reached");
    const auto sameParent=[&](DEVINST n){return reader.parent(n,linked)==CR_SUCCESS&&linked==r;};
    const bool childLinked=childStatus==CR_SUCCESS&&c&&sameParent(c);
    if(expired())return result("read-budget-reached");
    const auto sample=[&](DEVINST node){
        J times=J::object();
        const auto add=[&](const char* name,const DEVPROPKEY& key){
            if(expired())return;
            const auto s=reader.stamp(node,key);
            times[name]={{"configRet",s.status}};
            if(s.status==CR_SUCCESS&&s.value)times[name]["utcFileTime"]=std::to_string(s.value);
        };
        add("firstInstall",firstInstallKey);
        add("lastInstall",lastInstallKey);
        return times;
    };
    auto rootTimes=sample(r);
    auto childTimes=childLinked?sample(c):J();
    if(expired())return result("read-budget-reached");
    DEVINST lastRoot=0,lastChild=0;
    if(reader.locate(root,lastRoot)!=CR_SUCCESS||r!=lastRoot)return result("root-changed-or-unreadable");
    if(expired())return result("read-budget-reached");
    if(childLinked){
        if(reader.locate(child,lastChild)!=CR_SUCCESS||c!=lastChild)return result("child-changed-or-unreadable");
        if(expired())return result("read-budget-reached");
        if(!sameParent(lastChild))return result("child-changed-or-unreadable");
    }
    if(expired())return result("read-budget-reached");
    auto out=result("observed");
    out["root"]=std::move(rootTimes);
    out["pinnedChild"]=childLinked?"linked":childStatus==CR_NO_SUCH_DEVNODE?"not-located":"unlinked-or-unreadable";
    if(childLinked)out["child"]=std::move(childTimes);
    return out;
}

inline nlohmann::json observe(const AcceptedPsPin& pin) {
    ProductionReader reader;
    return observe(reader,pin);
}
}
