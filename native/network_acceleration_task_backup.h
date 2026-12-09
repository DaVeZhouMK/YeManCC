#pragma once
#include "network_acceleration_task_migration.h"
#include "system_logon_task_backup.h"

namespace ymcc::networklogon::pairbackup {
using namespace boottask::systemlogonbackup;
inline constexpr const wchar_t* name(unsigned slot) noexcept {
    return slot==0?L"network-v15-pair.v1.json":slot==1?L"network-legacy-pair.v1.json":nullptr;
}
struct Record {
    std::wstring loginName,companionName,originalXml,originalSecurity,loginXml,companionXml;
    VARIANT_BOOL enabled=VARIANT_FALSE;
    NetworkPairBackupView view()const noexcept{
        return {loginName,companionName,originalXml,originalSecurity,loginXml,companionXml,enabled};
    }
};
inline bool protectedTaskSecurity(std::wstring_view text) {
    if(text.empty()||text.size()>65536||text.find(L'\0')!=text.npos)return false;
    const std::wstring terminated(text);
    PSECURITY_DESCRIPTOR descriptor=nullptr;
    if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(terminated.c_str(),SDDL_REVISION_1,&descriptor,nullptr))return false;
    const bool valid=updaterecovery::protectedDescriptor(descriptor,true);
    LocalFree(descriptor);
    return valid;
}
inline std::string encode(unsigned slot,const NetworkPairBackupView& record) {
    const auto valid=[](std::wstring_view text){return !text.empty()&&text.size()<=65536&&text.find(L'\0')==text.npos;};
    if(!name(slot)||record.loginName!=slots[slot].name||record.companionName!=slots[slot].demandName||
       (record.originalEnabled!=VARIANT_TRUE&&record.originalEnabled!=VARIANT_FALSE)||!valid(record.originalXml)||
       !valid(record.loginXml)||!valid(record.companionXml)||!protectedTaskSecurity(record.originalSecurity))return {};
    const auto text=[](std::wstring_view v){return updaterecovery::utf8(std::wstring(v));};
    Json json={{"schema",1},{"purpose","network-logon-pair"},{"loginName",text(record.loginName)},
        {"companionName",text(record.companionName)},{"originalXml",text(record.originalXml)},
        {"originalSecurity",text(record.originalSecurity)},{"loginXml",text(record.loginXml)},
        {"companionXml",text(record.companionXml)},{"enabled",record.originalEnabled==VARIANT_TRUE}};
    for(const char* key:{"loginName","companionName","originalXml","originalSecurity","loginXml","companionXml"})
        if(json.at(key).get_ref<const std::string&>().empty())return {};
    auto bytes=json.dump();
    return bytes.size()<=fileLimit?std::move(bytes):std::string{};
}
inline std::optional<Record> decode(unsigned slot,const std::string& bytes) noexcept {
    if(!name(slot)||bytes.empty()||bytes.size()>fileLimit)return {};
    try{
        const auto json=Json::parse(bytes);
        if(!json.is_object()||json.size()!=9||!json.at("enabled").is_boolean())return {};
        const auto text=[&](const char* key){return updaterecovery::wide(json.at(key).get_ref<const std::string&>());};
        Record record{text("loginName"),text("companionName"),text("originalXml"),text("originalSecurity"),
            text("loginXml"),text("companionXml"),static_cast<VARIANT_BOOL>(json.at("enabled").get<bool>()?VARIANT_TRUE:VARIANT_FALSE)};
        if(encode(slot,record.view())!=bytes)return {};
        return record;
    }catch(...){return {};}
}
inline bool save(const std::filesystem::path& root,unsigned slot,const NetworkPairBackupView& record) noexcept {
    try {const auto filename=name(slot);return filename&&saveProtectedBytes(root,filename,encode(slot,record));}
    catch(...){return false;}
}
inline std::optional<Record> load(const std::filesystem::path& root,unsigned slot) noexcept {
    try{
        const auto filename=name(slot);
        if(!filename||!root.is_absolute())return {};
        const auto dir=openRoot(root);
        if(!dir||!protectedObject(dir.value,true))return {};
        return decode(slot,readProtected(root/filename));
    }catch(...){return {};}
}
}
