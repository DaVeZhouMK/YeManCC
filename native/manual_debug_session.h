#pragma once
// Local, explicitly authorized diagnostic sessions. Only previously confirmed durable grants may resume at startup.
// One worker and one pipe for a single grant. UI never forwards a pipe request to g_cmds.
#include <windows.h>
#include <bcrypt.h>
#include <wincrypt.h>
#pragma comment(lib,"crypt32.lib")
#include <sddl.h>
#include <array>
#include <atomic>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <json.hpp>

#include "manual_debug_sleep_channel.h"
namespace ymcc::manualdebug {
using Json = nlohmann::json;
struct Handle {
    HANDLE h;
    explicit Handle(HANDLE value=nullptr):h(value){}
    Handle(const Handle&)=delete;
    Handle& operator=(const Handle&)=delete;
    explicit operator bool() const noexcept { return h && h!=INVALID_HANDLE_VALUE; }
    ~Handle(){if(*this) CloseHandle(h);}
};
struct Options { bool permanent=false; bool logs=false; bool messages=false; };
inline Json error(const char* code){return {{"ok",false},{"error",code}};}
inline bool options(const Json& args,Options& out){
    if(!args.is_object()||args.size()!=3||!args.contains("permanent")||!args.at("permanent").is_boolean()||
       !args.contains("logs")||!args.at("logs").is_boolean()||!args.contains("messages")||!args.at("messages").is_boolean()) return false;
    out={args.at("permanent").get<bool>(),args.at("logs").get<bool>(),args.at("messages").get<bool>()};
    return true;
}
inline bool safeMessage(const std::string& text){
    if(text.empty()||text.size()>768)return false;
    for(unsigned char c:text)if(c<32||c==127)return false;
    return true;
}
inline std::string decimalTime(FILETIME t){
    return std::to_string((static_cast<ULONGLONG>(t.dwHighDateTime)<<32)|t.dwLowDateTime);
}
inline constexpr const char* logNames[]={"model-adaptation","virtual-adaptation","virtual-gamepad",
    "input-host-signal","input-host-cost","focus-trace","hardware-coordinator","fan-lifecycle","gyro-motion","tdp",
    "gyro-motion-samples","virtual-gamepad-samples","virtual-gamepad-frames","tdp-detail"};
inline Json readLog(const std::wstring& root,const Json& request){
    const auto name=request.value("name",std::string{});
    bool known=false;
    for(auto key:logNames)if(name==key)known=true;
    if(!known||root.empty())return error("invalid-log");
    const std::wstring path=root+L"\\"+std::wstring(name.begin(),name.end())+L".log";
    Handle file(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
        nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    if(!file)return error("log-unavailable");
    BY_HANDLE_FILE_INFORMATION info{};
    wchar_t actual[32768]{};
    const auto len=GetFinalPathNameByHandleW(file.h,actual,32768,FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
    if(!len||len>=32768||_wcsicmp(actual,(L"\\\\?\\"+path).c_str())||
       GetFileType(file.h)!=FILE_TYPE_DISK||!GetFileInformationByHandle(file.h,&info)||
       (info.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY))||info.nNumberOfLinks!=1)
        return error("unsafe-log");
    const auto identity=std::to_string(info.dwVolumeSerialNumber)+"-"+std::to_string(info.nFileIndexHigh)+"-"+
        std::to_string(info.nFileIndexLow)+"-"+decimalTime(info.ftCreationTime);
    LARGE_INTEGER size{},pos{};
    if(!GetFileSizeEx(file.h,&size)||size.QuadPart<0)return error("log-size");
    constexpr LONGLONG limit=16384;
    pos.QuadPart=size.QuadPart>limit?size.QuadPart-limit:0;
    if(request.contains("offset")||request.contains("fileId")){
        if(!request.contains("offset")||!request.at("offset").is_number_unsigned()||
           request.value("fileId",std::string{})!=identity||
           request.at("offset").get<ULONGLONG>()>static_cast<ULONGLONG>(size.QuadPart))return error("log-changed");
        pos.QuadPart=request.at("offset").get<LONGLONG>();
    }
    const auto available=size.QuadPart-pos.QuadPart;
    const DWORD want=static_cast<DWORD>(available>limit?limit:available);
    std::string bytes(want,'\0');DWORD got=0;
    if(!SetFilePointerEx(file.h,pos,nullptr,FILE_BEGIN)||(want&&(!ReadFile(file.h,bytes.data(),want,&got,nullptr)||got!=want)))
        return error("log-short-read");
    // Preserve split UTF-8 sequences. Encode once, without a per-byte PowerShell loop.
    std::string encoded;
    if(got){
        DWORD encodedLength=4*((got+2)/3)+1;
        encoded.resize(encodedLength);
        if(!CryptBinaryToStringA(reinterpret_cast<const BYTE*>(bytes.data()),got,
            CRYPT_STRING_BASE64|CRYPT_STRING_NOCRLF,encoded.data(),&encodedLength))return error("log-encoding");
        encoded.resize(encodedLength);
    }
    return {{"ok",true},{"name",name},{"fileId",identity},{"offset",pos.QuadPart},{"next",pos.QuadPart+got},
            {"size",size.QuadPart},{"dataBase64",std::move(encoded)}};
}
inline HANDLE createPipe(const std::wstring& name){
    HANDLE raw=nullptr;
    if(!OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&raw))return INVALID_HANDLE_VALUE;
    Handle token(raw);
    DWORD size=0;
    GetTokenInformation(token.h,TokenUser,nullptr,0,&size);
    if(!size||size>65536)return INVALID_HANDLE_VALUE;
    std::vector<unsigned char> bytes(size);
    if(!GetTokenInformation(token.h,TokenUser,bytes.data(),size,&size))return INVALID_HANDLE_VALUE;
    LPWSTR sid=nullptr;
    if(!ConvertSidToStringSidW(reinterpret_cast<TOKEN_USER*>(bytes.data())->User.Sid,&sid))return INVALID_HANDLE_VALUE;
    std::unique_ptr<void,decltype(&LocalFree)> releaseSid(sid,LocalFree);
    std::wstring acl=L"D:P(A;;GA;;;"+std::wstring(sid)+L")";
    PSECURITY_DESCRIPTOR sd=nullptr;
    if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(acl.c_str(),SDDL_REVISION_1,&sd,nullptr))return INVALID_HANDLE_VALUE;
    std::unique_ptr<void,decltype(&LocalFree)> releaseAcl(sd,LocalFree);
    SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES),sd,FALSE};
    return CreateNamedPipeW(name.c_str(),PIPE_ACCESS_DUPLEX|FILE_FLAG_FIRST_PIPE_INSTANCE|FILE_FLAG_OVERLAPPED,
        PIPE_TYPE_MESSAGE|PIPE_READMODE_MESSAGE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,65536,4096,500,&security);
}
inline std::string hexString(const BYTE* bytes,size_t len){
    constexpr char digits[]="0123456789abcdef";
    std::string result;result.reserve(len*2);
    for(size_t i=0;i<len;++i){result+=digits[bytes[i]>>4];result+=digits[bytes[i]&15];}
    return result;
}
inline bool validPairing(const std::string& code){
    return code.size()==32&&code.find_first_not_of("0123456789abcdef")==std::string::npos;
}
static Json wakeStatus();
static Json wakeRequest(const Json&);
static void releaseDebugWake() noexcept;
struct Session {
    using Snapshot=Json(*)();
    const Options scope;
    const std::wstring root;
    Snapshot snapshot;
    std::string pairing;
    Handle cancel{CreateEventW(nullptr,TRUE,FALSE,nullptr)},io{CreateEventW(nullptr,TRUE,FALSE,nullptr)},pipe;
    DWORD sessionId=0;
    std::string key;
    std::shared_ptr<SleepStudyChannel> study; // installed only by a separate local grant
    std::mutex inbox;
    std::string lastMessage,reply;
    std::atomic<unsigned long> count{0};
    Session(Options config,std::wstring directory,Snapshot read):scope(config),root(std::move(directory)),
        snapshot(read){}
    ~Session(){
        if(!key.empty())SecureZeroMemory(key.data(),key.size());
        if(!pairing.empty())SecureZeroMemory(pairing.data(),pairing.size());
    }
    bool open(const std::string& restored){
        if(!cancel||!io||!ProcessIdToSessionId(GetCurrentProcessId(),&sessionId))return false;
        if(restored.empty()){
            unsigned char random[16]{};
            if(BCryptGenRandom(nullptr,random,sizeof(random),BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0)return false;
            pairing=hexString(random,sizeof(random));
            SecureZeroMemory(random,sizeof(random));
        }else{
            if(!scope.permanent||!validPairing(restored))return false;
            pairing=restored;
        }
        if(scope.permanent){
            // The long-lived pairing code never travels over the pipe. Bind its bearer
            // token to one process lifetime, including when Windows reuses a PID.
            FILETIME created{},exit{},kernel{},user{};
            if(!GetProcessTimes(GetCurrentProcess(),&created,&exit,&kernel,&user))return false;
            auto context="YeManCC.Debug.v1:"+std::to_string(GetCurrentProcessId())+":"+decimalTime(created);
            BYTE hash[32]{};
            if(BCryptHash(BCRYPT_HMAC_SHA256_ALG_HANDLE,reinterpret_cast<PUCHAR>(pairing.data()),32,
                reinterpret_cast<PUCHAR>(context.data()),static_cast<ULONG>(context.size()),hash,sizeof(hash))<0)return false;
            key=hexString(hash,sizeof(hash));
            SecureZeroMemory(hash,sizeof(hash));
        }else key=pairing;
        pipe.h=createPipe(L"\\\\.\\pipe\\YeManCC.Debug.v1."+std::to_wstring(GetCurrentProcessId()));
        return !!pipe;
    }
    bool live() const noexcept {return WaitForSingleObject(cancel.h,0)==WAIT_TIMEOUT;}
    void stop() noexcept {SetEvent(cancel.h);}
    bool transfer(char kind,void* data,DWORD size,DWORD& done) noexcept {
        if(!live()||!ResetEvent(io.h))return false;
        OVERLAPPED ov{};ov.hEvent=io.h;
        BOOL ok=kind=='c'?ConnectNamedPipe(pipe.h,&ov):kind=='r'?ReadFile(pipe.h,data,size,&done,&ov):
            WriteFile(pipe.h,data,size,&done,&ov);
        if(ok)return live();
        const DWORD why=GetLastError();
        if(kind=='c'&&why==ERROR_PIPE_CONNECTED)return live();
        if(why!=ERROR_IO_PENDING)return false;
        HANDLE events[]={cancel.h,io.h};
        const DWORD timeout=kind=='c'?INFINITE:4000;
        if(WaitForMultipleObjects(2,events,FALSE,timeout)!=WAIT_OBJECT_0+1){
            CancelIoEx(pipe.h,&ov);
            GetOverlappedResult(pipe.h,&ov,&done,TRUE);
            return false;
        }
        return GetOverlappedResult(pipe.h,&ov,&done,FALSE)&&live();
    }
    Json dispatch(const Json& req){
        if(!live()||!req.is_object()||!req.contains("key")||!req.at("key").is_string())return error("denied");
        const auto& supplied=req.at("key").get_ref<const std::string&>();
        if(supplied.size()!=key.size())return error("denied");
        unsigned diff=0;
        for(size_t i=0;i<key.size();++i)diff|=key[i]^supplied[i];
        if(diff)return error("denied");
        const auto cmd=req.value("op",std::string{});
        ++count;
        if(cmd=="status"){
            auto result=snapshot();
            result["ok"]=true;result["protocol"]=1;result["pid"]=GetCurrentProcessId();
            result["permanent"]=scope.permanent;
            result["wake"]=wakeStatus();
            result["scopes"]={{"logs",scope.logs},{"messages",scope.messages}};
            FILETIME created{},exit{},kernel{},user{};
            if(GetProcessTimes(GetCurrentProcess(),&created,&exit,&kernel,&user)){
                result["born"]=decimalTime(created);result["kernel100ns"]=decimalTime(kernel);result["user100ns"]=decimalTime(user);
            }
            if(scope.logs)result["logs"]=logNames;
            return result;
        }
        if(cmd=="wake"||cmd=="cancelwake"||cmd=="sleepcheck"||
           cmd=="wake.ac"||cmd=="cancelwake.bound"||cmd=="sleepcheck.bound")return wakeRequest(req);
        if(cmd=="study.read"||cmd=="study.set"||cmd=="study.restore"){
            auto channel=std::atomic_load(&study);
            if(!channel||!live())return error("denied");
            try{return channel->request(req);}
            catch(...){return error("study-conflict");}
        }
        if(cmd=="log"&&scope.logs)return readLog(root,req);
        if(cmd=="message"&&scope.messages){
            std::lock_guard<std::mutex> guard(inbox);
            if(req.contains("text")){
                const auto text=req.at("text").get<std::string>();
                if(!safeMessage(text))return error("invalid-message");
                if(text!=lastMessage){lastMessage=text;reply.clear();}
            }
            return {{"ok",true},{"text",lastMessage},{"reply",reply}};
        }
        return error("denied");
    }
    void serve() noexcept {
        while(live()){
            DWORD used=0,clientSession=0;
            if(!transfer('c',nullptr,0,used)){
                // A client can disconnect before ConnectNamedPipe sees the connection.
                if(live()&&GetLastError()==ERROR_NO_DATA){DisconnectNamedPipe(pipe.h);continue;}
                break;
            }
            std::array<char,4096> buf{};
            if(GetNamedPipeClientSessionId(pipe.h,&clientSession)&&clientSession==sessionId&&
               transfer('r',buf.data(),static_cast<DWORD>(buf.size()),used)&&used){
                try{
                    auto response=dispatch(Json::parse(buf.data(),buf.data()+used,nullptr,false)).dump();
                    if(response.size()<65536&&transfer('w',response.data(),static_cast<DWORD>(response.size()),used)){
                        char ack=0;transfer('r',&ack,1,used);
                    }
                }catch(...){/* malformed input is isolated to this one connection */}
            }
            SecureZeroMemory(buf.data(),buf.size());
            DisconnectNamedPipe(pipe.h);
        }
        stop();
        std::atomic_exchange(&study,std::shared_ptr<SleepStudyChannel>{});
        releaseDebugWake();
    }
};
// Only the UI thread manages this worker. Cancelling the event interrupts both
// idle accepts and pending client I/O. Never leave a detached worker at exit.
class Authority {
    std::weak_ptr<Session> current;
    std::thread worker;
public:
    ~Authority(){revoke();}
    std::shared_ptr<Session> active() const {
        auto s=current.lock();return s&&s->live()?s:nullptr;
    }
    void revoke() noexcept {
        if(auto s=current.lock())s->stop();
        if(worker.joinable())worker.join();
    }
    bool start(Options opt,const std::wstring& root,Session::Snapshot snapshot,const std::string& restored={}){
        if(active()||!snapshot)return false;
        revoke();
        auto s=std::make_shared<Session>(opt,root,snapshot);
        if(!s->open(restored))return false;
        current=s;
        worker=std::thread([s]{s->serve();});
        return true;
    }
};
} // namespace ymcc::manualdebug
