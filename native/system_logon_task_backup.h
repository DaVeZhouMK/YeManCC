#pragma once
#include "system_logon_task_migration.h"
#include "update_install_recovery.h"
#include <optional>

namespace ymcc::boottask::systemlogonbackup {
using Json=ymcc::updaterecovery::Json;
inline constexpr DWORD fileLimit=1024*1024;

struct Record {
    std::wstring folder,name,originalXml,security,replacementXml;
    VARIANT_BOOL enabled=VARIANT_FALSE;
    SystemLogonMigrationBackupView view() const noexcept {
        return {folder,name,originalXml,security,replacementXml,enabled};
    }
};

inline const wchar_t* fileName(bool root,SystemLogonTask task) noexcept {
    if(task==SystemLogonTask::Desktop)return root?L"desktop-root.v1.json":L"desktop-canonical.v1.json";
    return root?L"memory-root.v1.json":L"memory-canonical.v1.json";
}
inline bool valid(const SystemLogonMigrationBackupView& v,bool root,SystemLogonTask task) noexcept {
    const auto field=[](std::wstring_view text){return !text.empty()&&text.size()<=65536&&
        text.find(L'\0')==std::wstring_view::npos;};
    return v.folder==(root?L"\\":kRtssTaskFolder)&&
        v.name==(task==SystemLogonTask::Desktop?desktopLogonTask.name:memoryLogonTask.name)&&
        (v.enabled==VARIANT_TRUE||v.enabled==VARIANT_FALSE)&&field(v.originalXml)&&field(v.security)&&field(v.replacementXml);
}
inline std::string encode(const SystemLogonMigrationBackupView& v,bool root,SystemLogonTask task) {
    if(!valid(v,root,task))return {};
    const auto text=[](std::wstring_view field){return ymcc::updaterecovery::utf8(std::wstring(field));};
    Json record={{"schema",1},{"folder",text(v.folder)},{"name",text(v.name)},
        {"originalXml",text(v.originalXml)},{"security",text(v.security)},
        {"replacementXml",text(v.replacementXml)},{"enabled",v.enabled==VARIANT_TRUE}};
    for(const char* key:{"folder","name","originalXml","security","replacementXml"})
        if(record.at(key).get_ref<const std::string&>().empty())return {};
    auto bytes=record.dump();
    return bytes.size()<=fileLimit?std::move(bytes):std::string{};
}
inline std::optional<Record> decode(const std::string& bytes,bool root,SystemLogonTask task) noexcept {
    if(bytes.empty()||bytes.size()>fileLimit)return {};
    try {
        const auto value=Json::parse(bytes);
        if(!value.is_object()||value.size()!=7||!value.at("schema").is_number_integer()||value.at("schema")!=1||
           !value.at("enabled").is_boolean())return {};
        const auto text=[&](const char* key){return ymcc::updaterecovery::wide(value.at(key).get_ref<const std::string&>());};
        Record record{text("folder"),text("name"),text("originalXml"),text("security"),text("replacementXml"),
            static_cast<VARIANT_BOOL>(value.at("enabled").get<bool>()?VARIANT_TRUE:VARIANT_FALSE)};
        // Only the canonical format produced by this writer is accepted.
        if(encode(record.view(),root,task)!=bytes)return {};
        return record;
    } catch (...) {return {};}
}

struct FileHandle {
    HANDLE value=INVALID_HANDLE_VALUE;
    explicit FileHandle(HANDLE h) noexcept:value(h){}
    ~FileHandle(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}
    FileHandle(const FileHandle&)=delete;
    explicit operator bool() const noexcept{return value!=INVALID_HANDLE_VALUE;}
};
inline bool protectedObject(HANDLE handle,bool directory) noexcept {
    BY_HANDLE_FILE_INFORMATION info{};
    return GetFileType(handle)==FILE_TYPE_DISK&&GetFileInformationByHandle(handle,&info)&&
        ((info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0)==directory&&
        (directory||info.nNumberOfLinks==1)&&ymcc::updaterecovery::secureHandle(handle);
}
inline FileHandle openRoot(const std::filesystem::path& root) noexcept {
    // The caller passes a fixed path under a trusted parent, not a setting or IPC value.
    return FileHandle(CreateFileW(root.c_str(),READ_CONTROL|FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE,
        nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_BACKUP_SEMANTICS,nullptr));
}
inline std::string readProtected(const std::filesystem::path& path) {
    FileHandle file(CreateFileW(path.c_str(),GENERIC_READ|READ_CONTROL,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    LARGE_INTEGER size{};
    if(!file||!protectedObject(file.value,false)||!GetFileSizeEx(file.value,&size)||size.QuadPart<=0||size.QuadPart>fileLimit)return {};
    std::string bytes(static_cast<size_t>(size.QuadPart),'\0');
    DWORD actual=0;
    if(!ReadFile(file.value,bytes.data(),static_cast<DWORD>(bytes.size()),&actual,nullptr)||actual!=bytes.size())return {};
    return bytes;
}
inline std::optional<Record> load(const std::filesystem::path& root,bool historical,SystemLogonTask task) noexcept {
    try {
        if(!root.is_absolute())return {};
        const auto dir=openRoot(root);
        if(!dir||!protectedObject(dir.value,true))return {};
        return decode(readProtected(root/fileName(historical,task)),historical,task);
    } catch (...) {return {};}
}
// Shared by fixed-purpose migration journals. The filename must be a single
// caller-owned basename, not a setting, relative subtree or external path.
inline bool saveProtectedBytes(const std::filesystem::path& root,std::wstring_view name,const std::string& bytes) noexcept {
    try {
        if(!root.is_absolute()||name.empty()||name.size()>80||bytes.empty()||bytes.size()>fileLimit||
           !std::all_of(name.begin(),name.end(),[](wchar_t c){return (c>=L'a'&&c<=L'z')||
                  (c>=L'0'&&c<=L'9')||c==L'.'||c==L'-';})||name.front()==L'.'||name.back()==L'.')return false;
        const auto dir=openRoot(root);
        if(!dir||!protectedObject(dir.value,true))return false;
        const auto target=root/name;
        const auto existing=readProtected(target);
        if(!existing.empty())return existing==bytes;
        const auto temp=root/(std::wstring(name)+L".tmp-"+ymcc::updateconfig::suffix());
        struct Cleanup { const std::filesystem::path& path; bool created=false;
            ~Cleanup(){if(created)DeleteFileW(path.c_str());} } cleanup{temp};
        const auto sd=ymcc::updaterecovery::descriptor();
        SECURITY_ATTRIBUTES attributes{sizeof(attributes),sd,FALSE};
        {
            FileHandle file(CreateFileW(temp.c_str(),GENERIC_WRITE|READ_CONTROL,0,&attributes,CREATE_NEW,
                FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
            LocalFree(sd);
            if(!file)return false;
            cleanup.created=true;
            DWORD actual=0;
            if(!protectedObject(file.value,false)||!WriteFile(file.value,bytes.data(),static_cast<DWORD>(bytes.size()),&actual,nullptr)||
               actual!=bytes.size()||!FlushFileBuffers(file.value))return false;
        }
        if(readProtected(temp)!=bytes)return false;
        // Never overwrite a different backup, corrupted file, or racing publisher.
        if(MoveFileExW(temp.c_str(),target.c_str(),MOVEFILE_WRITE_THROUGH))cleanup.created=false;
        return readProtected(target)==bytes;
    } catch (...) {return false;}
}
inline bool save(const std::filesystem::path& root,bool historical,SystemLogonTask task,
        const SystemLogonMigrationBackupView& view) noexcept {
    try {return saveProtectedBytes(root,fileName(historical,task),encode(view,historical,task));}
    catch (...) {return false;}
}
}