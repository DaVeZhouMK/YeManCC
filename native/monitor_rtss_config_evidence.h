#pragma once
#include <windows.h>
#include <json.hpp>
#include <algorithm>
#include <array>
#include <charconv>
#include <cstdint>
#include <filesystem>
#include <mutex>
#include <string>
#include <string_view>
#include <utility>

// Explicit log export only. No discovery, SDK call, writer, cache or timer.
// Binary configuration is evidence, never a JSON text or control input.
namespace ymcc::rtssconfigevidence {
using Json = nlohmann::json;
// Latest native replies per stage plus one frame-limit reply, kept in memory
// for manual export. These are not an atomic switch receipt.
enum class Stage : std::size_t { Prepare, Load, ProfileReload, OsdOn, OsdOff, Start, Exclusions, Count };
class ReplyEvidence {
    mutable std::mutex lock_;
    std::array<Json,static_cast<std::size_t>(Stage::Count)> latest_{};
    Json latestFrameLimit_;
public:
    void note(Stage stage,const Json& reply,std::uint64_t tick,std::string_view layout={},
              std::string_view profileReloadRequest={},const Json* requestedFps=nullptr) noexcept {
        try {
            const auto index=static_cast<std::size_t>(stage);
            if(index>=latest_.size()||!reply.is_object()||!reply.contains("ok")||!reply["ok"].is_boolean())return;
            static constexpr const char* names[]={"prepare","load","profile-reload","osd-on","osd-off","start","exclusions"};
            Json row={{"stage",names[index]},{"observedAtMonotonicMs",tick},{"ok",reply["ok"]}};
            if(stage==Stage::ProfileReload){
                if(profileReloadRequest=="profile-only"||profileReloadRequest=="frame-limit"||profileReloadRequest=="frame-limit-explicit")
                    row["profileReloadRequest"]=profileReloadRequest;
                // Request metadata only: neither a live cap readback nor measured FPS.
                if((profileReloadRequest=="frame-limit"||profileReloadRequest=="frame-limit-explicit")&&
                   requestedFps&&requestedFps->is_number_integer()&&
                   (requestedFps->is_number_unsigned()||requestedFps->get<std::int64_t>()>=0)&&
                   requestedFps->get<std::uint64_t>()<=2147483647)
                    row["requestedFrameLimitFps"]=*requestedFps;
                for(const auto* key:{"profileDispatchCompleted","frameLimitUiRefreshed","frameLimitUiNotificationCompleted"}){
                    const auto value=reply.find(key);if(value!=reply.end()&&value->is_boolean())row[key]=*value;
                }
            }
            if(stage==Stage::Load&&(layout=="YeManOBS-W-1.ovl"||layout=="YeManOBS-L-1.ovl"||layout=="YeManOBS-JJ-1.ovl"||layout=="Empty.ovl"))row["layout"]=layout;
            for(const auto* key:{"alreadyRunning","launchDispatched","startupCleanupPending","exclusionDirectoryCreated"}){
                const auto value=reply.find(key);if(value!=reply.end()&&value->is_boolean())row[key]=*value;
            }
            for(const auto* key:{"win32Error","bridgeCode","readinessWaitMs","exclusionCommittedMask","exclusionVerifiedMask"}){
                const auto value=reply.find(key);
                if(value!=reply.end()&&value->is_number_integer())row[key]=*value;
            }
            for(const auto* key:{"errorCode","bridgeState"}){
                const auto value=reply.find(key);
                if(value==reply.end()||!value->is_string())continue;
                const auto& text=value->get_ref<const std::string&>();
                if(!text.empty()&&text.size()<=64&&text.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")==text.npos)row[key]=text;
            }
            std::lock_guard<std::mutex> guard(lock_);
            if(stage==Stage::ProfileReload&&(profileReloadRequest=="frame-limit"||profileReloadRequest=="frame-limit-explicit")&&
               (latestFrameLimit_.is_null()||latestFrameLimit_.value("observedAtMonotonicMs",std::uint64_t(0))<=tick))
                latestFrameLimit_=row;
            auto& prior=latest_[index];
            if(prior.is_null()||prior.value("observedAtMonotonicMs",std::uint64_t(0))<=tick)prior=std::move(row);
        }catch(...){}
    }
    Json snapshot(Json* latestFrameLimit=nullptr) const {
        auto rows=Json::array();
        std::lock_guard<std::mutex> guard(lock_);
        for(const auto& row:latest_)if(!row.is_null())rows.push_back(row);
        if(latestFrameLimit)*latestFrameLimit=latestFrameLimit_;
        return rows;
    }
};
inline ReplyEvidence& replies(){static ReplyEvidence evidence;return evidence;}

inline constexpr std::uint64_t maxFileBytes = 1024ULL * 1024;
inline std::string base64(const std::string& bytes) {
    static constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out; out.reserve(((bytes.size() + 2) / 3) * 4);
    for (std::size_t i=0; i<bytes.size(); i+=3) {
        const auto a=static_cast<unsigned char>(bytes[i]);
        const bool second=i+1<bytes.size(), third=i+2<bytes.size();
        const auto b=second?static_cast<unsigned char>(bytes[i+1]):0;
        const auto c=third?static_cast<unsigned char>(bytes[i+2]):0;
        out.push_back(alphabet[a>>2]); out.push_back(alphabet[((a&3)<<4)|(b>>4)]);
        out.push_back(second?alphabet[((b&15)<<2)|(c>>6)]:'=');
        out.push_back(third?alphabet[c&63]:'=');
    }
    return out;
}
struct FileHandle {
    HANDLE value=INVALID_HANDLE_VALUE;
    ~FileHandle(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}
    FileHandle(const FileHandle&)=delete;
    FileHandle& operator=(const FileHandle&)=delete;
    explicit FileHandle(HANDLE handle):value(handle){}
};
inline std::uint64_t sizeOf(const BY_HANDLE_FILE_INFORMATION& info) {
    return (std::uint64_t(info.nFileSizeHigh)<<32)|info.nFileSizeLow;
}
inline Json captureFile(const std::filesystem::path& path,const char* entry,std::string* privateBytes=nullptr) {
    Json row={{"entry",entry},{"maxBytes",maxFileBytes},{"capturedBytes",0},
        {"captureComplete",false},{"metadataStable",false},{"encoding","base64-original-bytes"}};
    if(privateBytes)row["encoding"]="redacted-shared-visibility-only";
    FileHandle file(CreateFileW(path.c_str(),GENERIC_READ,
        FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,
        FILE_FLAG_SEQUENTIAL_SCAN|FILE_FLAG_BACKUP_SEMANTICS,nullptr));
    if(file.value==INVALID_HANDLE_VALUE){
        const DWORD error=GetLastError();
        row["status"]=error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND?"missing":"open-error";
        row["win32Error"]=error;return row;
    }
    BY_HANDLE_FILE_INFORMATION before{};
    if(GetFileType(file.value)!=FILE_TYPE_DISK){row["status"]="not-regular-file";return row;}
    if(!GetFileInformationByHandle(file.value,&before)){row["status"]="metadata-error";row["win32Error"]=GetLastError();return row;}
    if(before.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY){row["status"]="not-regular-file";return row;}
    const auto expected=sizeOf(before);row["sourceBytesBefore"]=expected;
    if(expected>maxFileBytes){row["status"]="over-limit";return row;}
    std::string bytes(static_cast<std::size_t>(expected),'\0');
    std::size_t offset=0;DWORD error=ERROR_SUCCESS;
    while(offset<bytes.size()){
        DWORD read=0;const DWORD wanted=static_cast<DWORD>((std::min)(bytes.size()-offset,std::size_t(65536)));
        if(!ReadFile(file.value,bytes.data()+offset,wanted,&read,nullptr)){error=GetLastError();if(error==ERROR_SUCCESS)error=ERROR_READ_FAULT;break;}
        if(!read)break;
        offset+=read;
    }
    bytes.resize(offset);row["capturedBytes"]=offset;
    if(!privateBytes)row["bytesBase64"]=base64(bytes);
    BY_HANDLE_FILE_INFORMATION after{};const bool metadata=GetFileInformationByHandle(file.value,&after)!=FALSE;
    const bool complete=offset==expected&&error==ERROR_SUCCESS;
    const bool stable=metadata&&before.dwVolumeSerialNumber==after.dwVolumeSerialNumber&&
        before.nFileIndexHigh==after.nFileIndexHigh&&before.nFileIndexLow==after.nFileIndexLow&&
        expected==sizeOf(after)&&CompareFileTime(&before.ftLastWriteTime,&after.ftLastWriteTime)==0;
    row["captureComplete"]=complete;row["metadataStable"]=stable;
    if(metadata)row["sourceBytesAfter"]=sizeOf(after);
    row["status"]=error!=ERROR_SUCCESS?"read-error":!complete?"partial-read":!metadata?"metadata-unavailable":!stable?"changed-during-read":"captured";
    if(error!=ERROR_SUCCESS)row["win32Error"]=error;
    if(privateBytes&&complete&&stable)*privateBytes=std::move(bytes);
    return row;
}
inline const char* sharedVisibility(std::string_view text) {
    const auto trim=[](std::string_view value){
        constexpr std::string_view space=" \t\r\v\f";
        const auto first=value.find_first_not_of(space);
        return first==value.npos?std::string_view{}:value.substr(first,value.find_last_not_of(space)-first+1);
    };
    const auto equals=[](std::string_view mixed,std::string_view lower){
        if(mixed.size()!=lower.size())return false;
        for(std::size_t i=0;i<lower.size();++i){
            const auto c=mixed[i];if((c>='A'&&c<='Z'?c+('a'-'A'):c)!=lower[i])return false;
        }
        return true;
    };
    bool shared=false;
    const char* visibility=nullptr;
    while(!text.empty()){
        const auto end=text.find('\n');
        const auto line=trim(text.substr(0,end));
        text=end==text.npos?std::string_view{}:text.substr(end+1);
        if(!line.empty()&&line.front()=='['){
            const auto close=line.find(']');
            if(close==line.npos||close!=line.size()-1||trim(line.substr(1,close-1)).empty())return "invalid";
            shared=equals(line.substr(1,close-1),"shared");continue;
        }
        if(!shared)continue;
        const auto keyEnd=line.find('=');
        if(keyEnd==line.npos||!equals(trim(line.substr(0,keyEnd)),"flags"))continue;
        if(visibility)return "invalid";
        const auto hex=trim(line.substr(keyEnd+1));
        if(hex.empty()||hex.size()>8)return "invalid";
        std::uint32_t flags=0;
        const auto parsed=std::from_chars(hex.data(),hex.data()+hex.size(),flags,16);
        if(parsed.ec!=std::errc{}||parsed.ptr!=hex.data()+hex.size())return "invalid";
        visibility=(flags&1u)?"enabled":"disabled";
    }
    return visibility?visibility:"missing";
}
template<class Decode>
inline Json capture(const std::wstring& registeredGlobalPath,std::uint64_t observedAtMs,Decode decode) noexcept {
    try {
        Json result={{"schemaVersion",2},{"observedAtMonotonicMs",observedAtMs},
            {"evidenceScope","export-time-file-handle-bytes;not-live-RTSS-readback-or-atomic-session"},
            {"pathSource","existing-validated-directory-cache"},{"discoveryPerformed",false},
            {"configurationWrites",false},{"sdkCalls",false},{"activeProcessMatchChecked",false},
            {"maxBytesPerFile",maxFileBytes},{"maxTotalInputBytes",3*maxFileBytes},{"files",Json::array()},
            {"nativeReplyScope","last-reply-per-stage-this-ymcc-process;not-one-switch"},
            {"frameLimitReplyCacheV1",1}};
        Json latestFrameLimit;
        result["nativeReplies"]=replies().snapshot(&latestFrameLimit);
        if(!latestFrameLimit.is_null())result["latestFrameLimitReply"]=std::move(latestFrameLimit);
        if(registeredGlobalPath.empty()){result["status"]="directory-unregistered";return result;}
        const std::filesystem::path global(registeredGlobalPath);
        if(!global.is_absolute()||global.filename()!=L"Global"||global.parent_path().filename()!=L"Profiles"){
            result["status"]="invalid-registered-path";return result;
        }
        result["status"]="observed";
        // Keep the v2 slots expected by existing readers without opening
        // the retired layout. Only the shared visibility bit leaves Config.
        auto& files=result["files"];
        files.push_back(Json{{"entry","Plugins/Client/OverlayEditor.cfg"},{"status","retired"},{"capturedBytes",0}});
        files.push_back(captureFile(global,"Profiles/Global"));
        std::string configBytes;
        auto config=captureFile(global.parent_path()/L"Config","Profiles/Config",&configBytes);
        if(config["status"]=="captured"){
            try { config["sharedOsdVisibility"]=sharedVisibility(decode(configBytes)); }
            catch(...) { config["sharedOsdVisibility"]="decode-error"; }
        } else config["sharedOsdVisibility"]="unavailable";
        files.push_back(std::move(config));
        return result;
    }catch(...){return Json();} // No diagnostic exception may escape.
}
} // namespace ymcc::rtssconfigevidence
