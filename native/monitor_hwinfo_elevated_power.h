#pragma once
#include "sleep_power_remote_transport.h"
#include <string_view>

#pragma comment(lib,"bcrypt.lib")

namespace ymcc::hwinfo::elevated {
// One runas invocation, not a reader/provider. Native still owns power; the
// privately linked event only propagates revocation of the original permit.
using sleeppower::remote::KernelHandle;
using sleeppower::remote::LocalSecurity;
using sleeppower::remote::ProcessIdentityV1;
using sleeppower::remote::ProcessHold;
using sleeppower::remote::processIdentity;
using sleeppower::remote::sameProcess;
using sleeppower::RevocationMirrors;
inline constexpr std::wstring_view prefix=L"YeManCC.HWiNFO.Scope.v1.";
inline constexpr DWORD grantWindowMs=5000;
inline constexpr unsigned char grantByte=0x59;

inline bool parseTicket(std::wstring_view s,ProcessIdentityV1& identity) noexcept {
    if(s.size()>120||!s.starts_with(prefix))return false;
    s.remove_prefix(prefix.size());
    const auto field=[&](std::uint64_t max,std::uint64_t& value){
        const auto dot=s.find(L'.');
        if(dot==s.npos||dot==0||(dot>1&&s.front()==L'0'))return false;
        value=0;
        for(const auto c:s.substr(0,dot)){
            if(c<L'0'||c>L'9'||value>(max-static_cast<unsigned>(c-L'0'))/10)return false;
            value=value*10+static_cast<unsigned>(c-L'0');
        }
        s.remove_prefix(dot+1);return true;
    };
    std::uint64_t pid=0,session=0,birth=0;
    if(!field(UINT32_MAX,pid)||!pid||!field(UINT32_MAX,session)||!field(UINT64_MAX,birth)||!birth||s.size()!=32)return false;
    for(const auto c:s)if(!(c>=L'0'&&c<=L'9')&&!(c>=L'a'&&c<=L'f'))return false;
    identity={static_cast<std::uint32_t>(pid),static_cast<std::uint32_t>(session),birth};return true;
}
inline std::wstring pipeName(const std::wstring& ticket){return L"\\\\.\\pipe\\"+ticket;}
inline std::wstring cancelName(const std::wstring& ticket){return L"Local\\"+ticket+L".Cancel";}
inline bool active(HANDLE waitable) noexcept{return waitable&&WaitForSingleObject(waitable,0)==WAIT_TIMEOUT;}
inline bool sameImage(HANDLE parent,HANDLE self) {
    const auto path=[](HANDLE process){
        std::wstring text(32768,L'\0');DWORD size=static_cast<DWORD>(text.size());
        if(!QueryFullProcessImageNameW(process,0,text.data(),&size))return std::wstring{};
        text.resize(size);return text;
    };
    const auto a=path(parent),b=path(self);
    return !a.empty()&&!b.empty()&&CompareStringOrdinal(a.c_str(),-1,b.c_str(),-1,TRUE)==CSTR_EQUAL;
}

// No caller buffer or OVERLAPPED is destroyed while a pipe I/O is pending.
class PipeIo final {
    KernelHandle done_{CreateEventW(nullptr,TRUE,FALSE,nullptr)};
    OVERLAPPED operation_{};
public:
    OVERLAPPED* begin() noexcept {
        if(!done_||!ResetEvent(done_.get()))return nullptr;
        operation_={};operation_.hEvent=done_.get();return &operation_;
    }
    bool finish(HANDLE pipe,HANDLE peer,HANDLE cancel,DWORD& bytes) noexcept {
        const HANDLE waits[]={cancel,peer,done_.get()};
        if(WaitForMultipleObjects(3,waits,FALSE,grantWindowMs)==WAIT_OBJECT_0+2)
            return GetOverlappedResult(pipe,&operation_,&bytes,FALSE)!=FALSE;
        CancelIoEx(pipe,&operation_);
        (void)GetOverlappedResult(pipe,&operation_,&bytes,TRUE);
        return false;
    }
};
class ParentGrant final {
    std::wstring ticket_;
    KernelHandle cancel_,pipe_;
    std::shared_ptr<RevocationMirrors::CancellationLink> link_;
    bool attempted_=false;
public:
    ParentGrant()=default;
    ParentGrant(const ParentGrant&)=delete;
    ~ParentGrant(){if(cancel_)SetEvent(cancel_.get());}
    const std::wstring& ticket() const noexcept{return ticket_;}
    bool prepare(const RevocationMirrors::Registration& original){
        if(cancel_||original.cancelled())return false;
        ProcessHold owner;ProcessIdentityV1 self;
        if(!owner.bind(GetCurrentProcess())||!processIdentity(owner.get(),self))return false;
        const auto sid=sleeppower::remote::currentUserSid();
        LocalSecurity pipeSecurity,cancelSecurity;
        if(sid.empty()||!pipeSecurity.create(sid,L"GA")||!cancelSecurity.create(sid,L"0x00100000"))return false;
        std::array<unsigned char,16> nonce{};
        if(BCryptGenRandom(nullptr,nonce.data(),static_cast<ULONG>(nonce.size()),BCRYPT_USE_SYSTEM_PREFERRED_RNG)<0)return false;
        ticket_=std::wstring(prefix)+std::to_wstring(self.pid)+L"."+std::to_wstring(self.session)+L"."+std::to_wstring(self.birth100ns)+L".";
        for(const auto b:nonce){ticket_+=L"0123456789abcdef"[b>>4];ticket_+=L"0123456789abcdef"[b&15];}
        auto cancelAttributes=cancelSecurity.attributes();SetLastError(ERROR_SUCCESS);
        cancel_.reset(CreateEventW(&cancelAttributes,TRUE,FALSE,cancelName(ticket_).c_str()));
        if(!cancel_)return false;
        if(GetLastError()==ERROR_ALREADY_EXISTS){cancel_.reset();return false;}
        link_=original.linkEvent(cancel_.get());
        if(!link_||!active(cancel_.get()))return false;
        auto pipeAttributes=pipeSecurity.attributes();
        pipe_.reset(CreateNamedPipeW(pipeName(ticket_).c_str(),PIPE_ACCESS_OUTBOUND|FILE_FLAG_OVERLAPPED|FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|PIPE_REJECT_REMOTE_CLIENTS,1,16,0,0,&pipeAttributes));
        return pipe_&&active(cancel_.get());
    }
    bool grant(HANDLE exactChild,const std::function<bool()>& cancelled){
        if(attempted_)return false;
        attempted_=true;
        const auto current=[&]{return pipe_&&active(cancel_.get())&&active(exactChild)&&(!cancelled||!cancelled());};
        ProcessHold owner;ProcessIdentityV1 child,self;
        if(!current()||!processIdentity(exactChild,child)||!owner.bind(GetCurrentProcess())||
           !processIdentity(owner.get(),self)||child.session!=self.session)return false;
        PipeIo io;auto* operation=io.begin();if(!operation)return false;
        if(!ConnectNamedPipe(pipe_.get(),operation)){
            const auto error=GetLastError();DWORD bytes=0;
            if(error!=ERROR_PIPE_CONNECTED&&(error!=ERROR_IO_PENDING||!io.finish(pipe_.get(),exactChild,cancel_.get(),bytes)))return false;
        }
        ULONG actual=0;ProcessIdentityV1 live;
        if(!GetNamedPipeClientProcessId(pipe_.get(),&actual)||actual!=child.pid||
           !processIdentity(exactChild,live)||!sameProcess(child,live)||!current())return false;
        operation=io.begin();if(!operation)return false;
        DWORD bytes=0;
        if(!WriteFile(pipe_.get(),&grantByte,sizeof(grantByte),&bytes,operation)&&
           (GetLastError()!=ERROR_IO_PENDING||!io.finish(pipe_.get(),exactChild,cancel_.get(),bytes)))return false;
        return bytes==sizeof(grantByte);
    }
};
class ChildGrant final {
    KernelHandle parent_,cancel_;
    bool admitted_=false;
    bool alive() const noexcept{return active(parent_.get())&&active(cancel_.get());}
public:
    bool current() const noexcept{return admitted_&&alive();}
    bool import(const std::wstring& ticket){
        if(parent_||admitted_)return false;
        ProcessHold heldSelf;ProcessIdentityV1 expected,self,actual;
        if(!parseTicket(ticket,expected)||!heldSelf.bind(GetCurrentProcess())||!processIdentity(heldSelf.get(),self)||
           expected.session!=self.session||expected.pid==self.pid)return false;
        parent_.reset(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,expected.pid));
        if(!processIdentity(parent_.get(),actual)||!sameProcess(actual,expected)||!sameImage(parent_.get(),GetCurrentProcess()))return false;
        cancel_.reset(OpenEventW(SYNCHRONIZE,FALSE,cancelName(ticket).c_str()));
        if(!alive())return false;
        KernelHandle pipe(CreateFileW(pipeName(ticket).c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED|SECURITY_SQOS_PRESENT|SECURITY_IDENTIFICATION,nullptr));
        ULONG server=0;
        if(!pipe||!GetNamedPipeServerProcessId(pipe.get(),&server)||server!=expected.pid||!alive())return false;
        PipeIo io;auto* operation=io.begin();if(!operation)return false;
        unsigned char byte=0;DWORD bytes=0;
        if(!ReadFile(pipe.get(),&byte,sizeof(byte),&bytes,operation)&&
           (GetLastError()!=ERROR_IO_PENDING||!io.finish(pipe.get(),parent_.get(),cancel_.get(),bytes)))return false;
        admitted_=bytes==sizeof(byte)&&byte==grantByte&&alive();return admitted_;
    }
};
}
