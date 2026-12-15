#pragma once
#include <windows.h>
#include <bcrypt.h>
#pragma comment(lib,"bcrypt.lib")
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include <stdexcept>
#include "json.hpp"

namespace ymcc::logging {
struct CaptureRestart {
    const char* state="open-failed";
    std::uint64_t priorBytes=0;
    bool sizeKnown=false;
    std::array<char,65> tailDigest{};
    std::shared_ptr<const nlohmann::json> window;
    bool ok() const noexcept {
        const std::string_view s(state);
        return s=="empty" || s=="stop-reset" || s=="moved-to-previous";
    }
};

inline std::array<char,65> captureTailDigest(char* data,DWORD bytes) noexcept {
    std::array<char,65> text{};
    std::array<unsigned char,32> digest{};
    if(BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,reinterpret_cast<PUCHAR>(data),bytes,
                  digest.data(),static_cast<ULONG>(digest.size()))>=0){
        constexpr char hex[]="0123456789abcdef";
        for(size_t i=0;i<digest.size();++i){
            text[2*i]=hex[digest[i]>>4];
            text[2*i+1]=hex[digest[i]&15];
        }
    }
    return text;
}

// Keep only typed metadata from the last four LF records, not controller
// payloads. An unterminated suffix never supplies a writer or a sample time.
inline nlohmann::json captureRestartRow(std::string_view line,std::uint64_t offset) {
    using Json=nlohmann::json;
    Json result={{"offset",offset},{"bytes",line.size()+1},{"state","unqualified"}};
    if(line.empty()||line.size()>8192)return result;
    try {
        const auto bounded=[](int depth,Json::parse_event_t,Json&){
            if(depth>32)throw std::length_error("capture tail depth");
            return true;
        };
        const auto row=Json::parse(line.begin(),line.end(),bounded,false);
        if(!row.is_object()||row.dump()!=line||row.at("kind")!="sample"||
           !row.at("t").is_number_unsigned()||!row.at("writerPid").is_number_unsigned()||
           row.at("writerPid")==0||row.at("writerPid")>0xffffffffULL)return result;
        const auto& birth=row.at("writerProcessCreation100ns").get_ref<const std::string&>();
        if(birth.empty()||birth.front()=='0'||birth.size()>20||
           birth.find_first_not_of("0123456789")!=std::string::npos||
           (birth.size()==20&&birth>"18446744073709551615"))return result;
        Json sample={{"offset",offset},{"bytes",line.size()+1},{"state","sample"},{"t",row.at("t")},
                     {"writerPid",row.at("writerPid")},{"writerProcessCreation100ns",birth}};
        if(row.contains("busTick")&&row["busTick"].is_number_unsigned())sample["busTick"]=row["busTick"];
        if(row.contains("connected")&&row["connected"].is_boolean())sample["connected"]=row["connected"];
        return sample;
    } catch(...) {return result;}
}

inline void projectCaptureWindow(std::string& bytes,CaptureRestart& result) noexcept {
    try {
        const auto size=static_cast<DWORD>((std::min)(result.priorBytes,std::uint64_t{32768}));
        if(size==0||bytes.size()!=size)return;
        const auto hash=captureTailDigest(bytes.data(),size);
        if(!hash[0])return;
        const auto base=result.priorBytes-size;
        auto end=bytes.rfind('\n');
        const auto trailing=end!=std::string::npos?size-end-1:static_cast<size_t>(size);
        auto rows=nlohmann::json::array();
        while(end!=std::string::npos&&rows.size()<4){
            const auto prior=end?bytes.rfind('\n',end-1):std::string::npos;
            if(prior==std::string::npos&&base)break;
            const auto start=prior==std::string::npos?0:prior+1;
            rows.push_back(captureRestartRow(std::string_view(bytes).substr(start,end-start),base+start));
            end=prior;
        }
        std::reverse(rows.begin(),rows.end());
        result.window=std::make_shared<const nlohmann::json>(nlohmann::json{
            {"windowBytes",size},{"sha256",hash.data()},{"trailingBytes",trailing},
            {"tailStartKnown",!base||trailing<size},{"rows",std::move(rows)}});
    } catch(...) {} // Optional evidence cannot change the rename or fresh creation.
}

inline void captureMovedWindow(HANDLE file,CaptureRestart& result) noexcept {
    try {
        const auto size=static_cast<DWORD>((std::min)(result.priorBytes,std::uint64_t{32768}));
        std::string bytes(size,'\0');
        LARGE_INTEGER offset{};
        offset.QuadPart=-static_cast<LONGLONG>(size);
        DWORD read=0;
        if(!SetFilePointerEx(file,offset,nullptr,FILE_END)||
           !ReadFile(file,bytes.data(),size,&read,nullptr)||read!=size)return;
        projectCaptureWindow(bytes,result);
    } catch(...) {} // Optional readback must not block fresh creation.
}

