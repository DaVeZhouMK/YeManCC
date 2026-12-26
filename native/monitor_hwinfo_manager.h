#pragma once
#include "monitor_hwinfo_transaction.h"
#include "monitor_hwinfo_elevated_power.h"
#include "process_basic_candidates.h"
#include "monitor_hwinfo_config_commit.h"
#include <filesystem>
#include "monitor_hwinfo_sensor_policy.h"
#include "monitor_freshness.h"
#include "monitor_temperature.h"
#include "monitor_voltage.h"
#include <tlhelp32.h>
#include <shellapi.h>
#include <objbase.h>
#include <wincrypt.h>
#include <filesystem>
#include <functional>
#include <chrono>
#include <memory>
#include <set>
#include <atomic>
#include <cstring>
#include <exception>
#include <mutex>
#include "../deps/json/json.hpp"

namespace ymcc::hwinfo {
using Json=nlohmann::json;
namespace fs=std::filesystem;
struct Handle {
    HANDLE h=nullptr;
    Handle()=default;explicit Handle(HANDLE v):h(v){}
    Handle(const Handle&)=delete;Handle& operator=(const Handle&)=delete;
    Handle(Handle&&v)noexcept:h(v.h){v.h=nullptr;}
    Handle&operator=(Handle&&v)noexcept{if(this!=&v){reset();h=v.h;v.h=nullptr;}return *this;}
    ~Handle(){reset();}void reset(){if(h&&h!=INVALID_HANDLE_VALUE)CloseHandle(h);h=nullptr;}
    explicit operator bool()const{return h&&h!=INVALID_HANDLE_VALUE;}
};
struct Key {HKEY h=nullptr;~Key(){if(h)RegCloseKey(h);}Key()=default;Key(const Key&)=delete;};
inline std::uint64_t clockMs(){return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count());}
inline bool exists(const std::wstring&p){const auto v=GetFileAttributesW(p.c_str());return v!=INVALID_FILE_ATTRIBUTES&&!(v&FILE_ATTRIBUTE_DIRECTORY);}
inline void winFail(int code,const char*text,DWORD e=GetLastError()){throw Error(code,text,e==ERROR_ACCESS_DENIED||e==ERROR_PRIVILEGE_NOT_HELD||e==ERROR_ELEVATION_REQUIRED,e);}
inline std::wstring env(const wchar_t*name){auto size=GetEnvironmentVariableW(name,nullptr,0);if(!size||size>32768)return {};std::wstring s(size,L'\0');const auto got=GetEnvironmentVariableW(name,s.data(),size);if(!got||got>=size)return {};s.resize(got);return s;}
inline std::wstring imagePath(HANDLE process){std::wstring s(32768,L'\0');DWORD n=static_cast<DWORD>(s.size());if(!QueryFullProcessImageNameW(process,0,s.data(),&n))return {};s.resize(n);return s;}
inline std::wstring selfPath(){std::wstring s(32768,L'\0');const auto n=GetModuleFileNameW(nullptr,s.data(),static_cast<DWORD>(s.size()));if(!n||n>=s.size())winFail(1,"YMCC image path unavailable");s.resize(n);return s;}
inline bool executablePathValid(const std::wstring&p){return !p.empty()&&p.find_first_of(std::wstring{L'\0',L'\r',L'\n',L'"'})==std::wstring::npos&&fs::path(p).is_absolute()&&lower(fs::path(p).filename().wstring())==L"hwinfo64.exe"&&exists(p);}
inline std::vector<DWORD> processes(){
    Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0));if(!snapshot)winFail(4,"HWiNFO process enumeration failed");std::vector<DWORD> out;PROCESSENTRY32W row{sizeof(row)};
    if(!Process32FirstW(snapshot.h,&row)){if(GetLastError()!=ERROR_NO_MORE_FILES)winFail(4,"HWiNFO process enumeration could not start");return out;}
    do{if(_wcsicmp(row.szExeFile,L"HWiNFO64.exe")==0)out.push_back(row.th32ProcessID);}while(Process32NextW(snapshot.h,&row));if(GetLastError()!=ERROR_NO_MORE_FILES)winFail(4,"HWiNFO process enumeration did not finish");return out;
}
inline std::vector<DWORD> freshProcessNames(bool allowLegacyRetry){
    std::vector<DWORD> pids;DWORD error=ERROR_SUCCESS;
    const auto status=ymcc::processNames::candidates(L"HWiNFO64.exe",pids,error,
        ymcc::processNames::resolveBasicQuery(),ymcc::processNames::NameMatch::CrtIgnoreCase,0);
    if(status!=ymcc::processNames::BasicResult::Complete){
        if(allowLegacyRetry)return processes();
        winFail(4,"HWiNFO process enumeration failed",error?error:ERROR_GEN_FAILURE);
    }
    return pids;
}
inline bool anyProcesses(){
    return !freshProcessNames(false).empty();
}
inline std::optional<std::string> readBytes(const std::wstring&p,std::size_t limit,bool optional=false){
    Handle f(CreateFileW(p.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));if(!f){const auto e=GetLastError();if(optional&&(e==ERROR_FILE_NOT_FOUND||e==ERROR_PATH_NOT_FOUND))return {};winFail(8,"HWiNFO configuration could not be opened",e);}
    LARGE_INTEGER size{};if(!GetFileSizeEx(f.h,&size))winFail(8,"HWiNFO configuration length unavailable");require(size.QuadPart>=0&&static_cast<unsigned long long>(size.QuadPart)<=limit,"HWiNFO configuration exceeds its byte budget");std::string s(static_cast<std::size_t>(size.QuadPart),'\0');DWORD got=0;
    if(!s.empty()&&(!ReadFile(f.h,s.data(),static_cast<DWORD>(s.size()),&got,nullptr)||got!=s.size()))winFail(8,"HWiNFO configuration changed during read");char extra=0;if(!ReadFile(f.h,&extra,1,&got,nullptr)||got!=0)throw Error(8,"HWiNFO configuration grew during read");return s;
}
inline std::string sha256SensorImage(HANDLE image){
    HCRYPTPROV provider=0;if(!CryptAcquireContextW(&provider,nullptr,nullptr,PROV_RSA_AES,CRYPT_VERIFYCONTEXT))winFail(8,"HWiNFO hash provider unavailable");struct Provider{HCRYPTPROV h;~Provider(){CryptReleaseContext(h,0);}}a{provider};
    HCRYPTHASH hash=0;if(!CryptCreateHash(provider,CALG_SHA_256,0,0,&hash))winFail(8,"HWiNFO hash unavailable");struct Hash{HCRYPTHASH h;~Hash(){CryptDestroyHash(h);}}b{hash};
    unsigned char buffer[65536];DWORD got=0;for(;;){if(!ReadFile(image,buffer,sizeof(buffer),&got,nullptr))winFail(8,"HWiNFO image hash read failed");if(!got)break;if(!CryptHashData(hash,buffer,got,0))winFail(8,"HWiNFO image hash failed");}unsigned char digest[32]{};DWORD length=32;if(!CryptGetHashParam(hash,HP_HASHVAL,digest,&length,0)||length!=32)winFail(8,"HWiNFO hash result unavailable");constexpr char hex[]="0123456789abcdef";std::string out;out.reserve(64);for(auto c:digest){out+=hex[c>>4];out+=hex[c&15];}return out;
}
inline void requireMutationPower(const std::function<bool()>& cancelled){
    if(cancelled&&cancelled())throw Error(15,"HWiNFO operation authorization retired before mutation",false,ERROR_CANCELLED);
}
inline void writeAtomic(const std::wstring&path,const std::string&bytes,bool keepExisting=false,
                        const std::function<void()>& beforeCommit={},
                        const std::function<void()>& validateReplacement={}){
    // One named recovery mutex serializes all callers, including legacy entries.
    // Guarded creation requires this call to create the file. An original
    // backup without a predecessor check may keep an existing copy.
    const bool acceptExistingBackup=keepExisting&&!validateReplacement;
    if(acceptExistingBackup&&exists(path))return;
    static std::atomic<unsigned long long> sequence{0};const auto temp=path+L".ymcc-tmp-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64())+L"-"+std::to_wstring(++sequence);
    if(beforeCommit)beforeCommit();
    Handle f(CreateFileW(temp.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));if(!f)winFail(5,"HWiNFO staged configuration could not be created");
    struct Clean{const std::wstring& p;Handle& file;~Clean(){file.reset();DeleteFileW(p.c_str());}}clean{temp,f};DWORD wrote=0;
    if((!bytes.empty()&&(!WriteFile(f.h,bytes.data(),static_cast<DWORD>(bytes.size()),&wrote,nullptr)||wrote!=bytes.size()))||!FlushFileBuffers(f.h))winFail(5,"HWiNFO staged configuration write failed");f.reset();
    const bool replaceExisting=!keepExisting&&exists(path);
    // Staging/flush can finish after sleep admission has been revoked. The
    // temporary file is still ours to clean; the live destination is not.
    if(validateReplacement)validateReplacement();
    if(beforeCommit)beforeCommit();
    if(keepExisting){
        if(!MoveFileExW(temp.c_str(),path.c_str(),MOVEFILE_WRITE_THROUGH)){
            const auto error=GetLastError();
            if(acceptExistingBackup&&(error==ERROR_FILE_EXISTS||error==ERROR_ALREADY_EXISTS)&&exists(path))return;
            winFail(5,"HWiNFO file creation failed",error);
        }
    }
    else if(replaceExisting){
        if(!ReplaceFileW(path.c_str(),temp.c_str(),nullptr,0,nullptr,nullptr)){
            const auto error=GetLastError();
            // Recovery distinguishes a refused replacement from a failed readback after commit.
            if(validateReplacement&&error==ERROR_ACCESS_DENIED)throw ConfigReplacementDenied();
            winFail(5,"HWiNFO configuration atomic replacement failed",error);
        }
    }
    else if(!MoveFileExW(temp.c_str(),path.c_str(),MOVEFILE_WRITE_THROUGH))winFail(5,"HWiNFO configuration commit failed");
    try{
        const auto verified=readBytes(path,bytes.size()+1);
        if(!verified||*verified!=bytes)throw Error(5,"HWiNFO committed bytes did not verify");
    }catch(const Error& error){
        if(validateReplacement&&temporaryConfigLock(error))throw ConfigVerificationLocked(error);
        throw;
    }
}
// Same authoritative PowerControl/yeman-settings.json used by the settings
// store (settings-baseline.json document.maxBytes). The old 16 MiB allowance
// exceeded that root's 4 MiB contract; it was not a separate HWiNFO document.
inline constexpr std::size_t acquisitionRootMaxBytes=4U*1024U*1024U;
struct AcquisitionRead {
    std::optional<bool> snapshotPolling;
    const char* state="default:read-fault";
    DWORD win32Error=ERROR_SUCCESS;
};
// Validate every token/key, including discarded branches, while retaining only
// the root version/baseline and this owner's policy. DOM callbacks can stop
// reporting keys in discarded branches and cannot enforce decoded uniqueness.
struct AcquisitionProjection : nlohmann::json_sax<Json> {
    enum class Role {Root,Baseline,Rtss,Policy,Other};
    struct Frame {bool object;Role role;Json* target;std::string pending;std::set<std::string> keys;};
    struct Selection {Json* target;Role role;};
    Json document;
    std::vector<Frame> frames;
    const char* fault="default:corrupt";
    Selection next(){
        if(frames.empty())return {&document,Role::Root};
        auto& parent=frames.back();if(!parent.object)return {nullptr,Role::Other};
        auto key=std::move(parent.pending);parent.pending.clear();Role role=Role::Other;bool retain=false;
        switch(parent.role){
        case Role::Root:
            retain=key=="schemaVersion"||key=="configurationBaseline"||key=="rtss";
            if(key=="configurationBaseline")role=Role::Baseline;else if(key=="rtss")role=Role::Rtss;break;
        case Role::Baseline:retain=key=="id"||key=="revision"||key=="legacyImported";break;
        case Role::Rtss:retain=key=="monitorAcquisition";if(retain)role=Role::Policy;break;
        case Role::Policy:retain=key=="version"||key=="enabled"||key=="snapshotPolling";break;
        default:break;
        }
        return {retain&&parent.target?&(*parent.target)[key]:nullptr,role};
    }
    template<class Value> bool value(Value&& v){const auto selected=next();if(selected.target)*selected.target=std::forward<Value>(v);return true;}
    bool null()override{return value(nullptr);}
    bool boolean(bool v)override{return value(v);}
    bool number_integer(Json::number_integer_t v)override{return value(v);}
    bool number_unsigned(Json::number_unsigned_t v)override{return value(v);}
    bool number_float(Json::number_float_t v,const std::string&)override{return value(v);}
    bool string(std::string&v)override{return value(v);}
    bool binary(Json::binary_t&)override{return false;}
    bool begin(bool object){
        if(frames.size()>=64){fault="default:depth";return false;}
        const auto selected=next();if(selected.target)*selected.target=object?Json::object():Json::array();
        frames.push_back({object,object?selected.role:Role::Other,selected.target,{},{}});return true;
    }
    bool start_object(std::size_t)override{return begin(true);}
    bool start_array(std::size_t)override{return begin(false);}
    bool key(std::string&v)override{auto& f=frames.back();if(!f.keys.insert(v).second)return false;f.pending=v;return true;}
    bool end_object()override{frames.pop_back();return true;}
    bool end_array()override{frames.pop_back();return true;}
    bool parse_error(std::size_t,const std::string&,const nlohmann::detail::exception&)override{return false;}
};
inline AcquisitionRead acquisitionDocument(const std::string&data){
    auto first=data.cbegin();if(data.compare(0,3,"\xef\xbb\xbf")==0)first+=3;
    const auto count=static_cast<int>(data.cend()-first);
    if(count&&MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,&*first,count,nullptr,0)==0)return {{},"default:encoding"};
    if(data.find('\0')!=std::string::npos)return {{},"default:corrupt"};
    AcquisitionProjection parsed;
    if(!Json::sax_parse(first,data.cend(),&parsed,Json::input_format_t::json,true))return {{},parsed.fault};
    const auto& d=parsed.document;if(!d.is_object())return {{},"default:corrupt"};
    const auto schema=d.find("schemaVersion");if(schema!=d.end()){
        if(!schema->is_number_integer()||*schema<0)return {{},"default:corrupt"};
        if(*schema>1)return {{},"default:future"};
    }
    const auto baseline=d.find("configurationBaseline");if(baseline!=d.end()){
        if(!baseline->is_object())return {{},"default:corrupt"};
        const auto id=baseline->find("id"),revision=baseline->find("revision"),imported=baseline->find("legacyImported");
        if(id==baseline->end()||!id->is_string()||revision==baseline->end()||!revision->is_number_integer()||
            imported==baseline->end()||!imported->is_boolean()||!imported->get<bool>())return {{},"default:corrupt"};
        if(*id!="ymcc-settings"||*revision!=1)return {{},"default:future"};
    }
    const auto rtss=d.find("rtss");if(rtss==d.end()||rtss->is_null())return {{},"default:absent"};
    if(!rtss->is_object())return {{},"default:corrupt"};
    const auto policy=rtss->find("monitorAcquisition");if(policy==rtss->end()||policy->is_null())return {{},"default:absent"};
    if(!policy->is_object())return {{},"default:corrupt"};
    const auto version=policy->find("version"),enabled=policy->find("enabled"),snapshot=policy->find("snapshotPolling");
    if(version==policy->end()||!version->is_number_integer()||enabled==policy->end()||!enabled->is_boolean()||
        (snapshot!=policy->end()&&!snapshot->is_boolean()))return {{},"default:corrupt"};
    if(*version!=1)return {{},"default:future"};
    if(!enabled->get<bool>())return {{},"default:disabled"};
    if(snapshot==policy->end())return {{},"default:corrupt"};
    return {snapshot->get<bool>(),"configured"};
}
inline AcquisitionRead readAcquisition(const std::wstring&powerControl)noexcept{
    try{
        // Refuse non-directories and reparse endpoints instead of following an
        // unexpected settings root. Only this read fault falls back; INI and
        // ownership-journal failures still use their original strict behavior.
        Handle parent(CreateFileW(powerControl.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
            nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!parent){const auto e=GetLastError();return {{},e==ERROR_FILE_NOT_FOUND||e==ERROR_PATH_NOT_FOUND?"default:missing":"default:read-fault",e};}
        BY_HANDLE_FILE_INFORMATION directory{};
        if(GetFileType(parent.h)!=FILE_TYPE_DISK||!GetFileInformationByHandle(parent.h,&directory)||
            !(directory.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)||(directory.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT))return {{},"default:read-fault"};
        const auto path=(fs::path(powerControl)/L"yeman-settings.json").wstring();
        Handle file(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
            FILE_FLAG_SEQUENTIAL_SCAN|FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!file){const auto e=GetLastError();return {{},e==ERROR_FILE_NOT_FOUND||e==ERROR_PATH_NOT_FOUND?"default:missing":"default:read-fault",e};}
        BY_HANDLE_FILE_INFORMATION before{};
        if(GetFileType(file.h)!=FILE_TYPE_DISK||!GetFileInformationByHandle(file.h,&before)||
            (before.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)))return {{},"default:read-fault"};
        const auto size=(static_cast<std::uint64_t>(before.nFileSizeHigh)<<32)|before.nFileSizeLow;
        if(size>acquisitionRootMaxBytes)return {{},"default:oversize"};
        std::string data(static_cast<std::size_t>(size),'\0');DWORD got=0;
        if(!data.empty()&&(!ReadFile(file.h,data.data(),static_cast<DWORD>(data.size()),&got,nullptr)||got!=data.size()))return {{},"default:read-fault",GetLastError()};
        char extra=0;if(!ReadFile(file.h,&extra,1,&got,nullptr)||got)return {{},"default:read-fault",GetLastError()};
        BY_HANDLE_FILE_INFORMATION after{};
        if(!GetFileInformationByHandle(file.h,&after)||before.nFileSizeHigh!=after.nFileSizeHigh||before.nFileSizeLow!=after.nFileSizeLow||
            CompareFileTime(&before.ftLastWriteTime,&after.ftLastWriteTime)!=0)return {{},"default:read-fault"};
        return acquisitionDocument(data);
    }catch(...){return {{},"default:read-fault"};}
}
inline std::optional<bool> acquisition(const std::wstring&powerControl,AcquisitionRead* observation=nullptr)noexcept{
    const auto read=readAcquisition(powerControl);if(observation)*observation=read;return read.snapshotPolling;
}
inline std::wstring registryString(HKEY parent,const wchar_t*value){DWORD type=0,size=0;auto r=RegQueryValueExW(parent,value,nullptr,&type,nullptr,&size);if(r==ERROR_FILE_NOT_FOUND)return {};if(r!=ERROR_SUCCESS||type!=REG_SZ||size>65536||size%2)return {};std::wstring s(size/2,L'\0');if(RegQueryValueExW(parent,value,nullptr,&type,reinterpret_cast<BYTE*>(s.data()),&size)!=ERROR_SUCCESS)return {};while(!s.empty()&&s.back()==L'\0')s.pop_back();if(s.find(L'\0')!=std::wstring::npos)return {};return s;}
inline std::wstring registeredHwinfoPath(){
    for(auto hive:{HKEY_LOCAL_MACHINE,HKEY_CURRENT_USER})for(auto view:{KEY_WOW64_64KEY,KEY_WOW64_32KEY}){
        Key app;
        if(RegOpenKeyExW(hive,L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\HWiNFO64.exe",0,KEY_QUERY_VALUE|view,&app.h)!=ERROR_SUCCESS)continue;
        auto path=trim(registryString(app.h,L""));
        if(path.size()>=2&&path.front()==L'"'&&path.back()==L'"')path=path.substr(1,path.size()-2);
        if(executablePathValid(path))return path;
    }
    return {};
}
inline std::wstring resolve(const std::wstring& explicitPath){
    if(!explicitPath.empty()){if(!executablePathValid(explicitPath))throw Error(2,"The explicit HWiNFO64.exe path is invalid or missing");return fs::absolute(explicitPath).lexically_normal().wstring();}
    for(auto pid:processes()){Handle p(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid));if(p){auto path=imagePath(p.h);if(executablePathValid(path))return path;}}
    for(const auto* name:{L"ProgramFiles",L"ProgramFiles(x86)",L"LOCALAPPDATA"}){const auto base=env(name);if(base.empty())continue;auto candidate=(fs::path(base)/L"HWiNFO64"/L"HWiNFO64.exe").wstring();if(executablePathValid(candidate))return candidate;}
    if(auto path=registeredHwinfoPath();!path.empty())return path;
    for(auto hive:{HKEY_LOCAL_MACHINE,HKEY_CURRENT_USER})for(auto view:{KEY_WOW64_64KEY,KEY_WOW64_32KEY}){
        Key uninstall;if(RegOpenKeyExW(hive,L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",0,KEY_READ|view,&uninstall.h)!=ERROR_SUCCESS)continue;
        for(DWORD i=0;i<4096;++i){wchar_t name[512];DWORD length=512;const auto r=RegEnumKeyExW(uninstall.h,i,name,&length,nullptr,nullptr,nullptr,nullptr);if(r==ERROR_NO_MORE_ITEMS)break;if(r!=ERROR_SUCCESS)continue;Key app;if(RegOpenKeyExW(uninstall.h,name,0,KEY_READ|view,&app.h)!=ERROR_SUCCESS)continue;if(lower(registryString(app.h,L"DisplayName")).find(L"hwinfo")==std::wstring::npos)continue;
            const auto directory=registryString(app.h,L"InstallLocation");if(!directory.empty()){auto p=(fs::path(directory)/L"HWiNFO64.exe").wstring();if(executablePathValid(p))return p;}
            auto icon=registryString(app.h,L"DisplayIcon");const auto comma=icon.rfind(L',');if(comma!=std::wstring::npos&&icon.find_first_not_of(L" -0123456789",comma+1)==std::wstring::npos)icon.erase(comma);icon=trim(icon);if(icon.size()>=2&&icon.front()==L'"'&&icon.back()==L'"')icon=icon.substr(1,icon.size()-2);if(executablePathValid(icon))return icon;
        }
    }return {};
}
inline bool settingsPublicationFresh(std::uint64_t pollSeconds, unsigned period, std::uint64_t now){
    return pollSeconds && monitorProducerAgeMs(pollSeconds,now)<monitorFreshnessThresholdMs(period);
}
inline std::optional<std::uint64_t> settingsPublicationBirthSecond(std::uint64_t created100ns){
    constexpr std::uint64_t unixEpoch100ns=116444736000000000ULL, ticksPerSecond=10000000ULL;
    if(created100ns<unixEpoch100ns)return {};
    return (created100ns-unixEpoch100ns)/ticksPerSecond;
}
inline std::optional<Proof> proofFromView(const unsigned char*view,std::size_t capacity,unsigned index,unsigned expected,
    std::uint64_t now,std::optional<std::uint64_t> birthSecond={},bool* retired=nullptr){
    if(retired)*retired=false;
    if(!view||capacity<44||!periodAllowed(expected))return {};
        const auto u32=[&](std::size_t offset){std::uint32_t v=0;std::memcpy(&v,view+offset,4);return v;};const auto stamp=[&](){MonitorHeaderStamp s;s.signature=u32(0);s.version=u32(4);s.revision=u32(8);std::memcpy(&s.pollTime,view+12,8);s.sensorOffset=u32(20);s.sensorSize=u32(24);s.sensorCount=u32(28);s.readingOffset=u32(32);s.readingSize=u32(36);s.readingCount=u32(40);return s;};
        const auto a=stamp();if(a.signature!=0x53695748||a.readingSize<316||a.readingSize>16384||!a.readingCount||a.readingCount>100000||a.sensorOffset<44||a.sensorOffset>capacity||!monitorSensorTableFits(a))return {};
        const auto total=a.readingSize*a.readingCount;if(total>33554432ULL||a.readingOffset>=capacity||a.readingOffset+total>capacity)return {};
        const bool known=a.version==2&&a.sensorOffset>=48&&capacity>=48;const auto period=known?u32(44):0;
        // Only a stable, well-formed frame strictly before the birth second can
        // account for an old mapping during the bounded startup wait.
        const bool older=retired&&birthSecond&&a.pollTime&&a.pollTime<*birthSecond&&a.pollTime<=now/1000ULL;
        if(!older){
            if(expected&&(!known||period!=expected))return {};
            if(!settingsPublicationFresh(a.pollTime,period,now))return {};
        }
        if (a.sensorCount != 0) {
            // Most publications qualify on their first row. A table where
            // every row points outside the sensor table cannot prove health.
            std::uint64_t row = 0;
            for (; row < a.readingCount; ++row) {
                if (u32(a.readingOffset + row * a.readingSize + 4) < a.sensorCount) break;
            }
            if (row == a.readingCount) return {};
        } else {
            volatile unsigned char readable = view[a.readingOffset];
            (void)readable;
        }
        const auto b=stamp();
        if(!monitorHeaderStable(a,b)||(known&&u32(44)!=period))return {};
        if(older){*retired=true;return {};}
        return Proof{a.pollTime,{index,a.version,a.revision,a.sensorOffset,a.sensorSize,a.sensorCount,a.readingOffset,a.readingSize,a.readingCount,known?1ULL:0ULL,period}};
}
enum class SensorRuntime {Unconfirmed, Suppressed, Publishing};
struct SensorRuntimeCheck {
    bool b850m;
    SensorRuntime result=SensorRuntime::Unconfirmed;
    bool retainB850mFallbacks=false;
    unsigned cStateRows=0;
};
inline bool isManagedRuntimeGroup(std::uint32_t id,std::uint32_t instance,bool b850m){
    if(id==0xF0000101u||id==0xF0000302u)return instance<=31;
    return instance==0&&(id==0xF00F5000u||(b850m&&id==0xF7067010u));
}
inline SensorRuntime sensorRuntimeFromView(const unsigned char* view,std::size_t capacity,
    const Proof& proof,bool b850m,unsigned expected=0,bool retainB850mFallbacks=false,unsigned* cStateRows=nullptr){
    if(cStateRows)*cStateRows=0;
    unsigned residencyRows=0;
    const auto& [index,version,revision,so,ss,sc,ro,rs,rc,known,period]=proof.layout;
    if(!view||version!=2||!known||so<48||so>ro||ro>=capacity||
        ss<136||ss>16384||!sc||sc>4096||sc>(ro-so)/ss||
        rs<316||rs>16384||!rc||rc>100000||rc>(capacity-ro)/rs)return SensorRuntime::Unconfirmed;
    if(retainB850mFallbacks&&(!b850m||rs<460))return SensorRuntime::Unconfirmed;
    const auto readRuntime = [&] {
        const auto readU32 = [](const unsigned char* p) {
            std::uint32_t value = 0;
            std::memcpy(&value, p, sizeof(value));
            return value;
        };
        enum class Group : unsigned char { Other, Suppressed, Fallback, Residency };
        std::array<Group,4096> managed{};
        for (std::size_t i = 0; i < sc; ++i) {
            const auto* group = view + so + i * ss;
            const auto id = readU32(group), instance = readU32(group + 4);
            if(retainB850mFallbacks&&id==0xF7067010u&&instance==0)managed[i]=Group::Fallback;
            else if(isManagedRuntimeGroup(id,instance,b850m))managed[i]=id==0xF0000302u?Group::Residency:Group::Suppressed;
        }
        bool publishing = false, temperature = false, voltage = false, fallbacksUsable = true;
        for (std::size_t i = 0; i < rc; ++i) {
            const auto* row = view + ro + i * rs;
            const auto slot = readU32(row + 4);
            if (slot >= sc) return SensorRuntime::Unconfirmed;
            if(managed[slot]==Group::Residency){++residencyRows;publishing=true;continue;}
            if(managed[slot]==Group::Suppressed)publishing=true;
            if(managed[slot]!=Group::Fallback)continue;
            const auto kind=readU32(row), readingId=readU32(row+8);
            const auto* unit=reinterpret_cast<const char*>(row+444);
            const auto* end=static_cast<const char*>(std::memchr(unit,0,16));
            if(!end)return SensorRuntime::Unconfirmed;
            const std::string_view unitText(unit,end);
            double value = 0.0;
            std::memcpy(&value, row + 284, sizeof(value));
            if (readingId == 0x01000007u && kind == 1 &&
                std::memcmp(row + 12, "CPU Package", sizeof("CPU Package")) == 0 &&
                monitortemperature::knownUtf8Unit(unitText) && !temperature) {
                temperature = true;
                const auto unit = monitortemperature::explicitUnit(unitText);
                if (monitortemperature::celsius(unit, value) < 0.0) fallbacksUsable = false;
            } else if (readingId == 0x02000000u && kind == 2 &&
                       std::memcmp(row + 12, "Vcore", sizeof("Vcore")) == 0 && unitText == "V" && !voltage) {
                voltage = true;
                if (!monitorvoltage::valid(value)) fallbacksUsable = false;
            } else {
                publishing = true;
            }
        }
        if(publishing)return SensorRuntime::Publishing;
        if (retainB850mFallbacks && (!temperature || !voltage || !fallbacksUsable)) return SensorRuntime::Unconfirmed;
        return SensorRuntime::Suppressed;
    };
    const auto publicationCurrent = [&](std::uint64_t sampledAt) {
        return proofFromView(view, capacity, static_cast<unsigned>(index), expected, sampledAt) == proof;
    };
    const auto observed = readRuntime();
    if (observed == SensorRuntime::Unconfirmed || !publicationCurrent(clockMs())) return SensorRuntime::Unconfirmed;
    if (observed == SensorRuntime::Publishing) {
        if(cStateRows)*cStateRows=residencyRows;
        return observed;
    }

    // Recheck absence because group IDs and row slots can change while the
    // producer still presents the same second-resolution header.
    const auto confirmationTime = clockMs();
    if (readRuntime() != SensorRuntime::Suppressed || !publicationCurrent(confirmationTime)) return SensorRuntime::Unconfirmed;
    return SensorRuntime::Suppressed;
}
inline bool settingsPublicationAfterBirth(std::uint64_t pollSeconds,std::uint64_t created100ns){
    const auto birthSecond=settingsPublicationBirthSecond(created100ns);
    // HWiNFO uses whole Unix seconds. A retained map can still publish the birth second.
    return birthSecond&&pollSeconds>*birthSecond;
}
struct ProducerPublicationCutoff {
    std::uint64_t birth100ns=0;
    bool rejectedMap=false;
};
inline std::optional<Proof> sharedProof(unsigned expected=0,SensorRuntimeCheck* runtime=nullptr,
    bool* noMappings=nullptr,ProducerPublicationCutoff* cutoff=nullptr,bool* retiredMappingsOnly=nullptr){
    if(retiredMappingsOnly)*retiredMappingsOnly=false;
    const auto birthSecond=retiredMappingsOnly&&cutoff?settingsPublicationBirthSecond(cutoff->birth100ns):std::nullopt;
    unsigned absent=0,retired=0;
    if(cutoff)cutoff->rejectedMap=false;
    if(runtime){runtime->result=SensorRuntime::Unconfirmed;runtime->cStateRows=0;}
    if(noMappings)*noMappings=false;
    if(!periodAllowed(expected))return {};
    if(noMappings)*noMappings=true;
    const wchar_t*names[]={L"Global\\HWiNFO_SENS_SM2",L"HWiNFO_SENS_SM2",L"Global\\HWiNFO_SENS_SM",L"HWiNFO_SENS_SM"};
    for(unsigned index=0;index<4;++index){
        Handle mapping(OpenFileMappingW(FILE_MAP_READ,FALSE,names[index]));
        if(!mapping){
            if(noMappings||birthSecond){
                if(GetLastError()==ERROR_FILE_NOT_FOUND)++absent;
                else if(noMappings)*noMappings=false;
            }
            continue;
        }
        if(noMappings)*noMappings=false;
        const auto*view=static_cast<const unsigned char*>(MapViewOfFile(mapping.h,FILE_MAP_READ,0,0,0));if(!view)continue;
        struct Unmap{const void*p;~Unmap(){UnmapViewOfFile(p);}}unmap{view};MEMORY_BASIC_INFORMATION info{};
        if(!VirtualQuery(view,&info,sizeof(info)))continue;
        bool oldMapping=false;
        const auto proof=proofFromView(view,info.RegionSize,index,expected,clockMs(),birthSecond,birthSecond?&oldMapping:nullptr);
        if(oldMapping)++retired;
        if(proof){
            // A recently retired producer's higher-priority mapping may still be readable.
            if(cutoff&&!settingsPublicationAfterBirth(proof->poll,cutoff->birth100ns)){
                cutoff->rejectedMap=true;
                continue;
            }
            if(runtime)runtime->result=sensorRuntimeFromView(view,info.RegionSize,*proof,runtime->b850m,expected,runtime->retainB850mFallbacks,&runtime->cStateRows);
            return proof;
        }
    }
    if(retiredMappingsOnly)*retiredMappingsOnly=retired!=0&&retired+absent==std::size(names);
    return {};
}
inline bool matchesSettingsProducer(HANDLE process,DWORD pid,const std::wstring& path){
    DWORD selfSession=0,producerSession=0;
    return process&&GetProcessId(process)==pid&&lower(imagePath(process))==lower(path)&&
        ProcessIdToSessionId(GetCurrentProcessId(),&selfSession)&&ProcessIdToSessionId(pid,&producerSession)&&
        selfSession==producerSession;
}
inline std::uint64_t heldProcessBirth100ns(HANDLE process){
    FILETIME created{},exit{},kernel{},user{};
    if(!process||!GetProcessTimes(process,&created,&exit,&kernel,&user))return 0;
    return (std::uint64_t{created.dwHighDateTime}<<32)|created.dwLowDateTime;
}
struct SettingsProducer {
    Handle process;
    DWORD pid=0;
    std::uint64_t birth100ns=0;
    // Read-only settings still require two independent censuses around the map.
    // Explicit images and transactions retain their original enumeration.
    bool statusOnly=false;
    std::vector<DWORD> census()const{return statusOnly?freshProcessNames(true):processes();}
    explicit SettingsProducer(const std::wstring& path,bool status=false):statusOnly(status){
        const auto names=census();
        if(names.size()!=1)return;
        Handle candidate(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,names.front()));
        if(!candidate||!matchesSettingsProducer(candidate.h,names.front(),path))return;
        birth100ns=heldProcessBirth100ns(candidate.h);
        pid=names.front();process=std::move(candidate);
    }
    bool live()const{return process&&WaitForSingleObject(process.h,0)==WAIT_TIMEOUT;}
    bool publishedAfterBirth(const Proof& proof)const{
        return settingsPublicationAfterBirth(proof.poll,birth100ns);
    }
    bool current()const{
        if(!live())return false;
        const auto names=census();
        return names.size()==1&&names.front()==pid&&live();
    }
};
template<class Enumerate,class IsLive>
bool savingStopScopeCurrent(DWORD pid,Enumerate enumerate,IsLive live){
    if(!pid)return enumerate().empty();
    if(!live())return false;
    const auto names=enumerate();
    return names.size()==1&&names.front()==pid&&live();
}
struct SavingStopScope {
    Handle held;
    DWORD pid=0;
    explicit SavingStopScope(const std::wstring& path){
        const auto names=processes();
        if(names.empty())return;
        if(names.size()!=1)throw Error(4,"Multiple HWiNFO64.exe instances; sensor saving was not changed");
        pid=names.front();
        held=Handle(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid));
        if(!held)winFail(4,"HWiNFO sensor saving could not pin the running producer");
        if(!matchesSettingsProducer(held.h,pid,path))
            throw Error(4,"The running HWiNFO image or user session differs from the sensor saving target");
        check();
    }
    void check() const{
        if(!savingStopScopeCurrent(pid,processes,[this]{return WaitForSingleObject(held.h,0)==WAIT_TIMEOUT;}))
            throw Error(4,"HWiNFO producer changed before the sensor saving stop");
    }
    Handle openForStop(const std::wstring& path) const{
        check();
        if(!held)return {};
        Handle target(OpenProcess(PROCESS_TERMINATE|PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid));
        if(!target)winFail(4,"HWiNFO sensor saving could not open the pinned producer for stop");
        if(!matchesSettingsProducer(target.h,pid,path))throw Error(4,"HWiNFO sensor saving stop identity changed");
        check();
        return target;
    }
};
inline bool sensorRegistryGroupAllowed(const std::wstring& group){return policyItemAllowed(group,true,false);}
inline SensorState readSensor(const std::wstring& group){require(sensorRegistryGroupAllowed(group),"Unsupported unused-sensor group identity");Key key;const auto path=L"Software\\HWiNFO64\\Sensors\\"+group;auto rc=RegOpenKeyExW(HKEY_CURRENT_USER,path.c_str(),0,KEY_QUERY_VALUE|KEY_WOW64_64KEY,&key.h);if(rc==ERROR_FILE_NOT_FOUND)return {};if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO sensor preference read failed",rc);DWORD type=0,size=sizeof(DWORD),value=0;rc=RegQueryValueExW(key.h,L"Enabled",nullptr,&type,reinterpret_cast<BYTE*>(&value),&size);if(rc==ERROR_FILE_NOT_FOUND)return {};if(rc!=ERROR_SUCCESS||type!=REG_DWORD||size!=4)throw Error(8,"Unexpected sensor Enabled registry type");return {true,value};}
inline void writeSensor(const std::wstring&group,SensorState state,const std::function<bool()>& cancelled={}){require(sensorRegistryGroupAllowed(group),"Unsupported unused-sensor group identity");Key key;const auto path=L"Software\\HWiNFO64\\Sensors\\"+group;LSTATUS rc;
    if(state.exists){requireMutationPower(cancelled);rc=RegCreateKeyExW(HKEY_CURRENT_USER,path.c_str(),0,nullptr,0,KEY_SET_VALUE|KEY_WOW64_64KEY,nullptr,&key.h,nullptr);if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO sensor preference open failed",rc);requireMutationPower(cancelled);rc=RegSetValueExW(key.h,L"Enabled",0,REG_DWORD,reinterpret_cast<const BYTE*>(&state.value),sizeof(DWORD));}
    else{rc=RegOpenKeyExW(HKEY_CURRENT_USER,path.c_str(),0,KEY_SET_VALUE|KEY_WOW64_64KEY,&key.h);if(rc==ERROR_FILE_NOT_FOUND)return;if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO sensor preference open failed",rc);requireMutationPower(cancelled);rc=RegDeleteValueW(key.h,L"Enabled");if(rc==ERROR_FILE_NOT_FOUND)return;}
    if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO sensor preference write failed",rc);
}
struct SensorJournalOperations {
    std::wstring destination;
    std::function<bool()> cancelled;
    explicit SensorJournalOperations(std::wstring path,std::function<bool()> cancel={}):destination(std::move(path)),cancelled(std::move(cancel)){}
    bool interrupted(){return cancelled&&cancelled();}
    std::optional<std::string> read(const std::string&kind){return readBytes(destination+L".ymcc-sensor-groups-"+sensorWide(kind)+L".json",kind==sensorPolicyKey?sensorPolicyByteLimit:16384,true);}
    void write(const std::string&kind,const std::string&value,const std::optional<std::string>&expected){
        const auto path=destination+L".ymcc-sensor-groups-"+sensorWide(kind)+L".json";
        const auto verifyPredecessor=[&]{
            require(read(kind)==expected,"Sensor receipt changed concurrently");
        };
        verifyPredecessor();
        writeAtomic(path,value,!expected,[this]{requireMutationPower(cancelled);},verifyPredecessor);
        require(read(kind)==std::optional<std::string>{value},"Sensor receipt write unconfirmed");
    }
    std::wstring executable;
    static constexpr auto previousImage="670a7f202ec2086b34e46e9c11d8a00643a44e2f6cff314b13016828fc9efb3f";
    static constexpr auto currentImage="8ec6b6363144996c0c8a2a0bd20214bea3767668af288a9e46e767fc776f0d8d";
    static constexpr std::uint64_t legacyBytes=11484648,previousBytes=11552232,currentBytes=12694504;
    static constexpr const char* expectedImage(std::uint64_t bytes){
        if(bytes==currentBytes)return currentImage;
        if(bytes==previousBytes)return previousImage;
        if(bytes==legacyBytes)return verifiedSensorImage;
        return nullptr;
    }
    static constexpr bool supportsFallbacks(std::uint64_t bytes){
        return bytes==currentBytes||bytes==previousBytes;
    }
    Handle verifiedImage;
    bool verifiedLegacy=false;
    bool verified(){
        if(verifiedImage)return true;
        // Qualify the bytes on one handle, retaining the share restrictions
        // until this instance is done applying the sensor policy.
        Handle file(CreateFileW(executable.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
        if(!file)winFail(8,"HWiNFO image could not be hashed");
        LARGE_INTEGER size{};
        if(!GetFileSizeEx(file.h,&size))winFail(8,"HWiNFO image length unavailable");
        const auto expected=expectedImage(size.QuadPart);
        if(!expected)return false;
        const bool legacy=size.QuadPart==legacyBytes;
        if(sha256SensorImage(file.h)!=expected)return false;
        verifiedLegacy=legacy;
        verifiedImage=std::move(file);
        return true;
    }
    bool automaticBudget(){return verified()&&verifiedLegacy;}
    static bool preferencesEnabled(const std::vector<Entry>& validated){
        for(const auto& entry:validated){
            if(entry.identity!=L"settings\x1frememberpreferences")continue;
            unsigned value=0;
            return number(entry.value,value)&&value!=0;
        }
        return true;
    }
    static bool preferencesEnabled(const Ini& ini){return preferencesEnabled(entries(ini));}
    bool enabled(){return preferencesEnabled(decodeIni(*readBytes(destination,262144)));}
    void stopped(){if(anyProcesses())throw Error(4,"Producer running; sensor debt unchanged");}
    std::vector<std::wstring> configuredItems(const std::wstring& group){
        require(policyItemAllowed(group,true,true),"Unsupported sensor preference group");
        Key key;const auto path=L"Software\\HWiNFO64\\Sensors\\"+group;
        auto rc=RegOpenKeyExW(HKEY_CURRENT_USER,path.c_str(),0,KEY_ENUMERATE_SUB_KEYS|KEY_WOW64_64KEY,&key.h);
        if(rc==ERROR_FILE_NOT_FOUND)return {};
        if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO sensor item preferences could not be read",rc);
        std::vector<std::wstring> items;
        for(DWORD i=0;i<=sensorPolicyItemLimit;++i){
            wchar_t name[256];DWORD length=std::size(name);
            rc=RegEnumKeyExW(key.h,i,name,&length,nullptr,nullptr,nullptr,nullptr);
            if(rc==ERROR_NO_MORE_ITEMS)return items;
            if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO sensor item preferences could not be read",rc);
            items.push_back(group+L"\\"+std::wstring(name,length));
        }
        throw Error(8,"HWiNFO sensor item preferences exceed their budget");
    }
    SensorState state(const std::wstring&group){return readSensor(group);}
    void set(const std::wstring&group,SensorState value){writeSensor(group,value,cancelled);}
};
inline std::optional<std::string> validateIniBackups(const std::wstring&destination){
    if(const auto original=readBytes(destination+L".ymcc-original.bak",262144,true))(void)entries(decodeIni(*original));
    auto last=readBytes(destination+L".ymcc-last.bak",262144,true);
    if(last)(void)entries(decodeIni(*last));
    return last;
}
inline std::string applySensorBudget(const std::wstring&exe,const std::wstring&destination,const std::function<bool()>& cancelled={}){SensorJournalOperations ops(destination,cancelled);ops.executable=exe;return sensorJournalBudget(ops);}

inline std::wstring settingsPath(const std::wstring& candidate={}){
    static std::mutex mutex;static std::wstring cached;
    std::lock_guard lock(mutex);
    if(!candidate.empty())cached=candidate;
    if(executablePathValid(cached))return cached;
    for(const auto* name:{L"ProgramFiles",L"ProgramFiles(x86)",L"LOCALAPPDATA"}){
        const auto base=env(name);if(base.empty())continue;
        const auto exe=(fs::path(base)/L"HWiNFO64"/L"HWiNFO64.exe").wstring();
        if(executablePathValid(exe))return exe;
    }
    return registeredHwinfoPath();
}
inline bool policyB850m(){
    Key key;const auto rc=RegOpenKeyExW(HKEY_LOCAL_MACHINE,L"HARDWARE\\DESCRIPTION\\System\\BIOS",0,KEY_QUERY_VALUE,&key.h);
    if(rc!=ERROR_SUCCESS)winFail(8,"HWiNFO motherboard identity unavailable",rc);
    return lower(trim(registryString(key.h,L"BaseBoardManufacturer")))==L"asustek computer inc."&&
        lower(trim(registryString(key.h,L"BaseBoardProduct")))==L"tuf gaming b850m-plus";
}
template<class Ops> std::string cachedSensorPolicy(Ops& sensor,bool* committedB850m=nullptr,bool* retainedFallbacks=nullptr,
    std::optional<std::string>* observedReceipt=nullptr){
    try{
        if(auto raw=sensor.read(sensorPolicyKey)){
            const auto policy=parseSensorPolicy(*raw,sensor.destination);
            if(observedReceipt)*observedReceipt=std::move(raw);
            if(!policy.pending){
                if(committedB850m)*committedB850m=policy.b850m;
                if(retainedFallbacks)*retainedFallbacks=policy.retainB850mFallbacks;
            }
            return policy.rollingBack?sensorRollbackPending:policy.conflict?"unconfirmed-sensor-conflict":
                policy.applying?sensorApplyInterrupted:policy.pending?"unconfirmed-prior-debt":policy.saving?"budget-on":"budget-off";
        }
        // Legacy records lack the new scope and cannot confirm the new switch.
        if(observedReceipt)observedReceipt->reset();
        return "budget-unconfigured";
    }catch(...){return "unconfirmed-sensor-cache";}
}
template<class Ops,class BoardReader>
bool sensorSavingPreferencesMatch(Ops& sensor,bool b850m,bool saving,bool retainB850mFallbacks,
    BoardReader currentBoard){
    return currentBoard()==b850m&&observeSensorSaving(sensor,b850m,saving,retainB850mFallbacks)==saving;
}
// A legacy restore may preserve user-disabled values. It is not the v2
// whole-scope OFF setting and must never be confirmed or logged as such.
inline std::string legacyPolicyHealth(std::string health){
    return health=="budget-off"?"legacy-budget-off":std::move(health);
}
inline bool sensorCandidate(const std::wstring& exe){
    WIN32_FILE_ATTRIBUTE_DATA data{};
    if(!GetFileAttributesExW(exe.c_str(),GetFileExInfoStandard,&data)||data.nFileSizeHigh)return false;
    return SensorJournalOperations::expectedImage(data.nFileSizeLow)!=nullptr;
}
inline bool matchingManagedGlobalPeriod(const Json& status){
    return matchingManagedGlobalPeriod(status.at("globalMs").get<unsigned>(),status.at("runtimePeriodMs").get<unsigned>());
}
inline const char* sensorSavingRuntimeFailure(bool saving,SensorRuntime runtime,unsigned configured,unsigned running){
    // Only ON requires managed readings to be suppressed. Some managed groups
    // have no readings on this machine, so OFF cannot require their presence.
    if(saving&&runtime==SensorRuntime::Publishing)return "unconfirmed-sensor-publishing";
    if(saving&&runtime!=SensorRuntime::Suppressed)return "unconfirmed-sensor-runtime";
    if(!matchingManagedGlobalPeriod(configured,running))return "unconfirmed-sensor-period";
    return nullptr;
}
// Transaction callers may supply their existing producer pin for this exact image path.
inline Json monitorSettingsStatusReadback(const std::wstring& exe,bool probe,const SettingsProducer* held,bool statusOnly=false){
    if(exe.empty())throw Error(2,"HWiNFO64.exe was not found");
    if(probe)settingsPath(exe);
    const auto destination=(fs::path(exe).parent_path()/L"HWiNFO64.INI").wstring();
    const auto bytes=readBytes(destination,262144,true);
    const auto initial=bytes?std::optional{entries(decodeIni(*bytes))}:std::nullopt;
    const auto intervals=initial?readPollIntervals(*initial):pollIntervals(PollPreset::Slow);
    const auto preset=identifyPollPreset(intervals);
    SensorJournalOperations sensor(destination);sensor.executable=exe;
    const bool supported=initial&&SensorJournalOperations::preferencesEnabled(*initial)&&
        (probe?sensor.verified():sensorCandidate(exe));
    std::optional<bool> saving;
    bool b850m=false, retainB850mFallbacks=false;
    std::optional<std::string> observedReceipt;
    auto health=cachedSensorPolicy(sensor,&b850m,&retainB850mFallbacks,&observedReceipt);
    const auto committed=health=="budget-on"||health=="budget-off";
    if(supported){
        if(probe){
            try{
                const bool currentBoard=policyB850m();
                saving=observeSensorSaving(sensor,currentBoard,{},retainB850mFallbacks);
                if(!health.starts_with("unconfirmed")&&(!saving.has_value()||
                    (committed&&(currentBoard!=b850m||saving!=std::optional{health=="budget-on"}))))
                    health="unconfirmed-sensor-preference-drift";
                b850m=currentBoard;
            }catch(...){health="unconfirmed-sensor-preferences";}
        }else if(committed)saving=health=="budget-on";
    }
    if(retainB850mFallbacks){
        // Writes already pin the verified image. Normal status checks use the
        // current image size and exact shared-memory identities, as for other
        // cached policies. An explicit probe also verifies the image digest.
        WIN32_FILE_ATTRIBUTE_DATA image{};
        if((probe&&(!supported||sensor.verifiedLegacy))||
            (!probe&&(!GetFileAttributesExW(exe.c_str(),GetFileExInfoStandard,&image)||image.nFileSizeHigh||
                !SensorJournalOperations::supportsFallbacks(image.nFileSizeLow))))health="unconfirmed-sensor-image";
    }
    if(health.starts_with("unconfirmed"))saving.reset();
    SensorRuntimeCheck runtime{b850m,SensorRuntime::Unconfirmed,retainB850mFallbacks};
    std::optional<SettingsProducer> opened;
    auto* producer=held;
    std::optional<Proof> proof;
    ProducerPublicationCutoff cutoff;
    try{
        // The map has no executable identity. Hold the matching process
        // from before the observation through final readback.
        if(!producer){
            opened.emplace(exe,statusOnly);
            producer=&*opened;
        }
        // Even a reused pin needs unique ownership before and after reading the map.
        if(held?producer->current():producer->live()){
            cutoff.birth100ns=producer->birth100ns;
            proof=sharedProof(0,saving==true?&runtime:nullptr,nullptr,&cutoff);
        }
    }catch(const Error&){}
    const bool attemptedSavingReadback=saving.has_value();
    if(!proof&&cutoff.rejectedMap&&attemptedSavingReadback){
        saving.reset();
        health="unconfirmed-sensor-producer-publication";
    }
    if(saving)if(const auto failure=sensorSavingRuntimeFailure(*saving,runtime.result,intervals.global,
        proof?static_cast<unsigned>(proof->layout.back()):0)){
        saving.reset();
        health=failure;
    }
    // Both status and an explicit probe must still agree with the managed
    // preferences after reading the live producer.
    if(saving.has_value()){
        try{
            if(!sensorSavingPreferencesMatch(sensor,b850m,*saving,retainB850mFallbacks,[]{return policyB850m();})){
                saving.reset();
                health="unconfirmed-sensor-preference-drift";
            }
        }catch(...){saving.reset();health="unconfirmed-sensor-preferences";}
    }
    bool sameSavingConfig=false, monitorInputsConfirmed=false;
    try{
        if(proof&&initial){
            const bool inputsInitiallyMatch=monitorInputSettingsMatch(*initial);
            if(inputsInitiallyMatch||saving.has_value()){
                const auto fresh=readBytes(destination,262144,true);
                if(fresh==bytes){
                    sameSavingConfig=true;
                    monitorInputsConfirmed=inputsInitiallyMatch;
                }else if(fresh){
                    const auto current=entries(decodeIni(*fresh));
                    sameSavingConfig=readPollIntervals(current)==intervals&&
                        SensorJournalOperations::preferencesEnabled(current)==SensorJournalOperations::preferencesEnabled(*initial);
                    monitorInputsConfirmed=inputsInitiallyMatch&&sameSavingConfig&&monitorInputSettingsMatch(current);
                }
            }
        }
    }catch(const Error&){}
    if(saving.has_value()&&!sameSavingConfig){
        saving.reset();
        health="unconfirmed-sensor-config-drift";
    }
    if (saving.has_value()) {
        // The INI re-read can outlast the receipt that authorized the preference check.
        // A probe's initially absent receipt also has to remain absent.
        try {
            if (sensor.read(sensorPolicyKey) != observedReceipt) {
                saving.reset();
                health = "unconfirmed-sensor-preference-drift";
            }
        } catch (...) {
            saving.reset();
            health = "unconfirmed-sensor-preferences";
        }
    }
    bool producerCurrent=false;
    // The final owner check can only change a publication or an attempted saving readback.
    try{producerCurrent=(proof||attemptedSavingReadback)&&producer&&producer->current();}catch(const Error&){}
    if(!producerCurrent){
        proof.reset();
        if(attemptedSavingReadback){saving.reset();health="unconfirmed-sensor-producer";}
    }else if(proof&&!settingsPublicationFresh(proof->poll,static_cast<unsigned>(proof->layout.back()),clockMs())){
        // Registry, INI and process checks can outlast the observed publication.
        proof.reset();
        if(saving.has_value()){saving.reset();health="unconfirmed-sensor-runtime";}
    }
    return {{"preset",preset?pollPresetName(*preset):"custom"},{"sensorSaving",saving?Json(*saving):Json(nullptr)},
        {"cStateRows",proof&&health=="unconfirmed-sensor-publishing"?runtime.cStateRows:0u},
        {"sensorSavingAvailable",supported},{"sensorPolicy",health},{"sensorCheckNeeded",!saving.has_value()},
        {"runtimePeriodMs",proof?proof->layout.back():0},{"monitorInputsConfirmed",monitorInputsConfirmed&&proof.has_value()},
        {"globalMs",intervals.global},{"smartCycles",intervals.smart},{"ecCycles",intervals.ec}};
}
inline Json monitorSettingsStatus(const std::wstring& explicitPath={},bool probe=false){
    // Keep the ordered path search for probes. Both read-only UI modes can
    // use fresh name-only censuses for the independent ownership checks.
    const auto exe=probe?resolve(explicitPath):explicitPath.empty()?settingsPath():explicitPath;
    return monitorSettingsStatusReadback(exe,probe,nullptr,explicitPath.empty());
}

struct Operations {
    Handle mutex,producer,sensorImagePin;bool owned=false,noMappings=false,retiredMappingsOnly=false;
    std::uint64_t launchedBirth100ns=0;
    std::optional<SavingStopScope> savingStop;
    std::optional<SettingsProducer> reusedProducer;
    std::optional<std::string> stoppedProducerIni;
    std::wstring savingExecutable;
    std::wstring powerControl,destination,settingsExecutable;
    bool automaticRecovery=false, sensorImageSupportsFallbacks=false;
    std::function<bool()> cancelled;
    explicit Operations(std::wstring directory,std::function<bool()> cancel={}):powerControl(std::move(directory)),cancelled(std::move(cancel)){}
    ~Operations(){release();}
    bool acquire(DWORD ms){mutex=Handle(CreateMutexW(nullptr,FALSE,L"Global\\YeManCC_HWiNFO_Recovery"));if(!mutex)winFail(1,"HWiNFO recovery mutex unavailable");const auto rc=WaitForSingleObject(mutex.h,ms);owned=rc==WAIT_OBJECT_0||rc==WAIT_ABANDONED;if(rc==WAIT_FAILED)winFail(1,"HWiNFO recovery mutex wait failed");return owned;}
    void release(){if(owned&&mutex){ReleaseMutex(mutex.h);owned=false;}mutex.reset();}
    bool interrupted(){return cancelled&&cancelled();}
    Result confirmSettings(const Request& request,Result result);
    bool healthy(const Request& request){
        if(!anyProcesses())return false;
        const auto path=request.executable.empty()?settingsPath():request.executable;
        std::optional<SettingsProducer> candidate;
        if(!path.empty())candidate.emplace(path);
        const bool held=candidate&&candidate->live();
        ProducerPublicationCutoff cutoff{held?candidate->birth100ns:0};
        const auto observed=sharedProof(0,nullptr,nullptr,held?&cutoff:nullptr);
        // Unattributed readable data still defers an automatic restart.
        if(observed&&held){
            settingsExecutable=path;
            reusedProducer.emplace(std::move(*candidate));
        }
        return observed.has_value()||cutoff.rejectedMap;
    }
    std::string healthySensorPolicy(const Request&request){try{
        const auto exe=request.executable.empty()?settingsPath():request.executable;
        if(exe.empty())return "unconfirmed-installation";
        const auto path=(fs::path(exe).parent_path()/L"HWiNFO64.INI").wstring();
        validateIniBackups(path);SensorJournalOperations ops(path);bool b850m=false, retainFallbacks=false;
        const auto policy=cachedSensorPolicy(ops,&b850m,&retainFallbacks);
        if(retainFallbacks){
            ops.executable=exe;
            if(!ops.verified()||ops.verifiedLegacy)return "unconfirmed-sensor-image";
        }
        if(policy=="budget-unconfigured")return legacyPolicyHealth(sensorJournalHealth(ops));
        return confirmCommittedSensorPolicy(ops,b850m,policy,[]{return policyB850m();},retainFallbacks);
    }catch(...){return "unconfirmed-journal";}}
    void applyAffinity(){
        if(!reusedProducer||!reusedProducer->live())return;
        Handle process(OpenProcess(PROCESS_SET_INFORMATION,FALSE,reusedProducer->pid));
        if(process&&reusedProducer->live()){
            requireMutationPower(cancelled);
            SetProcessAffinityMask(process.h,0xA0);
        }
    }
    std::wstring resolve(const std::wstring& explicitPath){return hwinfo::resolve(explicitPath);}
    std::string planned(const Request&request,const std::optional<std::string>&existing){return mergeIni(managedIni(acquisition(powerControl)),existing?std::optional<Ini>{decodeIni(*existing)}:std::optional<Ini>{},request.period,request.preset);}
    std::string planned(const Request&request){return planned(request,readBytes(destination,262144,true));}
    void prepare(const std::wstring&path,const Request&request){
        settingsExecutable=path;
        automaticRecovery=request.recoverOnly;
        if(request.sensorSaving.has_value()){
            savingExecutable=path;
            savingStop.emplace(path);
        }
        destination=(fs::path(path).parent_path()/L"HWiNFO64.INI").wstring();validateIniBackups(destination);(void)planned(request);
        settingsPath(path);
        if(request.sensorSaving.has_value()){
            SensorJournalOperations sensor(destination);sensor.executable=path;
            // Validate the sensor preferences and journal before stopping.
            if(exists(destination)&&!sensor.enabled())throw Error(16,"HWiNFO does not remember sensor preferences");
            (void)sensor.read(sensorPolicyKey); // Missing is valid; an unreadable journal is not.
            if(!sensor.verified())throw Error(16,"HWiNFO image is not qualified for sensor saving");
            sensorImageSupportsFallbacks=!sensor.verifiedLegacy;
            sensorImagePin=std::move(sensor.verifiedImage);
        }
    }
    static void verifyConfigReplacement(const std::wstring& path){
        const auto attributes=GetFileAttributesW(path.c_str());
        if(attributes==INVALID_FILE_ATTRIBUTES){
            const auto error=GetLastError();
            if(error==ERROR_FILE_NOT_FOUND)return;
            winFail(5,"HWiNFO configuration file attributes are unavailable",error);
        }
        // ReplaceFile can reject a read-only target even when the access probe succeeds.
        if(attributes&FILE_ATTRIBUTE_READONLY)
            throw Error(5,"HWiNFO configuration or backup is read-only",false,ERROR_ACCESS_DENIED);
        Handle target(CreateFileW(path.c_str(),GENERIC_READ|DELETE|SYNCHRONIZE,
            FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
        if(target)return;
        const auto error=GetLastError();
        // A sharing lock can belong to the current producer. The actual commit
        // rechecks the file after stop and retains its bounded sharing retries.
        if(error==ERROR_FILE_NOT_FOUND||error==ERROR_SHARING_VIOLATION||error==ERROR_LOCK_VIOLATION)return;
        winFail(5,"HWiNFO configuration file cannot be replaced",error);
    }
    void verifyConfigWriteAccess(){
        // The restart stages an INI file even when the final bytes are unchanged.
        const auto directory=fs::path(destination).parent_path();
        Handle writable(CreateFileW(directory.c_str(),FILE_ADD_FILE,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
            nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS,nullptr));
        if(!writable)winFail(5,"HWiNFO configuration directory is not writable");
        verifyConfigReplacement(destination);
        const auto lastPath=destination+L".ymcc-last.bak";
        if(const auto lastBackup=readBytes(lastPath,262144,true)){
            if(const auto current=readBytes(destination,262144,true);current&&*current!=*lastBackup)
                verifyConfigReplacement(lastPath);
        }
    }
    void assertStopped(){if(anyProcesses())throw Error(4,"HWiNFO64.exe is running; configuration/launch refused");}
    template<class Confirm> bool reuseMatchingConfiguration(const std::wstring& path,const Request& request,
        const std::wstring& configPath,Confirm confirm){
        const auto existing=readBytes(configPath,262144,true);
        if(!existing||planned(request,existing)!=*existing)return false;
        const auto configuredGlobal=readPollIntervals(decodeIni(*existing)).global;
        SettingsProducer current(path);
        if(!current.live())return false;
        const bool continued=matchingConfiguredPeriodContinues(request.period,configuredGlobal,
            [&](unsigned period)->std::optional<Proof>{
                const auto observed=proof(period,current);
                if(!observed||!current.live())return {};
                return observed;
            },[&]{return current.live();},[this](unsigned ms){return wait(ms);},[&]{
                return confirm(current)&&readBytes(configPath,262144,true)==existing&&planned(request,existing)==*existing&&current.current();
            });
        if(continued)reusedProducer.emplace(std::move(current));
        return continued;
    }
    bool reuseMatchingPreset(const std::wstring& path,const Request& request){
        return reuseMatchingConfiguration(path,request,destination,[](const SettingsProducer&){return true;});
    }
    bool reuseMatchingSensorSaving(const std::wstring& path,const Request& request){
        // Live suppression can prove ON. Absent readings cannot prove OFF.
        if(request.sensorSaving!=true)return false;
        settingsExecutable=path;
        const auto config=(fs::path(path).parent_path()/L"HWiNFO64.INI").wstring();
        SensorJournalOperations sensor(config);sensor.executable=path;
        const auto confirm=[&](const SettingsProducer* held=nullptr){
            const auto state=monitorSettingsStatusReadback(path,false,held);
            return state["sensorSaving"]==true&&state["sensorPolicy"]=="budget-on"&&
                matchingManagedGlobalPeriod(state);
        };
        try{
            // Missing commitments, drift, and mixed preferences still require an explicit apply.
            if(!confirm()||!sensor.verified())return false;
            validateIniBackups(config);
            if(!reuseMatchingConfiguration(path,request,config,[&](const SettingsProducer& held){return confirm(&held);}))return false;
            settingsPath(path);
            return true;
        }catch(const Error& e){if(e.code==15)throw;return false;}
    }
    void stop(){
        reusedProducer.reset();
        stoppedProducerIni.reset();
        std::vector<Handle> running;
        if(savingStop){
            // A setting belongs to one installation; never stop a second copy.
            if(auto target=savingStop->openForStop(savingExecutable))running.push_back(std::move(target));
        }else{
            const auto list=processes();running.reserve(list.size());
            for(auto pid:list){Handle p(OpenProcess(PROCESS_TERMINATE|SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid));if(!p){const auto e=GetLastError();if(e==ERROR_INVALID_PARAMETER)continue;winFail(4,"HWiNFO64.exe could not be opened for confirmed stop",e);}const auto path=imagePath(p.h);if(path.empty())winFail(4,"HWiNFO64.exe process identity unavailable");if(lower(fs::path(path).filename().wstring())!=L"hwinfo64.exe")continue;running.push_back(std::move(p));}
        }
        const auto started=GetTickCount64();for(auto&p:running){
            if(interrupted())throw Error(15,"Recovery invalidated before producer stop");
            if(WaitForSingleObject(p.h,0)==WAIT_OBJECT_0)continue;
            DWORD code=STILL_ACTIVE;if(!GetExitCodeProcess(p.h,&code))winFail(4,"HWiNFO64.exe termination state unavailable");
            // A prior stop can leave kernel I/O completing with a non-active
            // exit code. Wait for its exact handle; never kill it repeatedly.
            if(code==STILL_ACTIVE){
                std::optional<std::string> previousIni;
                if(running.size()==1&&matchesSettingsProducer(p.h,GetProcessId(p.h),settingsExecutable))
                    previousIni=readBytes(destination,262144,true);
                if(savingStop)savingStop->check();
                requireMutationPower(cancelled);
                if(TerminateProcess(p.h,0))stoppedProducerIni=std::move(previousIni);
                else if(WaitForSingleObject(p.h,0)!=WAIT_OBJECT_0)winFail(4,"HWiNFO64.exe could not be stopped");
            }
        }
        const bool allowPendingWait=automaticRecovery&&running.size()==1;
        for(auto& process:running){
            const auto stopped=waitForProducerStop(started,allowPendingWait,[]{return GetTickCount64();},
                [&](DWORD ms){return WaitForSingleObject(process.h,ms);},[&]{
                    DWORD code=STILL_ACTIVE;
                    return GetExitCodeProcess(process.h,&code)&&code!=STILL_ACTIVE;
                },[this]{return interrupted();});
            if(stopped==ProducerStopResult::Cancelled)
                throw Error(15,"Recovery invalidated while waiting for producer exit",false,ERROR_CANCELLED);
            if(stopped==ProducerStopResult::Pending)
                throw Error(4,"HWiNFO64.exe termination is pending; no configuration or duplicate launch was attempted");
            if(stopped!=ProducerStopResult::Exited)
                throw Error(4,"HWiNFO64.exe exit was not confirmed");
        }
        assertStopped();
    }
    void configure(const std::wstring&,const Request&request){
        assertStopped();
        const auto lastBackup=validateIniBackups(destination);
        const auto previous=readBytes(destination,262144,true);
        const auto plan=planned(request,previous);
        const auto checkPower=[this]{requireMutationPower(cancelled);};
        checkPower();
        if(previous){
            writeAtomic(destination+L".ymcc-original.bak",*previous,true,checkPower);
            const auto lastPath=destination+L".ymcc-last.bak";
            // Planning can outlive the validated backup snapshot. Check the live file before skipping the write.
            if(lastBackup!=previous||readBytes(lastPath,262144,true)!=previous)writeAtomic(lastPath,*previous,false,checkPower);
        }
        assertStopped();
        // A successful replace is a commit, even if its verify read is locked
        // or the caller retires while waiting. Never write back on that path.
        commitConfiguration(previous,plan,[this]{assertStopped();},
            [this]{return readBytes(destination,262144,true);},
            [this,&previous,&checkPower](const std::string&bytes){
                writeAtomic(destination,bytes,false,checkPower,[this,&previous]{
                    // Flush can outlive the initial stop and preimage checks.
                    assertStopped();
                    if(readBytes(destination,262144,true)!=previous)throw ConfigConflict();
                });
            },
            [this](unsigned delay){return wait(delay);});
    }
    std::string sensorBudget(const std::wstring&exe,std::optional<bool> saving={}){
        SensorJournalOperations sensor(destination,cancelled);sensor.executable=exe;
        const auto status=cachedSensorPolicy(sensor);
        const auto failure=status==sensorRollbackPending?sensorRollbackPending:"unconfirmed-sensor-policy";
        try{
            if(saving.has_value()){
                if(!sensorImagePin||!sensor.enabled())return failure;
                return commitSensorPolicy(sensor,policyB850m(),saving,sensorImageSupportsFallbacks);
            }
            if(status=="unconfirmed-prior-debt"||status==sensorRollbackPending){
                if(!sensor.verified()||!sensor.enabled())return failure;
                return commitSensorPolicy(sensor,policyB850m(),{},!sensor.verifiedLegacy);
            }
            if(status!="budget-unconfigured")return status;
            // Do not rediscover or reapply legacy savings on ordinary HWiNFO
            // starts. A previously interrupted legacy write still owns its debt.
            const auto legacy=sensorJournalHealth(sensor);
            return legacyPolicyHealth(legacy=="unconfirmed-prior-debt"?sensorJournalBudget(sensor):legacy);
        }catch(...){return failure;}
    }
    bool resumeAfterConfigFailure(const std::wstring& path,const Error& failure){
        const bool replacementDenied=dynamic_cast<const ConfigReplacementDenied*>(&failure)!=nullptr;
        if(!stoppedProducerIni||(!replacementDenied&&!temporaryConfigLock(failure))||interrupted())return false;
        if(dynamic_cast<const ConfigVerificationLocked*>(&failure))return false;
        if(!monitorInputSettingsMatch(decodeIni(*stoppedProducerIni)))return false;
        SensorJournalOperations sensor(destination);
        const auto policy=cachedSensorPolicy(sensor);
        if(policy=="budget-unconfigured"){
            const auto legacy=sensorJournalHealth(sensor);
            if(legacy!="confirmed"&&legacy!="budget-off")return false;
        }else if(policy!="budget-on"&&policy!="budget-off")return false;
        // The process stopped in this transaction. Only relaunch if its INI
        // still matches the preimage, without applying any sensor settings.
        launch(path,&*stoppedProducerIni);
        return true;
    }
    void recordLaunchedProducer(Handle process){
        if(!process)throw Error(6,"Started HWiNFO64.exe process handle was not returned");
        launchedBirth100ns=heldProcessBirth100ns(process.h);
        producer=std::move(process);
    }
    void launch(const std::wstring&exe,const std::string* expectedIni=nullptr){
        assertStopped();const auto directory=fs::path(exe).parent_path().wstring();
        sensorImagePin.reset();
        // Preserve the old Start-Process shell launch semantics. Some HWiNFO
        // builds require AppInfo/UIAccess handling even from an elevated caller.
        SHELLEXECUTEINFOW info{sizeof(info)};info.fMask=SEE_MASK_NOCLOSEPROCESS|SEE_MASK_NOASYNC|SEE_MASK_FLAG_NO_UI;
        info.lpVerb=L"open";info.lpFile=exe.c_str();info.lpDirectory=directory.c_str();info.nShow=SW_HIDE;
        if(expectedIni){
            const auto current=readBytes(destination,262144,true);
            if(!current||*current!=*expectedIni)throw ConfigConflict();
        }
        requireMutationPower(cancelled);
        if(!ShellExecuteExW(&info))winFail(6,"HWiNFO64.exe shell launch failed");
        recordLaunchedProducer(Handle(info.hProcess));
        // Launch already committed; do not terminate the producer on revoke.
        if(!interrupted())SetProcessAffinityMask(producer.h,0xA0);
    }

    bool exited(){if(!producer)throw Error(6,"Started HWiNFO process handle unavailable");const auto rc=WaitForSingleObject(producer.h,0);if(rc==WAIT_FAILED)winFail(6,"Started HWiNFO process lifetime unavailable");return rc==WAIT_OBJECT_0;}
    std::optional<Proof> bindLaunchedPublication(std::optional<Proof> observed)const{
        // A retained mapping can outlive the process that published it. The
        // same held handle used for exit checks sets the startup time floor.
        if(producer&&observed&&!settingsPublicationAfterBirth(observed->poll,launchedBirth100ns))return {};
        return observed;
    }
    std::optional<Proof> proof(unsigned expected){
        ProducerPublicationCutoff cutoff{launchedBirth100ns};
        return bindLaunchedPublication(sharedProof(expected,nullptr,&noMappings,producer?&cutoff:nullptr,&retiredMappingsOnly));
    }
    std::optional<Proof> proof(unsigned expected,const SettingsProducer& owner){
        ProducerPublicationCutoff cutoff{owner.birth100ns};
        retiredMappingsOnly=false;
        return sharedProof(expected,nullptr,&noMappings,&cutoff);
    }
    bool lastProbeHadNoMappings()const{return noMappings;}
    bool lastProbeHadOnlyRetiredMappings()const{return retiredMappingsOnly;}
    bool wait(unsigned ms){const auto until=GetTickCount64()+ms;while(GetTickCount64()<until){if(cancelled&&cancelled())return false;const auto left=until-GetTickCount64();if(left>ms)break;Sleep(static_cast<DWORD>((std::min)(left,100ULL)));}return !(cancelled&&cancelled());}
};
inline std::wstring quoteArgument(const std::wstring&arg){std::wstring out=L"\"";unsigned slashes=0;for(auto c:arg){if(c==L'\\'){++slashes;continue;}if(c==L'"'){out.append(slashes*2+1,L'\\');out+=c;}else{out.append(slashes,L'\\');out+=c;}slashes=0;}out.append(slashes*2,L'\\');return out+L'"';}
inline std::wstring arguments(const Request&request){std::wstring args=L"--hwinfo-manage "+std::wstring(request.restart?L"restart":L"start")+L" --period "+std::to_wstring(request.period)+L" --power-control "+quoteArgument(request.powerControl);if(request.elevated)args+=L" --elevated";if(request.recoverOnly)args+=L" --recover-only";if(!request.executable.empty())args+=L" --executable "+quoteArgument(request.executable);
    if(request.preset)args+=L" --poll-preset "+sensorWide(pollPresetName(*request.preset));
    if(request.sensorSaving)args+=*request.sensorSaving?L" --sensor-saving on":L" --sensor-saving off";
    return args;
}
inline void normalizeSettingsRequest(Request& request){
    if(request.preset||request.sensorSaving)require(request.restart&&!request.recoverOnly,"HWiNFO settings require an explicit restart");
    if(request.reconcilePreset)require(request.preset.has_value()&&!request.sensorSaving&&!request.elevated&&request.executable.empty(),"Invalid HWiNFO preset reconciliation request");
    if(request.reconcileSensorSaving)require(request.sensorSaving.has_value()&&!request.preset&&!request.period&&
        !request.elevated&&request.executable.empty(),"Invalid HWiNFO sensor saving reconciliation request");
    if(request.preset){const auto period=pollIntervals(*request.preset).global;require(!request.period||request.period==period,"HWiNFO preset and period disagree");request.period=period;}
}
template<class ReadStatus> Result confirmSettingsReadback(const Request& request,Result result,ReadStatus readStatus,
    const std::function<bool()>& cancelled={}){
    result.confirmedSensorSaving.reset();
    if(result.code)return result;
    auto saving=request.sensorSaving;
    if(!saving.has_value()){
        if(result.sensorPolicy=="budget-on")saving=true;
        if(result.sensorPolicy=="budget-off")saving=false;
    }
    if(!request.preset&&!saving.has_value()&&!result.dataReady)return result;
    const auto retired=[&]{
        if(!cancelled||!cancelled())return false;
        result.code=15;result.win32=ERROR_CANCELLED;result.dataReady=false;
        result.detail="HWiNFO settings readback authorization retired";
        result.interruptedAt="settings-readback";
        if(saving.has_value())result.sensorPolicy="unconfirmed-sensor-readback";
        return true;
    };
    if(retired())return result;
    // A committed receipt is not live evidence. This also applies to an
    // automatic restart and an unchanged preset that reused the producer.
    if(saving.has_value())result.sensorPolicy="unconfirmed-sensor-readback";
    try{
        const Json status=readStatus(request.executable);
        if(retired())return result;
        const auto policy=saving.has_value()?status.value("sensorPolicy",std::string{}):std::string{};
        const auto runtimePeriod=status.at("runtimePeriodMs").get<unsigned>();
        if(saving.has_value()&&policy.starts_with("unconfirmed-"))result.sensorPolicy=policy;
        if(!runtimePeriod){
            result.dataReady=false;
            throw Error(16,"HWiNFO runtime polling period could not be confirmed");
        }
        if(saving.has_value()){
            if(!matchingManagedGlobalPeriod(status)){
                if(!policy.starts_with("unconfirmed-"))result.sensorPolicy="unconfirmed-sensor-period";
                throw Error(16,"HWiNFO runtime polling period differs from the saved interval");
            }
            require(policy!="unconfirmed-sensor-publishing","HWiNFO is still publishing managed sensor readings");
            require(policy!="unconfirmed-sensor-runtime","HWiNFO managed sensor readings could not be verified");
            require(policy!="unconfirmed-sensor-preference-drift","HWiNFO managed sensor preferences differ from the saved setting");
            require(policy!="unconfirmed-sensor-preferences","HWiNFO managed sensor preferences could not be read");
            const auto* committed=*saving?"budget-on":"budget-off";
            require(policy==committed&&status["sensorSavingAvailable"]==true&&status["sensorCheckNeeded"]==false&&
                status["sensorSaving"]==*saving,"HWiNFO sensor saving state was not read back");
        }
        if(request.preset){
            const auto configuredPeriod=pollIntervals(*request.preset).global;
            require(status["preset"]==pollPresetName(*request.preset)&&status["globalMs"]==configuredPeriod,
                "HWiNFO polling preset was not read back");
            // A successful transaction proves the earlier samples, not this final read.
            require(runtimePeriod==configuredPeriod,"HWiNFO active polling period differs from the requested preset");
        }
        if(!status.contains("monitorInputsConfirmed")||status["monitorInputsConfirmed"]!=true){
            if(saving.has_value())result.sensorPolicy="unconfirmed-monitor-inputs";
            throw Error(16,"HWiNFO shared memory, disabled internal PresentMon or averaging configuration could not be confirmed");
        }
        if(saving.has_value()){
            result.sensorPolicy=*saving?"budget-on":"budget-off";
            if(result.dataReady)result.confirmedSensorSaving=saving;
        }
    }catch(const std::exception& e){if(!retired()){result.code=16;result.detail=e.what();}}
    return result;
}
inline Result confirmSettingsReadback(const Request& request,Result result){
    return confirmSettingsReadback(request,std::move(result),[](const auto& path){return monitorSettingsStatus(path);});
}
template<class Live,class Finish>
Result confirmHeldProducerReadback(Result result,Live live,Finish finish){
    const bool hadPublicationProof=result.dataReady;
    const bool managed=result.sensorPolicy=="budget-on"||result.sensorPolicy=="budget-off";
    // Keep the original instance alive across the status read, which also
    // checks uniqueness. A successor cannot finish its predecessor's proof.
    const auto lost=[&]{
        result.code=6;
        result.dataReady=false;
        result.detail="HWiNFO producer retired during final readback";
        if(managed)result.sensorPolicy="unconfirmed-sensor-producer";
        return std::move(result);
    };
    if(hadPublicationProof&&!live())return lost();
    result=finish(std::move(result));
    // Readback can clear dataReady when the publication disappears. The held
    // process still distinguishes a producer exit from a configuration error.
    if(hadPublicationProof&&result.code!=15&&!live())return lost();
    return result;
}
inline Result Operations::confirmSettings(const Request& request,Result result){
    if(result.dataReady&&interrupted()){
        Result retired{15,false,ERROR_CANCELLED,"HWiNFO settings readback authorization retired",{}};
        retired.interruptedAt="settings-readback";
        return retired;
    }
    if(result.dataReady&&!producer&&!reusedProducer){
        result.dataReady=false;
        if(result.code==0||result.code==16){
            result.code=16;
            result.detail="Readable HWiNFO publication could not be attributed to the managed producer";
            result.sensorPolicy="unconfirmed-sensor-producer";
        }
        return result;
    }
    const auto live=[this]{
        if(producer)return WaitForSingleObject(producer.h,0)==WAIT_TIMEOUT;
        return reusedProducer&&reusedProducer->live();
    };
    return confirmHeldProducerReadback(std::move(result),live,[&](Result value){
        return confirmSettingsReadback(request,std::move(value),[this](const auto& path){
            if(!settingsExecutable.empty()&&reusedProducer)
                return monitorSettingsStatusReadback(settingsExecutable,false,&*reusedProducer);
            return monitorSettingsStatus(settingsExecutable.empty()?path:settingsExecutable);
        },cancelled);
    });
}
template<class ParentOps> struct ParentPublicationReader {
    ParentOps& ops;
    std::wstring path;
    std::optional<SettingsProducer> owner;
    bool beginParentProof(){
        if(path.empty())return false;
        try{
            owner.emplace(path);
            return owner->live()&&owner->birth100ns!=0;
        }catch(const Error&){return false;}
    }
    bool interrupted(){return ops.interrupted();}
    bool stillLive()const{return owner&&owner->live();}
    bool current()const{try{return owner&&owner->current();}catch(const Error&){return false;}}
    std::optional<Proof> proof(unsigned expected){
        if(!stillLive())return {};
        const auto observed=ops.proof(expected,*owner);
        return stillLive()?observed:std::nullopt;
    }
    bool wait(unsigned ms){return ops.wait(ms);}
};
// The elevated child's namespace/access may differ from its parent. Its
// successful exit is not proof that this YMCC process can consume the data.
template<class Ops> Result confirmParentProducer(Ops& ops,unsigned period){
    std::optional<Proof> previous;bool sawProof=false;
    const auto cancelled=[] {return Result{15,false,ERROR_CANCELLED,"Parent producer confirmation cancelled",{}};};
    const auto lost=[] {return Result{6,false,0,"Elevated parent producer identity could not be confirmed",{}};};
    if constexpr(requires{ops.beginParentProof();}){
        if(ops.interrupted())return cancelled();
        if(!ops.beginParentProof())return ops.interrupted()?cancelled():lost();
    }
    for(unsigned i=0;i<=producerStartupWaits;++i){
        if(ops.interrupted())return cancelled();
        if constexpr(requires{ops.stillLive();})if(!ops.stillLive())return lost();
        const auto proof=ops.proof(period);
        if(ops.interrupted())return cancelled();
        if constexpr(requires{ops.stillLive();})if(!ops.stillLive())return lost();
        if(proof){
            sawProof=true;
            if(previous&&proof->continues(*previous)){
                if constexpr(requires{ops.current();})if(!ops.current())return ops.interrupted()?cancelled():lost();
                if(ops.interrupted())return cancelled();
                Result ready{0,false,0,"elevated-parent-producer-confirmed",{}};ready.dataReady=true;return ready;
            }
            previous=proof;
        }
        else previous.reset();
        if(i==producerStartupWaits)break;
        if(!ops.wait(producerProofIntervalMs))return {15,false,ERROR_CANCELLED,"Parent producer confirmation interrupted",{}};
    }
    return {sawProof?14:period?13:7,false,0,"Elevated producer was not confirmed readable and advancing from YMCC",{}};
}
// Private exit codes for an opted-in parent holding the exact child handle.
// A managed policy is necessary to check the same ON/OFF contract in the parent.
inline constexpr int elevatedBudgetOnCode=18;
inline constexpr int elevatedBudgetOffCode=19;
inline int elevatedExitCode(const Result& result,bool reportPolicy){
    if(!reportPolicy||result.code!=0)return result.code;
    if(result.sensorPolicy=="budget-on")return elevatedBudgetOnCode;
    if(result.sensorPolicy=="budget-off")return elevatedBudgetOffCode;
    return 0;
}
template<class Ops> Result confirmElevatedProducer(Ops& ops,unsigned period,DWORD childCode){
    if(childCode==sensorRollbackPendingCode)return {sensorRollbackPendingCode,false,0,sensorRollbackPendingDetail,sensorRollbackPending};
    const bool budgetOn=childCode==elevatedBudgetOnCode;
    const bool budgetOff=childCode==elevatedBudgetOffCode;
    if(childCode!=0&&childCode!=16&&!budgetOn&&!budgetOff)
        return {static_cast<int>(childCode),false,0,"elevated-recovery-failed",{}};
    auto parent=confirmParentProducer(ops,period);
    if(parent.code!=0)return parent;
    if(childCode==16){
        parent.code=16;
        parent.sensorPolicy="unconfirmed-elevated-journal";
        parent.detail="producer-ready-configuration-unconfirmed";
    }else if(budgetOn||budgetOff){
        parent.sensorPolicy=budgetOn?"budget-on":"budget-off";
    }
    return parent;
}
template<class Ops,class ReadStatus>
Result confirmElevatedSettings(Ops& ops,const Request& request,Result result,ReadStatus readStatus,
    const std::function<bool()>& cancelled){
    if(result.code!=0)return result;
    const bool managed=result.sensorPolicy=="budget-on"||result.sensorPolicy=="budget-off";
    const auto unconfirmed=[&](const char* detail){
        result.code=16;
        result.detail=detail;
        if(managed||request.sensorSaving.has_value())result.sensorPolicy="unconfirmed-elevated-settings";
        return std::move(result);
    };
    if(!managed&&!request.sensorSaving.has_value()&&!request.preset&&!result.dataReady)return result;
    const auto retired=[&]{return cancelled&&cancelled();};
    const auto cancelledResult=[] {
        Result value{15,false,ERROR_CANCELLED,"HWiNFO settings readback authorization retired",{}};
        value.interruptedAt="settings-readback";
        return value;
    };
    if(retired())return cancelledResult();
    if(managed&&request.sensorSaving.has_value()&&*request.sensorSaving!=(result.sensorPolicy=="budget-on"))
        return unconfirmed("Elevated child confirmed a different sensor saving state");
    // The child has released the writer mutex. Reacquire it only around the
    // final settings read, after the independent parent publication proof.
    try{
        if(!ops.acquire(0))return retired()?cancelledResult():unconfirmed("HWiNFO settings verification is busy");
    }catch(const Error& e){
        if(retired())return cancelledResult();
        result.win32=e.win32;
        return unconfirmed("HWiNFO settings verification could not acquire the mutex");
    }
    struct Release{Ops& ops;~Release(){ops.release();}} release{ops};
    return confirmSettingsReadback(request,std::move(result),readStatus,cancelled);
}
// Pool threads and the private elevated command may start without a COM
// apartment. Scope it to this transaction; preserve a pre-existing apartment.
struct ShellApartment {
    HRESULT status=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED|COINIT_DISABLE_OLE1DDE);
    ~ShellApartment(){if(SUCCEEDED(status))CoUninitialize();}
};
inline Result run(Request request,std::function<bool()> cancelled={},bool allowElevation=true,
    const sleeppower::RevocationMirrors::Registration* originalPower=nullptr){
    try{normalizeSettingsRequest(request);}catch(const Error& e){return {e.code,false,e.win32,e.what(),{}};}
    ShellApartment apartment;
    if(FAILED(apartment.status)&&apartment.status!=RPC_E_CHANGED_MODE)return {6,false,static_cast<DWORD>(apartment.status),"HWiNFO shell apartment unavailable",{}};
    Operations ops(request.powerControl,cancelled);auto result=transaction(ops,request);
    if(!result.needsElevation||request.elevated||!allowElevation)return result;
    if(cancelled&&cancelled())return {15,false,ERROR_CANCELLED,"Recovery invalidated before elevation",{}};
    const auto elevatedResult=[](Result value){value.elevationAttempted=true;return value;};
    // transaction has released the named mutex. Wait for the exact returned
    // YMCC child, never its deliberately long-lived HWiNFO descendant.
    request.elevated=true;request.restart=true;
    if(!ops.settingsExecutable.empty())request.executable=ops.settingsExecutable;
    const auto self=selfPath(),directory=fs::path(self).parent_path().wstring();
    auto args=arguments(request)+L" --report-sensor-policy";
    elevated::ParentGrant grant;
    if(originalPower){
        if(!grant.prepare(*originalPower)||(cancelled&&cancelled()))
            return {15,false,ERROR_CANCELLED,"Original HWiNFO power permit unavailable before elevation",{}};
        args+=L" --ymcc-power-handoff "+quoteArgument(grant.ticket());
    }
    SHELLEXECUTEINFOW info{sizeof(info)};info.fMask=SEE_MASK_NOCLOSEPROCESS|SEE_MASK_NOASYNC;info.lpVerb=L"runas";info.lpFile=self.c_str();info.lpParameters=args.c_str();info.lpDirectory=directory.c_str();info.nShow=SW_HIDE;
    if(originalPower&&(originalPower->cancelled()||(cancelled&&cancelled())))
        return {15,false,ERROR_CANCELLED,"Original HWiNFO power permit retired before elevation",{}};
    if(!ShellExecuteExW(&info)){result.detail="HWiNFO recovery administrator permission was not granted";result.win32=GetLastError();return elevatedResult(result);}Handle child(info.hProcess);if(!child)return elevatedResult({15,false,0,"Elevated YMCC process handle unavailable",{}});
    if(originalPower&&!grant.grant(child.h,cancelled))
        return elevatedResult({15,false,ERROR_CANCELLED,"Elevated HWiNFO did not obtain the original power permit",{}});
    const auto start=GetTickCount64();
    const auto budget=elevatedChildCompletionWaitMs(request);
    const auto cancelledWait=[&]{return elevatedResult({15,false,ERROR_CANCELLED,
        "Elevated YMCC wait authorization retired",{}});};
    for(;;){
        if(ops.interrupted())return cancelledWait();
        const auto elapsed=GetTickCount64()-start;
        const auto remaining=elapsed>=budget?0u:static_cast<DWORD>(budget-elapsed);
        const auto rc=WaitForSingleObject(child.h,(std::min)(remaining,DWORD{100}));
        if(ops.interrupted())return cancelledWait();
        if(rc==WAIT_OBJECT_0){
            DWORD code=0;
            if(!GetExitCodeProcess(child.h,&code)||code==STILL_ACTIVE)
                return elevatedResult({15,false,GetLastError(),"Elevated YMCC result unavailable",{}});
            ParentPublicationReader<Operations> reader{ops,request.executable};
            auto parent=confirmElevatedProducer(reader,request.period,code);
            const bool hadPublicationProof=parent.dataReady;
            auto result=confirmElevatedSettings(ops,request,std::move(parent),
                [](const auto& path){return monitorSettingsStatus(path);},cancelled);
            if(hadPublicationProof&&result.code!=15){
                const bool stillCurrent=reader.current();
                if(ops.interrupted())return cancelledWait();
                if(!stillCurrent)return elevatedResult({6,false,0,"Elevated parent producer retired during final readback",{}});
            }
            return elevatedResult(std::move(result));
        }
        if(rc==WAIT_FAILED)return elevatedResult({15,false,GetLastError(),"Elevated YMCC wait failed",{}});
        if(rc!=WAIT_TIMEOUT||GetTickCount64()-start>=budget)
            return elevatedResult({15,false,ERROR_TIMEOUT,"Elevated YMCC completion deadline expired",{}});
    }
}
inline Json asJson(const Result&r){
    Json receipt={{"ok",r.code==0},{"code",r.code},{"detail",r.detail},{"win32Error",r.win32},{"needsElevation",r.needsElevation},{"elevationAttempted",r.elevationAttempted},{"sensorPolicy",r.sensorPolicy},{"dataReady",r.dataReady},{"configurationConfirmed",r.code==0},{"owner","ymcc-native"}};
    // An interrupted recovery can still carry the policy selected before cancellation.
    receipt["confirmedSensorSaving"]=r.code==0&&r.dataReady&&r.confirmedSensorSaving.has_value()
        ?Json(*r.confirmedSensorSaving):Json(nullptr);
    if(r.interruptedAt)receipt["interruptedAt"]=r.interruptedAt;
    if(r.producerLateWaits)receipt["producerLateWaits"]=r.producerLateWaits;
    if(r.previousProducerRelaunched)receipt["previousProducerRelaunched"]=true;
    if(r.producerTimeout){
        const auto& seen=*r.producerTimeout;
        receipt["producerTimeout"]={{"attempts",seen.attempts},{"qualified",seen.qualified},
            {"readableAfterGap",seen.gaps},{"layoutChanges",seen.layoutChanges},
            {"pollAdvances",seen.advances},{"pollRegressions",seen.regressions},{"missingMappingAttempts",seen.missingMappings},
            {"retiredMappingAttempts",seen.retiredMappings}};
    }
    return receipt;
}
// Opt-in stdout receipt using the IPC result schema. The diagnostic stream
// has no effect on the exit status.
inline void writeCommandReceipt(const Result& result) noexcept{
    try{
        const auto output=GetStdHandle(STD_OUTPUT_HANDLE);
        if(!output||output==INVALID_HANDLE_VALUE)return;
        const auto text=asJson(result).dump(-1,' ',false,Json::error_handler_t::replace)+"\n";
        DWORD written=0;
        WriteFile(output,text.data(),static_cast<DWORD>(text.size()),&written,nullptr);
    }catch(...){}
}
// The exact private command is recognized before any UI/device/startup path.
// No implicit normal startup on malformed arguments or unsupported choices.
inline bool tryCommandLine(const wchar_t*commandLine,const std::wstring&defaultPowerControl,int&exitCode){
    int count=0;auto argv=CommandLineToArgvW(commandLine,&count);if(!argv)return false;struct Free{wchar_t**p;~Free(){LocalFree(p);}}free{argv};if(count<2||wcscmp(argv[1],L"--hwinfo-manage")!=0)return false;
    bool reportResult=false;
    try{Request request;std::wstring powerHandoff;bool reportPolicy=false;request.powerControl=defaultPowerControl;require(count>=3,"HWiNFO management mode missing");require(wcscmp(argv[2],L"start")==0||wcscmp(argv[2],L"restart")==0,"Invalid HWiNFO management mode");request.restart=wcscmp(argv[2],L"restart")==0;std::set<std::wstring> seen;
        for(int i=3;i<count;++i){const std::wstring flag=argv[i];require(seen.insert(flag).second,"Duplicate HWiNFO management argument");if(flag==L"--elevated"){request.elevated=true;continue;}if(flag==L"--report-sensor-policy"){reportPolicy=true;continue;}if(flag==L"--report-result"){reportResult=true;continue;}if(flag==L"--recover-only"){request.recoverOnly=true;continue;}require(i+1<count,"HWiNFO management argument value missing");const std::wstring value=argv[++i];if(flag==L"--period"){unsigned p=0;require(number(value,p)&&std::to_wstring(p)==value&&periodAllowed(p),"Invalid HWiNFO period argument");request.period=p;}else if(flag==L"--executable"){require(executablePathValid(value),"Invalid explicit HWiNFO image path");request.executable=value;}else if(flag==L"--power-control"){require(fs::path(value).is_absolute()&&value.find_first_of(std::wstring{L'\0',L'\r',L'\n',L'"'})==std::wstring::npos,"Invalid YMCC settings directory");request.powerControl=value;}else if(flag==L"--ymcc-power-handoff"){
            sleeppower::remote::ProcessIdentityV1 identity;
            require(elevated::parseTicket(value,identity),"Invalid HWiNFO power handoff");powerHandoff=value;
        }else if(flag==L"--poll-preset"){request.preset=parsePollPreset(sensorUtf8(value));require(request.preset.has_value(),"Invalid HWiNFO polling preset");}
        else if(flag==L"--sensor-saving"){require(value==L"on"||value==L"off","Invalid HWiNFO sensor saving argument");request.sensorSaving=value==L"on";}
        else throw Error(8,"Unknown HWiNFO management argument");}
        if(reportPolicy)require(request.elevated&&request.restart,"Sensor policy reporting requires an elevated restart");
        require(!reportResult||(!reportPolicy&&powerHandoff.empty()),"HWiNFO command receipt is unavailable for an elevation handoff");
        if(!powerHandoff.empty()){
            require(request.elevated&&request.restart,"Power handoff is only valid for an elevated restart");
            elevated::ChildGrant scope;
            if(!scope.import(powerHandoff)){exitCode=15;return true;}
            exitCode=elevatedExitCode(run(request,[&scope]{return !scope.current();},false),reportPolicy);
        }else{
            const auto result=run(request);
            exitCode=elevatedExitCode(result,reportPolicy);
            if(reportResult)writeCommandReceipt(result);
        }
    }catch(const Error& e){
        exitCode=e.code;
        if(reportResult)writeCommandReceipt({e.code,e.elevation,e.win32,e.what(),{}});
    }catch(...){
        exitCode=1;
        if(reportResult)writeCommandReceipt({1,false,0,"HWiNFO management command failed",{}});
    }
    return true;
}
}
