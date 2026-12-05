#pragma once
#include "virtual_target_return_record.h"
#include <iterator>
#include <windows.h>

namespace ymcc::targetReturn::psOwnerEvidence {
inline constexpr unsigned maxOwners=128,maxControllers=512,maxMatches=16;
inline constexpr ULONGLONG observationBudgetMs=40;

struct Binding {
    std::uint64_t revision=0;
    Origin origin;
    AcceptedPsPin pin;
};
inline std::optional<Binding> select(const Record& record) {
    if(record.machineBinding.rfind("windows-machine-guid:",0)!=0)return {};
    std::optional<Binding> selected;
    for(const auto& group:record.obligations){
        if(!group.targetMayExist || !group.acceptedPsPin || group.origin.persona!="dualsense-edge" ||
            group.origin.cliWriterProtocol!=1 || !group.origin.physicalRoot.empty() || !group.paths.empty())continue;
        if(selected)return {}; // Ambiguous historical target: do not sample.
        selected=Binding{record.revision,group.origin,*group.acceptedPsPin};
    }
    return selected;
}
inline bool sameBinding(const Binding& a,const Binding& b) {
    return a.revision==b.revision && sameOrigin(a.origin,b.origin) && detail::samePin(a.pin,b.pin);
}
inline bool validOwnerId(std::wstring_view value) noexcept {
    return value.size()==32 && std::all_of(value.begin(),value.end(),[](wchar_t c){
        return (c>=L'0'&&c<=L'9')||(c>=L'a'&&c<=L'f')||(c>=L'A'&&c<=L'F');
    });
}
inline const char* claimObservation(DWORD error) noexcept {
    if(error==ERROR_SUCCESS||error==ERROR_SEM_TIMEOUT)return "observed-held";
    return error==ERROR_FILE_NOT_FOUND?"not-found":"unknown";
}
inline const char* match(const Binding& binding,const ProcessIdentity& owner,std::string_view instance) {
    const auto folded=detail::fold(instance);
    const bool exact=detail::instance(instance)&&(folded==detail::fold(binding.pin.sdkRootInstanceId)||
        std::any_of(binding.pin.hidInstanceIds.begin(),binding.pin.hidInstanceIds.end(),
            [&](const auto& id){return folded==detail::fold(id);}));
    const bool same=detail::sameProcess(owner,binding.origin.host);
    if(exact)return same?"historical-host-and-instance":"same-instance-other-or-unknown-host";
    return same?"historical-host-only":nullptr;
}

// The stock SDK writes the controller token and index before InstanceId.
// A default ROOT identity embeds its index; keyed identities do not.
struct RootIdentity { std::wstring token; std::optional<DWORD> defaultIndex; };
inline RootIdentity rootIdentity(std::string_view root) {
    const auto folded=detail::fold(root);
    constexpr std::string_view prefix="ROOT\\HIDCLASS\\";
    if(!std::string_view(folded).starts_with(prefix))return {};
    auto token=std::string_view(folded).substr(prefix.size());
    if(!token.starts_with("HM_"))return {};
    const auto digits=token.substr(3);
    if(digits.size()==16 && std::all_of(digits.begin(),digits.end(),[](char c){
        return (c>='0'&&c<='9')||(c>='A'&&c<='F');
    }))return {std::wstring(token.begin(),token.end()),{}};
    if(digits.size()<4 || digits.size()>10 || (digits.size()>4 && digits.front()=='0'))return {};
    std::uint64_t index=0;
    for(char c:digits){if(c<'0'||c>'9')return {};index=index*10+static_cast<unsigned>(c-'0');}
    if(index>0x7fff'ffff)return {};
    return {std::wstring(token.begin(),token.end()),static_cast<DWORD>(index)};
}

inline const char* matchTransport(const Binding& binding,const ProcessIdentity& owner,std::string_view instance,
                                  const RootIdentity& scope,std::wstring_view token,DWORD transport) {
    const bool sameToken=CompareStringOrdinal(token.data(),static_cast<int>(token.size()),
        scope.token.data(),static_cast<int>(scope.token.size()),TRUE)==CSTR_EQUAL;
    const bool sameIndex=scope.defaultIndex&&transport==*scope.defaultIndex;
    const auto* kind=match(binding,owner,instance);
    if(sameToken&&sameIndex&&kind&&std::string_view(kind)=="historical-host-and-instance"&&
       detail::fold(instance)==detail::fold(binding.pin.sdkRootInstanceId))return kind;
    return sameToken||sameIndex||kind?"same-instance-other-or-unknown-host":nullptr;
}

namespace registry {
struct Key {
    HKEY value=nullptr;
    Key()=default;
    Key(const Key&)=delete;
    Key& operator=(const Key&)=delete;
    ~Key(){if(value)RegCloseKey(value);}
    LSTATUS open(HKEY parent,const wchar_t* name){return RegOpenKeyExW(parent,name,0,KEY_READ|KEY_WOW64_64KEY,&value);}
};
inline std::string instance(HKEY key,LSTATUS& status) {
    wchar_t value[maxInstanceBytes+1]{};
    DWORD bytes=sizeof(value);
    status=RegGetValueW(key,nullptr,L"InstanceId",RRF_RT_REG_SZ|RRF_NOEXPAND,nullptr,value,&bytes);
    if(status!=ERROR_SUCCESS)return {};
    if(bytes<sizeof(wchar_t)||bytes>sizeof(value)||bytes%sizeof(wchar_t)||value[bytes/sizeof(wchar_t)-1]!=0){
        status=ERROR_INVALID_DATA;return {};
    }
    std::string text;
    for(size_t i=0;i+1<bytes/sizeof(wchar_t);++i){
        if(value[i]<1||value[i]>127){status=ERROR_INVALID_DATA;return {};}
        text.push_back(static_cast<char>(value[i]));
    }
    if(!text.empty()&&!detail::instance(text))status=ERROR_INVALID_DATA;
    return text;
}
inline std::optional<DWORD> transportIndex(HKEY key,const wchar_t* name) {
    DWORD value=0,bytes=sizeof(value);
    if(RegGetValueW(key,nullptr,name,RRF_RT_REG_DWORD,nullptr,&value,&bytes)!=ERROR_SUCCESS||
       bytes!=sizeof(value)||value>0x7fff'ffff)return {};
    return value;
}
}

inline bool rootTransportMatches(const Binding& binding,const RootIdentity& scope) {
    if(!scope.defaultIndex||scope.token.empty())return false;
    const auto path=L"SYSTEM\\CurrentControlSet\\Enum\\ROOT\\HIDCLASS\\"+scope.token+L"\\Device Parameters";
    const auto root=std::string("ROOT\\HIDCLASS\\")+std::string(scope.token.begin(),scope.token.end());
    if(detail::fold(binding.pin.sdkRootInstanceId)!=root)return false;
    registry::Key key;
    return key.open(HKEY_LOCAL_MACHINE,path.c_str())==ERROR_SUCCESS&&
        registry::transportIndex(key.value,L"ControllerIndex")==scope.defaultIndex;
}

// Observation only for the SDK version packaged with YMCC. Do not connect to
// the owner pipe, or interpret missing/racing records as removal authority.
inline nlohmann::json observe(const Binding& binding,const RootIdentity* exactTransport=nullptr) {
    using J=nlohmann::json;
    const auto start=GetTickCount64();
    const auto expired=[&]{return GetTickCount64()-start>=observationBudgetMs;};
    J rows=J::array();
    unsigned owners=0,controllers=0;
    const auto result=[&](const char* status,LSTATUS error=ERROR_SUCCESS){return J{
        {"registryStatus",status},{"win32Error",error},{"ownerRowsVisited",owners},
        {"controllerRowsVisited",controllers},{"matches",std::move(rows)},{"elapsedMs",GetTickCount64()-start}};};
    registry::Key root;
    auto status=root.open(HKEY_LOCAL_MACHINE,L"SOFTWARE\\HIDMaestroOwners");
    if(status==ERROR_FILE_NOT_FOUND)return result("record-root-not-found",status);
    if(status!=ERROR_SUCCESS)return result("incomplete",status);
    for(DWORD i=0;;++i){
        if(expired())return result("read-budget-reached");
        wchar_t ownerName[33]{};DWORD length=static_cast<DWORD>(std::size(ownerName));
        status=RegEnumKeyExW(root.value,i,ownerName,&length,nullptr,nullptr,nullptr,nullptr);
        if(status==ERROR_NO_MORE_ITEMS)return result("observation-returned");
        if(status!=ERROR_SUCCESS)return result("incomplete",status);
        if(owners>=maxOwners)return result("owner-limit-reached");
        ++owners;
        if(!validOwnerId({ownerName,length}))return result("incomplete",ERROR_INVALID_DATA);
        registry::Key owner;
        if((status=owner.open(root.value,ownerName))!=ERROR_SUCCESS)return result("incomplete",status);
        DWORD pid=0,pidBytes=sizeof(pid);ULONGLONG birth=0;DWORD birthBytes=sizeof(birth);
        const auto readPid=RegGetValueW(owner.value,nullptr,L"Pid",RRF_RT_REG_DWORD,nullptr,&pid,&pidBytes);
        const auto readBirth=RegGetValueW(owner.value,nullptr,L"StartTime",RRF_RT_REG_QWORD,nullptr,&birth,&birthBytes);
        ProcessIdentity identity{};
        if(readPid==ERROR_SUCCESS && readBirth==ERROR_SUCCESS && pid && birth)
            identity={pid,std::to_string(birth)};
        registry::Key list;
        status=list.open(owner.value,L"Controllers");
        if(status==ERROR_FILE_NOT_FOUND)continue;
        if(status!=ERROR_SUCCESS)return result("incomplete",status);
        std::optional<DWORD> claim;
        for(DWORD k=0;;++k){
            if(expired())return result("read-budget-reached");
            wchar_t controllerName[256]{};length=static_cast<DWORD>(std::size(controllerName));
            status=RegEnumKeyExW(list.value,k,controllerName,&length,nullptr,nullptr,nullptr,nullptr);
            if(status==ERROR_NO_MORE_ITEMS)break;
            if(status!=ERROR_SUCCESS)return result("incomplete",status);
            if(controllers>=maxControllers)return result("controller-limit-reached");
            ++controllers;
            registry::Key controller;
            if((status=controller.open(list.value,controllerName))!=ERROR_SUCCESS)return result("incomplete",status);
            const auto instance=registry::instance(controller.value,status);
            if(status!=ERROR_SUCCESS&&status!=ERROR_FILE_NOT_FOUND)return result("incomplete",status);
            const char* kind=nullptr;
            if(exactTransport){
                const auto transport=registry::transportIndex(controller.value,L"TransportIndex");
                if(!transport)return result("incomplete",ERROR_INVALID_DATA);
                kind=matchTransport(binding,identity,instance,*exactTransport,{controllerName,length},*transport);
            }else kind=match(binding,identity,instance);
            if(!kind)continue;
            if(rows.size()>=maxMatches)return result("match-limit-reached");
            if(!claim){
                if(expired())return result("read-budget-reached");
                const auto pipe=std::wstring(L"\\\\.\\pipe\\ProtectedPrefix\\Administrators\\HIDMaestro.Owner.")+ownerName;
                claim=WaitNamedPipeW(pipe.c_str(),1)?ERROR_SUCCESS:GetLastError();
            }
            // Do not export an unrelated instance ID or the SDK's owner GUID.
            rows.push_back({{"match",kind},{"ownerPid",identity.pid},{"ownerBirth100ns",identity.creationTime},
                {"matchedHistoricalInstance",std::string_view(kind)=="historical-host-only"?std::string{}:instance},
                {"claim",claimObservation(*claim)},{"claimWin32Error",*claim}});
        }
    }
}
}