// Match only the canonical, LF-terminated stop emitted by the capture writer.
// An unrecognized last record says nothing about why the process exited.
inline bool captureEndedWithStop(std::string_view tail,bool whole) noexcept {
    if(tail.empty()||tail.back()!='\n')return false;
    tail.remove_suffix(1);
    const auto lf=tail.rfind('\n');
    if(lf!=std::string_view::npos)tail.remove_prefix(lf+1);
    else if(!whole)return false;
    try {
        const auto row=nlohmann::json::parse(tail.begin(),tail.end(),nullptr,false);
        if(!row.is_object()||row.size()!=4||row.at("kind")!="stop"||
           !row.at("t").is_number_unsigned()||!row.at("writerPid").is_number_unsigned()||
           row.at("writerPid")==0||row.at("writerPid")>0xffffffffULL)return false;
        const auto& birth=row.at("writerProcessCreation100ns").get_ref<const std::string&>();
        return !birth.empty()&&birth.front()!='0'&&birth.size()<=20&&
            birth.find_first_not_of("0123456789")==std::string::npos&&
            (birth.size()<20||birth<="18446744073709551615")&&row.dump()==tail;
    } catch(...) {return false;}
}

// Operate on the inspected handle. Never unlink .prev before replacement or
// truncate by pathname after a failed handoff. Caller holds the capture lock.
inline CaptureRestart resetCaptureForStartup(const std::wstring& path) noexcept {
    CaptureRestart result;
    const HANDLE file=CreateFileW(path.c_str(),GENERIC_READ|GENERIC_WRITE|DELETE,0,nullptr,
        OPEN_ALWAYS,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
    if(file==INVALID_HANDLE_VALUE)return result;
    const auto inspect=[&]()->const char* {
        BY_HANDLE_FILE_INFORMATION info{};
        if(!GetFileInformationByHandle(file,&info)||info.nNumberOfLinks!=1||
           (info.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY)))return "inspect-failed";
        result.sizeKnown=true;
        result.priorBytes=(static_cast<std::uint64_t>(info.nFileSizeHigh)<<32)|info.nFileSizeLow;
        if(!result.priorBytes)return "empty";
        std::array<char,512> tail{};
        const auto size=static_cast<DWORD>((std::min)(result.priorBytes,static_cast<std::uint64_t>(tail.size())));
        LARGE_INTEGER offset{};
        offset.QuadPart=-static_cast<LONGLONG>(size);
        DWORD read=0;
        if(!SetFilePointerEx(file,offset,nullptr,FILE_END)||
           !ReadFile(file,tail.data(),size,&read,nullptr)||read!=size)return "inspect-failed";
        if(captureEndedWithStop({tail.data(),size},result.priorBytes==size)){
            offset.QuadPart=0;
            return SetFilePointerEx(file,offset,nullptr,FILE_BEGIN)&&SetEndOfFile(file)?"stop-reset":"truncate-failed";
        }
        const auto previous=path+L".prev";
        const auto bytes=previous.size()*sizeof(wchar_t);
        if(bytes>65534)return "replace-failed";
        const auto storage=sizeof(FILE_RENAME_INFO)+bytes;
        std::unique_ptr<FILE_RENAME_INFO,decltype(&std::free)> change(
            static_cast<FILE_RENAME_INFO*>(std::calloc(1,storage)),std::free);
        if(!change)return "replace-failed";
        change->ReplaceIfExists=TRUE;
        change->FileNameLength=static_cast<DWORD>(bytes);
        std::memcpy(change->FileName,previous.data(),bytes);
        if(!SetFileInformationByHandle(file,FileRenameInfo,change.get(),static_cast<DWORD>(storage)))
            return "replace-failed";
        result.tailDigest=captureTailDigest(tail.data(),size);
        captureMovedWindow(file,result);
        return "moved-to-previous";
    };
    try {result.state=inspect();} catch(...) {result.state="inspect-failed";}
    if(!CloseHandle(file)){result.state="close-failed";return result;}
    if(std::string_view(result.state)=="moved-to-previous"){
        const HANDLE fresh=CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(fresh==INVALID_HANDLE_VALUE||!CloseHandle(fresh))result.state="moved-new-file-failed";
    }
    return result;
}
}
